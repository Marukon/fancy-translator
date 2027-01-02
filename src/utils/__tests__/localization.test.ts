import { afterEach, describe, expect, it } from 'bun:test'
import { createI18n } from 'vue-i18n'
import enUS from '../../locales/en-US.json'
import zhCN from '../../locales/zh-CN.json'
import { buildBrowserDictPrompt, filterDictOutput, resolveDictionaryEntry } from '../dict.util'
import { getLocalizedLanguageName } from '../lang-display.util'

const originalFetch = globalThis.fetch
const originalAi = (globalThis as any).ai
const originalLanguageModel = (globalThis as any).LanguageModel

afterEach(() => {
  globalThis.fetch = originalFetch
  ;(globalThis as any).ai = originalAi
  ;(globalThis as any).LanguageModel = originalLanguageModel
})

describe('Localization — Locale Bundles & Jargon Removal', () => {
  const forbiddenJargon = ['Harper WASM', 'Back-translation', 'Proofreader API', 'Proofreader', '回译']

  it('contains no internal engine jargon in en-US or zh-CN grammar_engine_* keys', () => {
    for (const [localeName, bundle] of [['en-US', enUS], ['zh-CN', zhCN]] as const) {
      const engineEntries = Object.entries(bundle).filter(([key]) => key.startsWith('grammar_engine_'))
      expect(engineEntries.length).toBeGreaterThanOrEqual(8)
      for (const [key, value] of engineEntries) {
        for (const term of forbiddenJargon) {
          expect(value, `${localeName}.${key} should not contain "${term}"`).not.toContain(term)
        }
      }
    }
  })

  it('uses localized separators in grammar_engine_meta', () => {
    expect(enUS.grammar_engine_meta).toContain(': {engine}')
    expect(enUS.grammar_engine_meta).not.toContain('：')
    expect(zhCN.grammar_engine_meta).toContain('：{engine}')
  })

  it('provides localized app title and footer copy in both locales', () => {
    expect(enUS.app_title).toBe('Bubu Fanyi')
    expect(zhCN.app_title).toBe('布布翻译')
    expect(enUS.footer_love).not.toMatch(/[\u4E00-\u9FFF]/)
    expect(zhCN.footer_love).toMatch(/[\u4E00-\u9FFF]/)
    expect(enUS.footer_credits).toContain('{author}')
    expect(zhCN.footer_credits).toContain('{author}')
    expect(zhCN.reload_prompt.ready).not.toContain('Bubu Fanyi')
  })

  it('pluralizes history minutes_ago correctly in English and Chinese', () => {
    const i18n = createI18n({
      legacy: false,
      locale: 'en-US',
      messages: { 'en-US': enUS, 'zh-CN': zhCN },
    })

    expect(i18n.global.t('minutes_ago', { count: 1 }, 1)).toBe('1 min ago')
    expect(i18n.global.t('minutes_ago', { count: 2 }, 2)).toBe('2 mins ago')
    expect(i18n.global.t('minutes_ago', { count: 15 }, 15)).toBe('15 mins ago')

    i18n.global.locale.value = 'zh-CN'
    expect(i18n.global.t('minutes_ago', { count: 1 }, 1)).toBe('1 分钟前')
    expect(i18n.global.t('minutes_ago', { count: 5 }, 5)).toBe('5 分钟前')
  })
})

describe('Localization — getLocalizedLanguageName', () => {
  it('formats BCP-47 language codes into localized display names without raw codes', () => {
    expect(getLocalizedLanguageName('zh-Hans', 'en-US', enUS.unknown_language)).toBe('Simplified Chinese')
    expect(getLocalizedLanguageName('en', 'en-US', enUS.unknown_language)).toBe('English')
    expect(getLocalizedLanguageName('und', 'en-US', enUS.unknown_language)).toBe('Unknown')

    expect(getLocalizedLanguageName('zh-Hans', 'zh-CN', zhCN.unknown_language)).toBe('简体中文')
    expect(getLocalizedLanguageName('en', 'zh-CN', zhCN.unknown_language)).toBe('英语')
    expect(getLocalizedLanguageName('und', 'zh-CN', zhCN.unknown_language)).toBe('未知语言')
  })
})

