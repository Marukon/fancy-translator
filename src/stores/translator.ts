import type { IgnoredGrammarEntry } from '../utils/grammar-ignore.util'
import type { GrammarAnalysisResult, GrammarIssue } from '../utils/grammar.util'
import { useDebounceFn, useStorage, useThrottleFn } from '@vueuse/core'
import { acceptHMRUpdate, defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { isDictionaryCandidate, resolveDictionaryEntry } from '../utils/dict.util'
import { resolveManualSourceLanguage } from '../utils/error-recovery.util'
import { buildGrammarIgnoreKey, GRAMMAR_IGNORED_STORAGE_KEY } from '../utils/grammar-ignore.util'
import { analyzeGrammar, applySingleGrammarIssue } from '../utils/grammar.util'

export interface LanguageDetectionResult {
  detectedLanguage: string
  confidence: number
}

export interface TranslatorStatusItem {
  sourceLanguage: string
  targetLanguage: string
  status: 'ready' | 'error' | 'downloading'
  noNeedToDownload?: boolean
  progress?: number
  error?: Error
  signal?: AbortSignal
  controller?: AbortController
  instance?: any
}

export interface LanguageDetectorStatusItem {
  status: 'ready' | 'error' | 'downloading'
  progress?: number
  error?: Error
  signal?: AbortSignal
  controller?: AbortController
  instance?: any
}

function getTranslatorAPI(): any {
  if (typeof (globalThis as any).Translator !== 'undefined') return (globalThis as any).Translator
  if (typeof (globalThis as any).translation?.createTranslator !== 'undefined') return (globalThis as any).translation
  if (typeof (globalThis as any).ai?.translator !== 'undefined') return (globalThis as any).ai.translator
  return null
}

function getLanguageDetectorAPI(): any {
  if (typeof (globalThis as any).LanguageDetector !== 'undefined') return (globalThis as any).LanguageDetector
  if (typeof (globalThis as any).translation?.createDetector !== 'undefined') return (globalThis as any).translation
  if (typeof (globalThis as any).ai?.languageDetector !== 'undefined') return (globalThis as any).ai.languageDetector
  return null
}

export const useTranslatorStore = defineStore('translator', () => {
  const { t, locale } = useI18n()

  const isTranslatorSupported = ref(!!getTranslatorAPI())
  const isLanguageDetectorSupported = ref(!!getLanguageDetectorAPI())
  const translatorStatus = ref<TranslatorStatusItem>()
  const languageDetectorStatus = ref<LanguageDetectorStatusItem>()
  const supportMoreLanguages = useStorage('fancy_support_more_languages', false)
  const activeTab = useStorage<'translate' | 'grammar'>('fancy_active_tab', 'translate')
  const translationMode = useStorage<'auto' | 'translate' | 'dictionary'>('fancy_translation_mode', 'auto')
  const dictShowPhonetics = useStorage('fancy_dict_show_phonetics', false)
  const dictShowExamples = useStorage('fancy_dict_show_examples', false)
  const grammarCheckErrors = useStorage('fancy_grammar_check_errors', true)
  const grammarCheckIdiomatic = useStorage('fancy_grammar_check_idiomatic', true)
  const ignoredGrammarEntries = useStorage<IgnoredGrammarEntry[]>(GRAMMAR_IGNORED_STORAGE_KEY, [])
  const ignoredGrammarKeySet = computed(() => new Set(ignoredGrammarEntries.value.map(item => item.key)))

  // 兼容旧版本将 grammar 存在 translationMode 中的本地存储
  if ((translationMode.value as string) === 'grammar') {
    activeTab.value = 'grammar'
    translationMode.value = 'auto'
  }

  function switchTab(tab: 'translate' | 'grammar') {
    if (activeTab.value === tab) {
      return
    }
    activeTab.value = tab
  }

  function sendToGrammarTab(text?: string) {
    if (text?.trim()) {
      _sourceText.value = text.trim()
    }
    if (activeTab.value !== 'grammar') {
      activeTab.value = 'grammar'
    }
    else if (_sourceText.value?.trim()) {
      translate(_sourceText.value)
    }
  }

  function toggleGrammarErrors() {
    if (grammarCheckErrors.value && !grammarCheckIdiomatic.value) {
      // 保证语法纠错与地道润色至少保留一项开启
      grammarCheckIdiomatic.value = true
      grammarCheckErrors.value = false
      return
    }
    grammarCheckErrors.value = !grammarCheckErrors.value
  }

  function toggleGrammarIdiomatic() {
    if (grammarCheckIdiomatic.value && !grammarCheckErrors.value) {
      grammarCheckErrors.value = true
      grammarCheckIdiomatic.value = false
      return
    }
    grammarCheckIdiomatic.value = !grammarCheckIdiomatic.value
  }

  function ignoreGrammarIssue(issue: GrammarIssue) {
    const key = issue.ignoreKey || buildGrammarIgnoreKey(issue)
    if (!ignoredGrammarKeySet.value.has(key)) {
      ignoredGrammarEntries.value = [
        {
          key,
          category: issue.category,
          original: issue.original,
          suggestion: issue.suggestion,
          reason: issue.reason,
          createdAt: Date.now(),
        },
        ...ignoredGrammarEntries.value,
      ]
    }
    if (activeTab.value === 'grammar' && _sourceText.value?.trim()) {
      translate(_sourceText.value)
    }
  }

  function restoreIgnoredGrammarEntry(key: string) {
    ignoredGrammarEntries.value = ignoredGrammarEntries.value.filter(item => item.key !== key)
    if (activeTab.value === 'grammar' && _sourceText.value?.trim()) {
      translate(_sourceText.value)
    }
  }

  function clearIgnoredGrammarEntries() {
    ignoredGrammarEntries.value = []
    if (activeTab.value === 'grammar' && _sourceText.value?.trim()) {
      translate(_sourceText.value)
    }
  }

  function acceptSingleGrammarIssue(issue: GrammarIssue) {
    const currentText = _sourceText.value
    if (!currentText) {
      return
    }
    // 对齐 analyzeGrammar 内部的 trim 偏移
    const leadingSpaces = currentText.length - currentText.trimStart().length
    const adjustedIssue: GrammarIssue = typeof issue.start === 'number' && typeof issue.end === 'number'
      ? { ...issue, start: issue.start + leadingSpaces, end: issue.end + leadingSpaces }
      : issue
    const updated = applySingleGrammarIssue(currentText, adjustedIssue)
    if (updated !== currentText) {
      _sourceText.value = updated
      translate(updated)
    }
  }

  watch(supportMoreLanguages, (val) => {
    if (!val) {
      _sourceLanguage.value = 'auto'
      _targetLanguage.value = 'auto'
    }
    else {
      _sourceLanguage.value = 'auto'
      _targetLanguage.value = 'zh-Hans'
    }
    translate(_sourceText.value)
  })

  watch([activeTab, translationMode, dictShowPhonetics, dictShowExamples, grammarCheckErrors, grammarCheckIdiomatic], () => {
    if (activeTab.value !== 'grammar') {
      grammarResult.value = undefined
    }
    if (_sourceText.value?.trim()) {
      translate(_sourceText.value)
    }
  })

  let firstTime = true
  const _sourceText = ref('')
  const languageDetectionList = ref<LanguageDetectionResult[]>([])

  const _sourceLanguage = ref(isLanguageDetectorSupported.value ? 'auto' : 'en')
  const _realSourceLanguage = ref('')
  const _targetLanguage = ref(supportMoreLanguages.value ? 'zh-Hans' : 'auto')
  const translateController = ref<AbortController>()
  const isTranslating = ref(false)
  const grammarResult = ref<GrammarAnalysisResult>()
  const translateResult = ref<{
    error?: Error
    result: string
    duration?: number
  }>({
    error: undefined,
    result: '',
    duration: undefined,
  })

  const realTargetLanguage = computed(() => {
    if (_targetLanguage.value !== 'auto') {
      return _targetLanguage.value
    }
    const effectiveSource = (_sourceLanguage.value === 'auto'
      ? _realSourceLanguage.value
      : _sourceLanguage.value).toLowerCase()

    if (effectiveSource.startsWith('zh')) {
      return 'en'
    }
    return 'zh-Hans'
  })

  const resolvedMode = computed<'translate' | 'dictionary' | 'grammar'>(() => {
    if (activeTab.value === 'grammar') return 'grammar'
    if (translationMode.value === 'dictionary') return 'dictionary'
    if (translationMode.value === 'translate') return 'translate'
    const effectiveSource = _sourceLanguage.value === 'auto'
      ? _realSourceLanguage.value
      : _sourceLanguage.value
    return isDictionaryCandidate(_sourceText.value, effectiveSource) ? 'dictionary' : 'translate'
  })

  const isCurrentDictionary = computed(() => resolvedMode.value === 'dictionary')
  const isCurrentGrammar = computed(() => activeTab.value === 'grammar')

  const sourceLanguage = computed({
    get: () => _sourceLanguage.value,
    set: (value) => {
      firstTime = false
      updateLangPair({ sourceLanguage: value, targetLanguage: _targetLanguage.value })
    },
  })
  const targetLanguage = computed({
    get: () => _targetLanguage.value,
    set: (value) => {
      firstTime = false
      updateLangPair({ sourceLanguage: _sourceLanguage.value, targetLanguage: value })
    },
  })

  const throttledTranslate = useThrottleFn(translate, 500, true)
  const debouncedGrammarAnalyze = useDebounceFn(translate, 420)

  const sourceText = computed({
    get: () => _sourceText.value,
    set: (value) => {
      _sourceText.value = value
      isTranslating.value = true
      if (activeTab.value === 'grammar') {
        debouncedGrammarAnalyze(value)
      }
      else {
        throttledTranslate(value)
      }
    },
  })

  function updateLangPair(params: { sourceLanguage: string, targetLanguage: string }) {
    let { sourceLanguage, targetLanguage } = params
    if (!sourceLanguage || !targetLanguage) {
      // 若存在空参数，首先进行空参数补全
      if (!sourceLanguage) {
        // 默认源语言为中文或自动检测
        sourceLanguage = isLanguageDetectorSupported.value ? 'auto' : 'zh-Hans'
      }
      if (!targetLanguage) {
        const defaultTargetLanguage = supportMoreLanguages.value ? 'zh-Hans' : 'auto'
        targetLanguage = defaultTargetLanguage
      }
    }
    _sourceLanguage.value = sourceLanguage
    _targetLanguage.value = targetLanguage

    if (_sourceLanguage.value !== 'auto') {
      _realSourceLanguage.value = _sourceLanguage.value
    }

    // 若源语言为自动检测，但是不支持语言检测，默认源语言为中文
    if (_sourceLanguage.value === 'auto' && !isLanguageDetectorSupported.value) {
      _sourceLanguage.value = 'zh-Hans'
      _realSourceLanguage.value = 'zh-Hans'
    }

    // 若源语言为自动检测，则初始化LanguageDetector
    if (_sourceLanguage.value === 'auto') {
      initLanguageDetector()
    }

    translate(_sourceText.value)
  }

  let initLanguageDetectorPromise: Promise<void> | null = null

  async function initLanguageDetector() {
    // 仅在已就绪或下载中时直接返回，允许从 error 状态重新初始化
    if (languageDetectorStatus.value?.status === 'ready' || languageDetectorStatus.value?.status === 'downloading') {
      return
    }
    if (initLanguageDetectorPromise) {
      return initLanguageDetectorPromise
    }
    const detectorAPI = getLanguageDetectorAPI()
    if (!detectorAPI) {
      // 仅在浏览器完全缺失 API 时标记为不支持
      isLanguageDetectorSupported.value = false
      languageDetectorStatus.value = undefined
      return
    }
    isLanguageDetectorSupported.value = true
    languageDetectorStatus.value = undefined

    initLanguageDetectorPromise = (async () => {
      try {
        let availability: any = 'available'
        if (typeof detectorAPI.availability === 'function') {
          availability = await detectorAPI.availability()
        }
        else if (typeof detectorAPI.capabilities === 'function') {
          const caps = await detectorAPI.capabilities()
          availability = caps.available
        }
        if (availability === 'unavailable' || availability === 'no') {
          languageDetectorStatus.value = {
            status: 'error',
            error: new Error('LanguageDetector is unavailable'),
          }
          return
        }
      }
      catch (error) {
        languageDetectorStatus.value = {
          status: 'error',
          error: error instanceof Error ? error : new Error(String(error)),
        }
        return
      }
      languageDetectorStatus.value = {
        status: 'downloading',
        progress: 0,
        error: undefined,
        signal: undefined,
        controller: undefined,
        instance: undefined,
      }
      try {
        const controller = new AbortController()
        languageDetectorStatus.value.signal = controller.signal
        languageDetectorStatus.value.controller = controller
        const createFn = typeof detectorAPI.create === 'function'
          ? detectorAPI.create.bind(detectorAPI)
          : (typeof detectorAPI.createDetector === 'function' ? detectorAPI.createDetector.bind(detectorAPI) : null)
        if (!createFn) {
          throw new Error('LanguageDetector create API is unavailable')
        }
        const instance = await createFn({
          monitor(monitor: any) {
            monitor.addEventListener('downloadprogress', (e: any) => {
              if (languageDetectorStatus.value) {
                languageDetectorStatus.value.progress = e.loaded || 0
              }
            })
          },
          // expectedInputLanguages: LANGUAGES,
        })
        if (languageDetectorStatus.value) {
          languageDetectorStatus.value.instance = instance
          languageDetectorStatus.value.status = 'ready'
        }
      }
      catch (error) {
        if (languageDetectorStatus.value) {
          languageDetectorStatus.value.error = error instanceof Error ? error : new Error(String(error))
          languageDetectorStatus.value.status = 'error'
        }
      }
    })().finally(() => {
      initLanguageDetectorPromise = null
    })

    return initLanguageDetectorPromise
  }

  async function retryLanguageDetector() {
    languageDetectorStatus.value?.controller?.abort()
    languageDetectorStatus.value = undefined
    if (translateResult.value.error) {
      translateResult.value = {
        error: undefined,
        result: translateResult.value.result,
        duration: translateResult.value.duration,
      }
    }
    await initLanguageDetector()
    const updatedStatus = languageDetectorStatus.value as LanguageDetectorStatusItem | undefined
    if (updatedStatus?.status === 'ready' && _sourceText.value?.trim()) {
      await translate(_sourceText.value)
    }
  }

  function selectManualSourceLanguage(lang?: string) {
    const chosenLang = lang && lang !== 'auto'
      ? lang
      : resolveManualSourceLanguage(_sourceText.value, _realSourceLanguage.value, _targetLanguage.value)

    if (languageDetectorStatus.value?.status === 'error') {
      languageDetectorStatus.value = undefined
    }
    if (translateResult.value.error) {
      translateResult.value = {
        error: undefined,
        result: '',
        duration: undefined,
      }
    }
    sourceLanguage.value = chosenLang
  }

  async function retryTranslator() {
    translateController.value?.abort()
    translatorStatus.value?.instance?.destroy?.()
    translatorStatus.value = undefined
    translateResult.value = {
      error: undefined,
      result: '',
      duration: undefined,
    }
    if (_sourceText.value?.trim()) {
      await translate(_sourceText.value)
    }
    else if (_realSourceLanguage.value) {
      const controller = new AbortController()
      translateController.value = controller
      await initTranslator(controller.signal).catch(() => {})
    }
  }

  let cachedBackTranslatePair: { zhCode: string, fwd: any, rev: any } | null = null

  async function localBackTranslateEn(text: string, signal: AbortSignal): Promise<string | null> {
    const translatorAPI = getTranslatorAPI()
    if (!translatorAPI || typeof translatorAPI.availability !== 'function') {
      return null
    }
    const createFn = typeof translatorAPI.create === 'function'
      ? translatorAPI.create.bind(translatorAPI)
      : (typeof translatorAPI.createTranslator === 'function' ? translatorAPI.createTranslator.bind(translatorAPI) : null)
    if (!createFn) {
      return null
    }

    if (!cachedBackTranslatePair) {
      const zhCandidates = ['zh-Hans', 'zh']
      let zhCode: string | null = null
      for (const candidate of zhCandidates) {
        try {
          const fwd = await translatorAPI.availability({ sourceLanguage: 'en', targetLanguage: candidate })
          const rev = await translatorAPI.availability({ sourceLanguage: candidate, targetLanguage: 'en' })
          if ((fwd === 'available' || fwd === 'readily') && (rev === 'available' || rev === 'readily')) {
            zhCode = candidate
            break
          }
        }
        catch {}
      }

      if (!zhCode || signal.aborted) {
        return null
      }

      try {
        const fwd = await createFn({ sourceLanguage: 'en', targetLanguage: zhCode })
        if (signal.aborted) {
          fwd?.destroy?.()
          return null
        }
        const rev = await createFn({ sourceLanguage: zhCode, targetLanguage: 'en' })
        if (signal.aborted) {
          fwd?.destroy?.()
          rev?.destroy?.()
          return null
        }
        cachedBackTranslatePair = { zhCode, fwd, rev }
      }
      catch {
        return null
      }
    }

    try {
      const zhText = await cachedBackTranslatePair.fwd.translate(text, { signal })
      if (!zhText || signal.aborted) {
        return null
      }
      const polishedEn = await cachedBackTranslatePair.rev.translate(zhText, { signal })
      return typeof polishedEn === 'string' ? polishedEn : null
    }
    catch {
      if (!signal.aborted && cachedBackTranslatePair) {
        cachedBackTranslatePair.fwd?.destroy?.()
        cachedBackTranslatePair.rev?.destroy?.()
        cachedBackTranslatePair = null
      }
      return null
    }
  }

  async function translate(text: string) {
    if (firstTime) {
      firstTime = false
      updateLangPair({ sourceLanguage: _sourceLanguage.value, targetLanguage: _targetLanguage.value })
    }
    const start = performance.now()
    if (!text?.trim() || !_sourceLanguage.value || !_targetLanguage.value) {
      isTranslating.value = false
      grammarResult.value = undefined
      translateResult.value = {
        error: undefined,
        result: '',
        duration: undefined,
      }
      languageDetectionList.value = []
      if (_sourceLanguage.value === 'auto') {
        _realSourceLanguage.value = ''
      }
      return
    }
    isTranslating.value = true
    translateController.value?.abort()
    let sourceLanguage = _sourceLanguage.value
    const controller = new AbortController()
    translateController.value = controller
    function isOutdated() {
      return controller.signal.aborted
    }

    if (activeTab.value === 'grammar') {
      try {
        if (sourceLanguage === 'auto') {
          if (languageDetectorStatus.value?.instance) {
            const detected = await languageDetectorStatus.value.instance.detect(text, {
              signal: controller.signal,
            }).catch(() => [])
            if (isOutdated()) {
              return
            }
            const raw = detected[0]?.detectedLanguage
            sourceLanguage = raw?.startsWith('zh') ? 'zh-Hans' : (raw && raw !== 'und' ? raw : (/[\u4E00-\u9FFF]/.test(text) ? 'zh-Hans' : 'en'))
          }
          else {
            sourceLanguage = /[\u4E00-\u9FFF]/.test(text) ? 'zh-Hans' : 'en'
          }
        }
        _realSourceLanguage.value = sourceLanguage

        const res = await analyzeGrammar(text, {
          checkGrammar: grammarCheckErrors.value,
          checkIdiomatic: grammarCheckIdiomatic.value,
          sourceLanguage,
          uiLocale: locale.value,
          signal: controller.signal,
          ignoredKeys: ignoredGrammarKeySet.value,
          backTranslate: t => localBackTranslateEn(t, controller.signal),
        })

        if (isOutdated()) {
          return
        }

        grammarResult.value = res
        translateResult.value = {
          error: undefined,
          result: res.correctedText,
          duration: performance.now() - start,
        }
        isTranslating.value = false
        return
      }
      catch (error) {
        if (isOutdated()) {
          return
        }
        grammarResult.value = undefined
        translateResult.value = {
          error: error as Error,
          result: '',
        }
        isTranslating.value = false
        return
      }
    }

    grammarResult.value = undefined

    if (sourceLanguage === 'auto') {
      // 此时需要使用语言检测模型
      if (!languageDetectorStatus.value?.instance) {
        await initLanguageDetector()
      }
      if (isOutdated()) {
        return
      }
      if (!languageDetectorStatus.value?.instance) {
        isTranslating.value = false
        return
      }
      languageDetectionList.value = []
      const detectedLanguage = await languageDetectorStatus.value.instance.detect(text, {
        signal: controller.signal,
      }).catch(() => {
        return []
      })
      if (isOutdated()) {
        return
      }
      languageDetectionList.value = detectedLanguage
      let rawDetected = detectedLanguage[0]?.detectedLanguage
      if (rawDetected === 'zh') {
        rawDetected = 'zh-Hans'
      }
      if (rawDetected && rawDetected.startsWith('zh-')) {
        rawDetected = 'zh-Hans'
      }
      if (!supportMoreLanguages.value) {
        // 未开启更多语言支持，只支持中英文互译
        if (rawDetected === 'zh-Hans') {
          sourceLanguage = 'zh-Hans'
        }
        else if (rawDetected === 'und') {
          sourceLanguage = 'und'
        }
        else {
          sourceLanguage = 'en'
        }
      }
      else {
        sourceLanguage = rawDetected
      }
      if (sourceLanguage === 'und') {
        // 未知语言
        sourceLanguage = 'und'
        translateResult.value = {
          error: new Error(t('language_detection_failed')),
          result: '',
        }
      }
      _realSourceLanguage.value = sourceLanguage
    }
    else {
      _realSourceLanguage.value = sourceLanguage
    }

    const targetLanguage = realTargetLanguage.value

    if (!translatorStatus.value?.instance || translatorStatus.value?.sourceLanguage !== sourceLanguage || translatorStatus.value?.targetLanguage !== targetLanguage) {
      translatorStatus.value?.instance?.destroy?.()
      translatorStatus.value = undefined
      await initTranslator(controller.signal).catch(() => { })
    }

    if (isOutdated()) {
      return
    }

    const isDict = translationMode.value === 'dictionary'
      || (translationMode.value === 'auto' && isDictionaryCandidate(text, sourceLanguage))

    if (isDict) {
      try {
        translateResult.value = {
          error: undefined,
          result: '',
          duration: performance.now() - start,
        }

        const helperTranslate = async (t: string) => {
          if (translatorStatus.value?.instance?.translate) {
            try {
              return await translatorStatus.value.instance.translate(t)
            }
            catch {}
          }
          return t
        }

        const targetLangName = targetLanguage === 'zh-Hans' ? '中文' : (targetLanguage === 'en' ? '英语' : targetLanguage)

        const res = await resolveDictionaryEntry(text, {
          showPhonetics: dictShowPhonetics.value,
          showExamples: dictShowExamples.value,
          targetLangName,
          signal: controller.signal,
          onChunk: (chunk) => {
            if (isOutdated()) return
            translateResult.value.result = chunk
            translateResult.value.duration = performance.now() - start
          },
          translatorTranslate: helperTranslate,
        })

        if (isOutdated()) return
        translateResult.value.result = res
        translateResult.value.duration = performance.now() - start
        isTranslating.value = false
        return
      }
      catch (error) {
        if (isOutdated()) return
        translateResult.value = {
          error: error as Error,
          result: '',
        }
        isTranslating.value = false
        return
      }
    }

    if (!translatorStatus.value?.instance) {
      translateResult.value = {
        error: undefined,
        result: '',
        duration: undefined,
      }
      isTranslating.value = false
      return
    }
    try {
      const instance = translatorStatus.value.instance
      translateResult.value = {
        error: undefined,
        result: '',
        duration: performance.now() - start,
      }

      if (typeof instance.translateStreaming === 'function') {
        let streamResult = instance.translateStreaming(text.trim().replace(/\n/g, '<br>'), {
          signal: controller.signal,
        })
        if (streamResult && typeof streamResult.then === 'function') {
          streamResult = await streamResult
        }
        if (isOutdated()) return

        if (streamResult && typeof streamResult.getReader === 'function') {
          const reader = streamResult.getReader()
          while (true) {
            if (isOutdated()) return
            const { done, value } = await reader.read()
            if (done) break
            translateResult.value.result += (typeof value === 'string' ? value : '')
            translateResult.value.duration = performance.now() - start
          }
        } else if (streamResult && typeof streamResult[Symbol.asyncIterator] === 'function') {
          for await (const chunk of streamResult) {
            if (isOutdated()) return
            translateResult.value.result += (typeof chunk === 'string' ? chunk : '')
            translateResult.value.duration = performance.now() - start
          }
        } else {
          translateResult.value.result = String(streamResult || '')
        }
      } else if (typeof instance.translate === 'function') {
        const fullText = await instance.translate(text.trim().replace(/\n/g, '<br>'), {
          signal: controller.signal,
        })
        if (isOutdated()) return
        translateResult.value.result = fullText
        translateResult.value.duration = performance.now() - start
      }

      isTranslating.value = false
    }
    catch (error) {
      if (isOutdated()) {
        return
      }
      translateResult.value = {
        error: error as Error,
        result: '',
      }
      isTranslating.value = false
    }
  }

  async function initTranslator(signal: AbortSignal) {
    if (signal.aborted) {
      return
    }
    const currentSourceLang = _realSourceLanguage.value
    const currentTargetLang = realTargetLanguage.value
    const translatorAPI = getTranslatorAPI()
    if (!translatorAPI) {
      isTranslatorSupported.value = false
      return
    }

    // 针对 Chrome 进行语言代码适配候选
    const langCandidates = [
      { src: currentSourceLang, tgt: currentTargetLang },
      { src: currentSourceLang === 'zh-Hans' ? 'zh' : currentSourceLang, tgt: currentTargetLang === 'zh-Hans' ? 'zh' : currentTargetLang },
      { src: currentSourceLang === 'zh' ? 'zh-Hans' : currentSourceLang, tgt: currentTargetLang === 'zh' ? 'zh-Hans' : currentTargetLang },
    ]

    let bestPair = langCandidates[0]
    let status: any = 'unavailable'
    let lastAvailabilityError: Error | undefined

    for (const pair of langCandidates) {
      try {
        if (typeof translatorAPI.availability === 'function') {
          status = await translatorAPI.availability({
            sourceLanguage: pair.src,
            targetLanguage: pair.tgt,
          })
        }
        else if (typeof translatorAPI.capabilities === 'function') {
          const caps = await translatorAPI.capabilities()
          status = caps.available
        }
        if (status === 'downloading' || status === 'downloadable' || status === 'available' || status === 'readily' || status === 'after-download') {
          bestPair = pair
          lastAvailabilityError = undefined
          break
        }
      }
      catch (e) {
        lastAvailabilityError = e instanceof Error ? e : new Error(String(e))
      }
    }

    if (signal.aborted) {
      return
    }

    if (status === 'unavailable' || status === 'no') {
      translatorStatus.value = {
        sourceLanguage: currentSourceLang,
        targetLanguage: currentTargetLang,
        status: 'error',
        error: lastAvailabilityError || new Error(t('lang_pair_not_supported', {
          sourceLang: currentSourceLang,
          targetLang: currentTargetLang,
        })),
      }
    }
    else if (status === 'downloading' || status === 'downloadable' || status === 'available' || status === 'readily' || status === 'after-download') {
      translatorStatus.value = {
        sourceLanguage: currentSourceLang,
        targetLanguage: currentTargetLang,
        noNeedToDownload: status === 'available' || status === 'readily',
        status: 'downloading',
        error: undefined,
        progress: 0,
      }
      try {
        const createFn = typeof translatorAPI.create === 'function'
          ? translatorAPI.create.bind(translatorAPI)
          : (typeof translatorAPI.createTranslator === 'function' ? translatorAPI.createTranslator.bind(translatorAPI) : null)

        const instance = await createFn({
          sourceLanguage: bestPair.src,
          targetLanguage: bestPair.tgt,
          monitor(monitor: any) {
            monitor.addEventListener('downloadprogress', (e: any) => {
              if (signal.aborted) {
                return
              }
              if (translatorStatus.value) {
                translatorStatus.value.progress = e.loaded || 0
              }
            })
          },
        })
        if (signal.aborted) {
          instance.destroy?.()
          return
        }
        if (translatorStatus.value) {
          translatorStatus.value.instance = instance
          translatorStatus.value.status = 'ready'
        }
      }
      catch (error) {
        if (signal.aborted) {
          return
        }
        if (translatorStatus.value) {
          translatorStatus.value.error = error as Error
          translatorStatus.value.status = 'error'
        }
      }
    }
  }

  /**
   * 预热翻译模型：页面加载后在后台预先创建 en→zh-Hans 翻译器实例，
   * 使用户首次输入文字时无需等待模型下载/初始化，实现秒级翻译响应。
   */
  async function preloadDefaultTranslator() {
    // 如果已经有翻译器实例，无需预热
    if (translatorStatus.value?.instance) {
      return
    }
    const translatorAPI = getTranslatorAPI()
    if (!translatorAPI) {
      return
    }

    const preloadSource = 'en'
    const preloadTarget = 'zh-Hans'

    // 尝试多种语言代码（兼容 Chrome 用 'zh' 和 Edge 用 'zh-Hans'）
    const langCandidates = [
      { src: preloadSource, tgt: preloadTarget },
      { src: preloadSource, tgt: 'zh' },
    ]

    let bestPair = langCandidates[0]
    let status: any = 'unavailable'

    for (const pair of langCandidates) {
      try {
        if (typeof translatorAPI.availability === 'function') {
          status = await translatorAPI.availability({
            sourceLanguage: pair.src,
            targetLanguage: pair.tgt,
          })
        } else if (typeof translatorAPI.capabilities === 'function') {
          const caps = await translatorAPI.capabilities()
          status = caps.available
        }
        if (status === 'downloading' || status === 'downloadable' || status === 'available' || status === 'readily' || status === 'after-download') {
          bestPair = pair
          break
        }
      } catch (_e) {}
    }

    if (status === 'unavailable' || status === 'no') {
      return
    }

    try {
      const createFn = typeof translatorAPI.create === 'function'
        ? translatorAPI.create.bind(translatorAPI)
        : (typeof translatorAPI.createTranslator === 'function' ? translatorAPI.createTranslator.bind(translatorAPI) : null)
      if (!createFn) return

      const instance = await createFn({
        sourceLanguage: bestPair.src,
        targetLanguage: bestPair.tgt,
        monitor(monitor: any) {
          monitor.addEventListener('downloadprogress', (e: any) => {
            if (translatorStatus.value) {
              translatorStatus.value.progress = e.loaded || 0
            }
          })
        },
      })

      // 预热完成后，只有在还没有其他翻译器实例时才设置
      if (!translatorStatus.value?.instance) {
        translatorStatus.value = {
          sourceLanguage: preloadSource,
          targetLanguage: preloadTarget,
          noNeedToDownload: status === 'available' || status === 'readily',
          status: 'ready',
          error: undefined,
          progress: 100,
          instance,
        }
        console.log('[Translator] Preloaded en→zh-Hans translator instance')
      } else {
        // 已有实例，销毁预热的实例
        instance.destroy?.()
      }
    } catch (e) {
      console.warn('[Translator] Preload failed (non-blocking):', e)
    }
  }

  // 页面加载后延迟 500ms 开始预热，避免阻塞首屏渲染
  setTimeout(() => {
    preloadDefaultTranslator()
  }, 500)

  // 同时预热语言检测器
  setTimeout(() => {
    if (isLanguageDetectorSupported.value && !languageDetectorStatus.value?.instance) {
      initLanguageDetector()
    }
  }, 600)

  return {
    isTranslatorSupported,
    isLanguageDetectorSupported,
    sourceLanguage,
    targetLanguage,
    realTargetLanguage,
    translatorStatus,
    languageDetectorStatus,
    sourceText,
    isTranslating,
    translateResult,
    realSourceLanguage: _realSourceLanguage,
    languageDetectionList,
    supportMoreLanguages,
    activeTab,
    switchTab,
    sendToGrammarTab,
    translationMode,
    dictShowPhonetics,
    dictShowExamples,
    grammarCheckErrors,
    grammarCheckIdiomatic,
    toggleGrammarErrors,
    toggleGrammarIdiomatic,
    ignoredGrammarEntries,
    ignoreGrammarIssue,
    restoreIgnoredGrammarEntry,
    clearIgnoredGrammarEntries,
    acceptSingleGrammarIssue,
    grammarResult,
    resolvedMode,
    isCurrentDictionary,
    isCurrentGrammar,
    translate,
    initLanguageDetector,
    retryLanguageDetector,
    retryTranslator,
    selectManualSourceLanguage,
  }
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useTranslatorStore, import.meta.hot))
}
