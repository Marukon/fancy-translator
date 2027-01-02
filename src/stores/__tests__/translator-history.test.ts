import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick, ref } from 'vue'

mock.module('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
    locale: ref('en-US'),
  }),
}))

const { useTranslatorStore } = await import('../translator')

function createMemoryStorage() {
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

describe('translator store restoreFromHistory', () => {
  let translateCalls = 0
  let originalTranslator: any
  let originalDetector: any
  let originalLocalStorage: any

  beforeEach(() => {
    translateCalls = 0
    originalTranslator = (globalThis as any).Translator
    originalDetector = (globalThis as any).LanguageDetector
    originalLocalStorage = (globalThis as any).localStorage

    ;(globalThis as any).localStorage = createMemoryStorage()

    ;(globalThis as any).LanguageDetector = {
      availability: async () => 'available',
      create: async () => ({
        detect: async () => [{ detectedLanguage: 'en', confidence: 0.99 }],
      }),
    }

    ;(globalThis as any).Translator = {
      availability: async () => 'available',
      create: async ({ sourceLanguage, targetLanguage }: { sourceLanguage: string, targetLanguage: string }) => ({
        translate: async (text: string) => {
          translateCalls += 1
          return `[${sourceLanguage}->${targetLanguage}] ${text}`
        },
        destroy: () => {},
      }),
    }
  })

  afterEach(() => {
    ;(globalThis as any).Translator = originalTranslator
    ;(globalThis as any).LanguageDetector = originalDetector
    ;(globalThis as any).localStorage = originalLocalStorage
  })

  function mountStore() {
    const pinia = createPinia()
    setActivePinia(pinia)
    return useTranslatorStore()
  }

  it('switches from grammar to translate, restores saved languages, and translates in one pass', async () => {
    const store = mountStore()
    store.translationMode = 'translate'
    store.activeTab = 'grammar'
    await nextTick()

    store.restoreFromHistory({
      sourceText: 'Hello world',
      sourceLang: 'en',
      targetLang: 'zh-Hans',
    })

    await nextTick()
    await new Promise(resolve => setTimeout(resolve, 20))

    expect(store.activeTab).toBe('translate')
    expect(store.sourceLanguage).toBe('en')
    expect(store.targetLanguage).toBe('zh-Hans')
    expect(store.sourceText).toBe('Hello world')
    expect(store.translateResult.result).toBe('[en->zh-Hans] Hello world')
    expect(translateCalls).toBe(1)
  })

  it('keeps supportMoreLanguages=false rules intact when restoring non-zh/en history pairs', async () => {
    const store = mountStore()
    store.supportMoreLanguages = false
    store.translationMode = 'translate'
    await nextTick()

    store.restoreFromHistory({
      sourceText: 'Bonjour',
      sourceLang: 'fr',
      targetLang: 'ja',
    })

    await nextTick()
    await new Promise(resolve => setTimeout(resolve, 20))

    expect(store.supportMoreLanguages).toBe(false)
    expect(store.sourceLanguage).toBe('auto')
    expect(store.targetLanguage).toBe('auto')
    expect(store.sourceText).toBe('Bonjour')
  })

  it('restores extended language pairs when supportMoreLanguages is enabled', async () => {
    const store = mountStore()
    store.supportMoreLanguages = true
    store.translationMode = 'translate'
    await nextTick()
    translateCalls = 0

    store.restoreFromHistory({
      sourceText: 'Bonjour tout le monde',
      sourceLang: 'fr',
      targetLang: 'ja',
    })

    await nextTick()
    await new Promise(resolve => setTimeout(resolve, 20))

    expect(store.sourceLanguage).toBe('fr')
    expect(store.targetLanguage).toBe('ja')
    expect(store.translateResult.result).toBe('[fr->ja] Bonjour tout le monde')
    expect(translateCalls).toBe(1)
  })
})