describe('Localization — Dictionary Prompts, Fallback Formatting & Filtering', () => {
  it('builds English prompts for en-US and Chinese prompts for zh-CN', () => {
    const enPrompt = buildBrowserDictPrompt('apple', 'Simplified Chinese', true, true, 'en-US')
    expect(enPrompt).toContain('Simplified Chinese definitions')
    expect(enPrompt).toContain('Pronunciation:')
    expect(enPrompt).toContain('Examples:')
    expect(enPrompt).not.toMatch(/[\u4E00-\u9FFF]/)

    const zhPrompt = buildBrowserDictPrompt('apple', '简体中文', false, false, 'zh-CN')
    expect(zhPrompt).toContain('简体中文释义')
    expect(zhPrompt).toContain('待解析词条')
  })

  it('sends localized systemPrompt and user prompt to Browser Prompt API', async () => {
    let capturedSystemPrompt = ''
    let capturedUserPrompt = ''

    ;(globalThis as any).LanguageModel = {
      async create(opts: { systemPrompt: string }) {
        capturedSystemPrompt = opts.systemPrompt
        return {
          async prompt(userPrompt: string) {
            capturedUserPrompt = userPrompt
            return '**[noun]**\n• A round fruit'
          },
          destroy() {},
        }
      },
    }

    const res = await resolveDictionaryEntry('apple', {
      locale: 'en-US',
      targetLangName: 'English',
      showPhonetics: false,
      showExamples: false,
    })

    expect(capturedSystemPrompt).not.toMatch(/[\u4E00-\u9FFF]/)
    expect(capturedUserPrompt).not.toMatch(/[\u4E00-\u9FFF]/)
    expect(res).toContain('A round fruit')
  })

  it('renders English fallback dictionary labels in en-US and Chinese labels in zh-CN', async () => {
    ;(globalThis as any).ai = undefined
    ;(globalThis as any).LanguageModel = undefined

    globalThis.fetch = (async () => new Response(JSON.stringify([
      {
        phonetic: '/ˈæp.əl/',
        meanings: [
          {
            partOfSpeech: '',
            definitions: [
              {
                definition: 'A sweet fruit.',
                example: 'She ate an apple.',
              },
            ],
          },
        ],
      },
    ]), { status: 200 })) as unknown as typeof fetch

    const enOut = await resolveDictionaryEntry('apple', {
      locale: 'en-US',
      labels: {
        pronunciation: enUS.dict_label_pronunciation,
        coreTranslation: enUS.dict_label_core_translation,
        coreDefinition: enUS.dict_label_core_definition,
        defaultPartOfSpeech: enUS.dict_label_default_pos,
        example: enUS.dict_label_example,
        exampleTranslation: enUS.dict_label_example_translation,
      },
      showPhonetics: true,
      showExamples: true,
      translatorTranslate: async text => text,
    })

    expect(enOut).toContain('🔊 Pronunciation: `/ˈæp.əl/`')
    expect(enOut).toContain('🎯 Core Translation: **apple**')
    expect(enOut).toContain('**[Definition]**')
    expect(enOut).toContain('*Example: She ate an apple.*')
    expect(enOut).toContain('*(Translation: She ate an apple.)*')
    expect(enOut).not.toMatch(/[\u4E00-\u9FFF]/)

    const zhOut = await resolveDictionaryEntry('apple', {
      locale: 'zh-CN',
      labels: {
        pronunciation: zhCN.dict_label_pronunciation,
        coreTranslation: zhCN.dict_label_core_translation,
        coreDefinition: zhCN.dict_label_core_definition,
        defaultPartOfSpeech: zhCN.dict_label_default_pos,
        example: zhCN.dict_label_example,
        exampleTranslation: zhCN.dict_label_example_translation,
      },
      showPhonetics: true,
      showExamples: true,
      translatorTranslate: async text => text,
    })

    expect(zhOut).toContain('🔊 读音：`/ˈæp.əl/`')
    expect(zhOut).toContain('🎯 核心直译：**apple**')
    expect(zhOut).toContain('**[释义]**')
    expect(zhOut).toContain('*例句：She ate an apple.*')
    expect(zhOut).toContain('*(译：She ate an apple.)*')

    // Verify filterDictOutput strips both English and Chinese phonetics & examples
    const filteredEn = filterDictOutput(enOut, false, false)
    expect(filteredEn).not.toContain('Pronunciation:')
    expect(filteredEn).not.toContain('Example:')
    expect(filteredEn).not.toContain('(Translation:')
    expect(filteredEn).toContain('Core Translation:')

    const filteredZh = filterDictOutput(zhOut, false, false)
    expect(filteredZh).not.toContain('读音：')
    expect(filteredZh).not.toContain('例句：')
    expect(filteredZh).not.toContain('(译：')
    expect(filteredZh).toContain('核心直译：')
  })

  it('renders offline fallback dictionary labels in the active locale', async () => {
    ;(globalThis as any).ai = undefined
    ;(globalThis as any).LanguageModel = undefined
    globalThis.fetch = (async () => {
      throw new Error('offline')
    }) as unknown as typeof fetch

    const enOffline = await resolveDictionaryEntry('hello', {
      locale: 'en-US',
      showPhonetics: true,
      showExamples: false,
      translatorTranslate: async () => 'hi',
    })
    expect(enOffline).toContain('🔊 Pronunciation: `/hello/`')
    expect(enOffline).toContain('🎯 Core Meaning: **hi**')
    expect(enOffline).not.toMatch(/[\u4E00-\u9FFF]/)

    const zhOffline = await resolveDictionaryEntry('hello', {
      locale: 'zh-CN',
      showPhonetics: true,
      showExamples: false,
      translatorTranslate: async () => '你好',
    })
    expect(zhOffline).toContain('🔊 读音：`/hello/`')
    expect(zhOffline).toContain('🎯 核心释义：**你好**')
  })
})
