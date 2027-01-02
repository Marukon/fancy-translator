import { describe, expect, it } from 'bun:test'
import { resolveDictionaryEntry } from '../dict.util'

describe('Dictionary Engine — Standard LanguageModel API', () => {
  it('uses globalThis.LanguageModel when available', async () => {
    const prevLanguageModel = globalThis.LanguageModel
    const chunks: string[] = []
    let destroyed = false

    globalThis.LanguageModel = {
      create: async () => ({
        prompt: async () => 'n. 苹果',
        async* promptStreaming() {
          yield 'n. '
          yield '苹果'
        },
        destroy: () => {
          destroyed = true
        },
      }),
    }

    try {
      const res = await resolveDictionaryEntry('apple', {
        targetLangName: '中文',
        showPhonetics: false,
        showExamples: false,
        onChunk: chunk => chunks.push(chunk),
      })
      expect(res).toBe('n. 苹果')
      expect(chunks.length).toBeGreaterThan(0)
      expect(destroyed).toBe(true)
    }
    finally {
      if (prevLanguageModel === undefined) {
        delete globalThis.LanguageModel
      }
      else {
        globalThis.LanguageModel = prevLanguageModel
      }
    }
  })

  it('falls back to translatorTranslate when globalThis.LanguageModel is unavailable', async () => {
    const prevLanguageModel = globalThis.LanguageModel
    delete globalThis.LanguageModel

    try {
      const res = await resolveDictionaryEntry('苹果', {
        targetLangName: '英语',
        translatorTranslate: async () => 'apple',
      })
      expect(res).toContain('apple')
    }
    finally {
      if (prevLanguageModel !== undefined) {
        globalThis.LanguageModel = prevLanguageModel
      }
    }
  })
})
