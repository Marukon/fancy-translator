import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { createRenderer, defineComponent } from 'vue'
import { createI18n } from 'vue-i18n'
import enUS from '../../locales/en-US.json'
import zhCN from '../../locales/zh-CN.json'
import { useTranslatorStore } from '../../stores/translator'
import { classifyError, resolveManualSourceLanguage } from '../error-recovery.util'

function getNestedLocaleValue(obj: Record<string, any>, key: string): string | undefined {
  return key.split('.').reduce<any>((acc, part) => (acc && typeof acc === 'object' ? acc[part] : undefined), obj)
}

function createMemoryStorage(): Storage {
  const store = new Map<string, string>()
  return {
    get length() {
      return store.size
    },
    clear() {
      store.clear()
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null
    },
    removeItem(key: string) {
      store.delete(key)
    },
    setItem(key: string, value: string) {
      store.set(key, String(value))
    },
  }
}

const noopRenderer = createRenderer({
  patchProp() {},
  insert() {},
  remove() {},
  createElement: () => ({}),
  createText: () => ({}),
  createComment: () => ({}),
  setText() {},
  setElementText() {},
  parentNode: () => null,
  nextSibling: () => null,
})

function mountTranslatorStore() {
  const pinia = createPinia()
  const i18n = createI18n({
    legacy: false,
    locale: 'en-US',
    messages: {
      'en-US': enUS,
      'zh-CN': zhCN,
    },
  })

  let store!: ReturnType<typeof useTranslatorStore>
  const Root = defineComponent({
    setup() {
      store = useTranslatorStore()
      return () => null
    },
  })

  const app = noopRenderer.createApp(Root)
  app.use(pinia)
  app.use(i18n)
  setActivePinia(pinia)
  app.mount({})
  return store
}

describe('classifyError', () => {
  it('classifies unsupported_browser with open_grammar fallback and Edge/Chrome guidance', () => {
    const descriptor = classifyError(null, 'unsupported_browser')
    expect(descriptor.code).toBe('browser_unsupported')
    expect(descriptor.retryable).toBe(false)
    expect(descriptor.fallbackAction).toBe('open_grammar')
    expect(descriptor.guidanceKey).toBe('browser_not_support')
    expect(enUS.browser_not_support).toContain('Microsoft Edge 138+')
    expect(enUS.browser_not_support).toContain('Google Chrome 138+')
    expect(zhCN.browser_not_support).toContain('Microsoft Edge 138+')
    expect(zhCN.browser_not_support).toContain('Google Chrome 138+')
  })

  it('classifies DOMException and network errors for language_detector with retry and manual fallback', () => {
    const networkErr = new DOMException('Failed to fetch model', 'NetworkError')
    const networkDesc = classifyError(networkErr, 'language_detector')
    expect(networkDesc.code).toBe('network_download_failed')
    expect(networkDesc.retryable).toBe(true)
    expect(networkDesc.fallbackAction).toBe('select_manual_language')
    expect(networkDesc.rawMessage).toBe('Failed to fetch model')

    const quotaErr = new DOMException('Not enough disk space', 'QuotaExceededError')
    const quotaDesc = classifyError(quotaErr, 'language_detector')
    expect(quotaDesc.code).toBe('storage_quota_exceeded')
    expect(quotaDesc.retryable).toBe(true)
    expect(quotaDesc.fallbackAction).toBe('select_manual_language')

    const gestureErr = new DOMException('Requires a user gesture', 'NotAllowedError')
    const gestureDesc = classifyError(gestureErr, 'language_detector')
    expect(gestureDesc.code).toBe('user_gesture_required')
    expect(gestureDesc.retryable).toBe(true)
    expect(gestureDesc.fallbackAction).toBe('select_manual_language')

    const unavailableErr = new Error('LanguageDetector is unavailable')
    const unavailableDesc = classifyError(unavailableErr, 'language_detector')
    expect(unavailableDesc.code).toBe('language_detector_unavailable')
    expect(unavailableDesc.retryable).toBe(true)
    expect(unavailableDesc.fallbackAction).toBe('select_manual_language')
  })

  it('classifies translator errors with retry and no manual language fallback', () => {
    const unsupportedPair = new Error('Translation from en to xx is not supported')
    const pairDesc = classifyError(unsupportedPair, 'translator')
    expect(pairDesc.code).toBe('language_pair_unsupported')
    expect(pairDesc.retryable).toBe(true)
    expect(pairDesc.fallbackAction).toBe('none')

    const abortErr = new DOMException('The operation was aborted', 'AbortError')
    const abortDesc = classifyError(abortErr, 'translator')
    expect(abortDesc.code).toBe('aborted')
    expect(abortDesc.retryable).toBe(true)

    const genericErr = new Error('Unexpected model crash')
    const genericDesc = classifyError(genericErr, 'translator')
    expect(genericDesc.code).toBe('model_load_failed')
    expect(genericDesc.titleKey).toBe('translator_model_download_failed')
    expect(genericDesc.retryable).toBe(true)
    expect(genericDesc.rawMessage).toBe('Unexpected model crash')
  })

  it('classifies clipboard permission denied vs unavailable', () => {
    const deniedErr = new DOMException('Read permission denied', 'NotAllowedError')
    const deniedDesc = classifyError(deniedErr, 'clipboard')
    expect(deniedDesc.code).toBe('clipboard_permission_denied')
    expect(deniedDesc.retryable).toBe(false)
    expect(deniedDesc.fallbackAction).toBe('none')

    const unavailableErr = new Error('Clipboard readText API is unavailable')
    const unavailableDesc = classifyError(unavailableErr, 'clipboard')
    expect(unavailableDesc.code).toBe('clipboard_unavailable')
    expect(unavailableDesc.retryable).toBe(false)
  })

  it('maps every descriptor titleKey and guidanceKey to valid en-US and zh-CN locale strings', () => {
    const samples = [
      classifyError(null, 'unsupported_browser'),
      classifyError(new DOMException('net error', 'NetworkError'), 'language_detector'),
      classifyError(new DOMException('disk full', 'QuotaExceededError'), 'language_detector'),
      classifyError(new DOMException('user gesture', 'NotAllowedError'), 'language_detector'),
      classifyError(new DOMException('aborted', 'AbortError'), 'language_detector'),
      classifyError(new Error('LanguageDetector is unavailable'), 'language_detector'),
      classifyError(new Error('boom'), 'language_detector'),
      classifyError(new Error('Translation from en to fr is not supported'), 'translator'),
      classifyError(new Error('boom'), 'translator'),
      classifyError(new DOMException('denied', 'NotAllowedError'), 'clipboard'),
      classifyError(new Error('Clipboard unavailable'), 'clipboard'),
    ]

    for (const desc of samples) {
      const enTitle = getNestedLocaleValue(enUS, desc.titleKey)
      const zhTitle = getNestedLocaleValue(zhCN, desc.titleKey)
      const enGuidance = getNestedLocaleValue(enUS, desc.guidanceKey)
      const zhGuidance = getNestedLocaleValue(zhCN, desc.guidanceKey)

      expect(typeof enTitle).toBe('string')
      expect(enTitle!.length).toBeGreaterThan(0)
      expect(typeof zhTitle).toBe('string')
      expect(zhTitle!.length).toBeGreaterThan(0)
      expect(typeof enGuidance).toBe('string')
      expect(enGuidance!.length).toBeGreaterThan(0)
      expect(typeof zhGuidance).toBe('string')
      expect(zhGuidance!.length).toBeGreaterThan(0)
    }
  })
})

describe('resolveManualSourceLanguage', () => {
  it('infers zh-Hans for Chinese text and en for English text', () => {
    expect(resolveManualSourceLanguage('你好世界')).toBe('zh-Hans')
    expect(resolveManualSourceLanguage('Hello world')).toBe('en')
  })

  it('preserves a valid detected language and avoids matching targetLanguage', () => {
    expect(resolveManualSourceLanguage('bonjour', 'fr', 'en')).toBe('fr')
    expect(resolveManualSourceLanguage('Hello world', '', 'en')).toBe('zh-Hans')
    expect(resolveManualSourceLanguage('你好', '', 'zh-Hans')).toBe('en')
  })
})

describe('useTranslatorStore recovery transitions', () => {
  const originalLanguageDetector = (globalThis as any).LanguageDetector
  const originalTranslator = (globalThis as any).Translator
  const originalLocalStorage = (globalThis as any).localStorage

  beforeEach(() => {
    ;(globalThis as any).localStorage = createMemoryStorage()
    delete (globalThis as any).LanguageDetector
    delete (globalThis as any).Translator
  })

  afterEach(() => {
    if (originalLanguageDetector === undefined) {
      delete (globalThis as any).LanguageDetector
    }
    else {
      (globalThis as any).LanguageDetector = originalLanguageDetector
    }
    if (originalTranslator === undefined) {
      delete (globalThis as any).Translator
    }
    else {
      (globalThis as any).Translator = originalTranslator
    }
    if (originalLocalStorage === undefined) {
      delete (globalThis as any).localStorage
    }
    else {
      (globalThis as any).localStorage = originalLocalStorage
    }
  })

  it('marks isLanguageDetectorSupported false only on permanent API absence', async () => {
    const store = mountTranslatorStore()
    expect(store.isLanguageDetectorSupported).toBe(false)
    await store.initLanguageDetector()
    expect(store.isLanguageDetectorSupported).toBe(false)
    expect(store.languageDetectorStatus).toBeUndefined()
  })

  it('recovers from transient availability and download errors on retryLanguageDetector without losing sourceText', async () => {
    let availabilityCalls = 0
    ;(globalThis as any).LanguageDetector = {
      async availability() {
        availabilityCalls++
        if (availabilityCalls === 1) {
          throw new DOMException('Temporary network issue', 'NetworkError')
        }
        return 'available'
      },
      async create() {
        return {
          async detect() {
            return [{ detectedLanguage: 'en', confidence: 0.99 }]
          },
        }
      },
    }

    ;(globalThis as any).Translator = {
      async availability() {
        return 'available'
      },
      async create() {
        return {
          async translate(text: string) {
            return `translated:${text}`
          },
        }
      },
    }

    const store = mountTranslatorStore()
    store.translationMode = 'translate'
    expect(store.isLanguageDetectorSupported).toBe(true)

    store.sourceText = 'Hello world, this is a test sentence.'
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(store.isLanguageDetectorSupported).toBe(true)
    expect(store.languageDetectorStatus?.status).toBe('error')
    expect(store.sourceText).toBe('Hello world, this is a test sentence.')

    await store.retryLanguageDetector()
    expect(store.isLanguageDetectorSupported).toBe(true)
    expect(store.languageDetectorStatus?.status).toBe('ready')
    expect(store.sourceText).toBe('Hello world, this is a test sentence.')
    expect(store.translateResult.result).toBe('translated:Hello world, this is a test sentence.')
  })

  it('switches sourceLanguage away from auto and translates sourceText on selectManualSourceLanguage', async () => {
    ;(globalThis as any).LanguageDetector = {
      async availability() {
        return 'unavailable'
      },
      async create() {
        throw new Error('should not be called')
      },
    }

    ;(globalThis as any).Translator = {
      async availability() {
        return 'available'
      },
      async create() {
        return {
          async translate(text: string) {
            return `manual:${text}`
          },
        }
      },
    }

    const store = mountTranslatorStore()
    store.translationMode = 'translate'
    store.sourceText = 'Keep this text intact during fallback.'
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(store.languageDetectorStatus?.status).toBe('error')
    expect(store.sourceLanguage).toBe('auto')

    store.selectManualSourceLanguage()
    await new Promise(resolve => setTimeout(resolve, 20))

    expect(store.sourceLanguage).toBe('en')
    expect(store.languageDetectorStatus).toBeUndefined()
    expect(store.sourceText).toBe('Keep this text intact during fallback.')
    expect(store.translateResult.result).toBe('manual:Keep this text intact during fallback.')
  })

  it('clears translator error and retries model creation while preserving sourceText on retryTranslator', async () => {
    let createCalls = 0
    ;(globalThis as any).Translator = {
      async availability() {
        return 'available'
      },
      async create() {
        createCalls++
        if (createCalls === 1) {
          throw new DOMException('Download interrupted', 'NetworkError')
        }
        return {
          async translate(text: string) {
            return `ok:${text}`
          },
        }
      },
    }

    const store = mountTranslatorStore()
    store.translationMode = 'translate'
    store.sourceLanguage = 'en'
    store.targetLanguage = 'zh-Hans'
    store.sourceText = 'Preserve my sentence across retries.'
    await new Promise(resolve => setTimeout(resolve, 20))

    expect(store.translatorStatus?.status).toBe('error')
    expect(store.sourceText).toBe('Preserve my sentence across retries.')

    await store.retryTranslator()

    expect(store.translatorStatus?.status).toBe('ready')
    expect(store.sourceText).toBe('Preserve my sentence across retries.')
    expect(store.translateResult.result).toBe('ok:Preserve my sentence across retries.')
  })
})
