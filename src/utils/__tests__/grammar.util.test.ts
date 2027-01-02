import { describe, expect, it } from 'bun:test'
import { buildGrammarIgnoreKey } from '../grammar-ignore.util'
import {
  analyzeGrammar,
  applySingleGrammarIssue,
  computeWordDiff,
  findProtectedRanges,
} from '../grammar.util'

describe('Grammar Engine — Anti-False-Positive Regression Suite', () => {
  const cleanEnglishCases = [
    'Thank you for your great work and your kind help.',
    'Please hold it with your right hand.',
    'It is your right to speak freely.',
    'Thank you for your early reply and your amazing idea.',
    'What are your working hours?',
    'That film was ahead of its time.',
    'We must understand its true meaning and its very nature.',
    'Is there work to do today?',
    'Please paste a URL and plug in a USB drive.',
    'It is a US company with a UK branch and a UI redesign.',
    'That is an unimportant detail about an unidentified object.',
    'It had an unintended consequence.',
    'Doesn\'t he know the answer?',
    'Didn\'t she go to the library?',
    'Does anybody know what happened?',
    'Will everyone have enough time?',
    'If he were here, he would agree.',
    'I wish it were easier.',
    'I suggest that he go early.',
    'Both the music and the food are great.',
    'She is one of the students who are leading the project.',
    'I finish work at 6 pm.',
    'He has been without work for two months.',
    'You can pay by check or by card.',
    'They solved the problem by use of a simple tool.',
    'All you have to do is wait.',
    'Visit https://example.com/search?q=hello&lang=en for details.',
    'Contact support@example.com or run `const foo,bar = 1` in your terminal.',
  ]

  for (const sentence of cleanEnglishCases) {
    it(`does not produce false positives for: "${sentence}"`, async () => {
      const res = await analyzeGrammar(sentence, {
        checkGrammar: true,
        checkIdiomatic: false,
        enableHarper: false,
        uiLocale: 'zh-CN',
      })
      expect(res.correctedText).toBe(sentence)
      expect(res.issues).toHaveLength(0)
      expect(res.noIssues).toBe(true)
    })
  }

  const cleanChineseCases = [
    '这是达到目的的方法。',
    '这件事最终不了了之。',
    '江湖上的事总是是是非非。',
    '他给出了准确的回答。',
    '当地经济获得了迅速的发展。',
    '保持清晰的表达非常重要。',
  ]

  for (const sentence of cleanChineseCases) {
    it(`does not produce Chinese false positives for: "${sentence}"`, async () => {
      const res = await analyzeGrammar(sentence, {
        checkGrammar: true,
        checkIdiomatic: true,
        enableHarper: false,
        uiLocale: 'zh-CN',
      })
      expect(res.correctedText).toBe(sentence)
      expect(res.issues).toHaveLength(0)
    })
  }
})

describe('Grammar Engine — Core English Detection & Cascading Consolidation', () => {
  it('merges cascading edits cleanly without contradictory duplicate issues', async () => {
    const res = await analyzeGrammar('he dont go to home.', {
      checkGrammar: true,
      checkIdiomatic: false,
      enableHarper: false,
      uiLocale: 'zh-CN',
    })
    expect(res.correctedText).toBe('He doesn\'t go home.')
    // "he dont" 合并为单条（含首字母大写与三单缩写修正），"go to home" 为另一条，不出现矛盾的 "dont -> don't"
    expect(res.issues.some(i => i.original === 'dont' && i.suggestion === 'don\'t')).toBe(false)
    expect(res.issues.length).toBe(2)
  })

  it('catches lowercase "i" combined with wrong verb ("i is a student.")', async () => {
    const res = await analyzeGrammar('i is a student.', {
      checkGrammar: true,
      checkIdiomatic: false,
      enableHarper: false,
      uiLocale: 'zh-CN',
    })
    expect(res.correctedText).toBe('I am a student.')
  })

  it('catches expanded subject-verb agreement & adverb-split SVA', async () => {
    const r1 = await analyzeGrammar('I likes apples and they goes home.', {
      checkGrammar: true,
      checkIdiomatic: false,
      enableHarper: false,
    })
    expect(r1.correctedText).toBe('I like apples and they go home.')

    const r2 = await analyzeGrammar('He always go to school early.', {
      checkGrammar: true,
      checkIdiomatic: false,
      enableHarper: false,
    })
    expect(r2.correctedText).toBe('He always goes to school early.')
  })

  it('catches regular verb and interrogative inflection errors after auxiliaries and modals', async () => {
    const r1 = await analyzeGrammar('He didn\'t liked it and she doesn\'t likes coffee.', {
      checkGrammar: true,
      checkIdiomatic: false,
      enableHarper: false,
    })
    expect(r1.correctedText).toBe('He didn\'t like it and she doesn\'t like coffee.')

    const r2 = await analyzeGrammar('Did you went to the park? He can speaks French.', {
      checkGrammar: true,
      checkIdiomatic: false,
      enableHarper: false,
    })
    expect(r2.correctedText).toBe('Did you go to the park? He can speak French.')

    const r3 = await analyzeGrammar('I have finish my task.', {
      checkGrammar: true,
      checkIdiomatic: false,
      enableHarper: false,
    })
    expect(r3.correctedText).toBe('I have finished my task.')
  })

  it('catches high-frequency Chinglish grammar errors', async () => {
    const cases: Array<[string, string]> = [
      ['I am agree with you.', 'I agree with you.'],
      ['It is belong to me.', 'It belongs to me.'],
      ['The accident was happened yesterday.', 'The accident happened yesterday.'],
      ['There have many people here.', 'There are many people here.'],
      ['There has a problem.', 'There is a problem.'],
      ['I suggest you to try again.', 'I suggest that you try again.'],
      ['Despite of the rain, we walked.', 'Despite the rain, we walked.'],
      ['I am interesting in music.', 'I am interested in music.'],
      ['It is base on facts.', 'It is based on facts.'],
      ['This is different with that.', 'This is different from that.'],
      ['Please pay attention on details.', 'Please pay attention to details.'],
      ['We meet in Monday.', 'We meet on Monday.'],
      ['The class starts in 8 o\'clock.', 'The class starts at 8 o\'clock.'],
    ]

    for (const [input, expected] of cases) {
      const res = await analyzeGrammar(input, {
        checkGrammar: true,
        checkIdiomatic: false,
        enableHarper: false,
      })
      expect(res.correctedText).toBe(expected)
    }
  })

  it('handles phonetic articles for acronyms and uni- words properly', async () => {
    const r1 = await analyzeGrammar('She earned a MBA and edited a HTML file.', {
      checkGrammar: true,
      checkIdiomatic: false,
      enableHarper: false,
    })
    expect(r1.correctedText).toBe('She earned an MBA and edited an HTML file.')

    const r2 = await analyzeGrammar('Plug in an USB cable and open an URL.', {
      checkGrammar: true,
      checkIdiomatic: false,
      enableHarper: false,
    })
    expect(r2.correctedText).toBe('Plug in a USB cable and open a URL.')
  })

  it('fixes mid-paragraph capitalization and mixed full-width punctuation in English', async () => {
    const r1 = await analyzeGrammar('I went home. he was already asleep.', {
      checkGrammar: true,
      checkIdiomatic: false,
      enableHarper: false,
    })
    expect(r1.correctedText).toBe('I went home. He was already asleep.')

    const r2 = await analyzeGrammar('Hello，world。', {
      checkGrammar: true,
      checkIdiomatic: false,
      enableHarper: false,
    })
    expect(r2.correctedText).toBe('Hello, world.')
  })

  it('maps pronouns correctly in person-is-convenient idiomatic rule', async () => {
    const res = await analyzeGrammar('Let me know if you are convenient tomorrow.', {
      checkGrammar: false,
      checkIdiomatic: true,
      enableHarper: false,
    })
    expect(res.correctedText).toBe('Let me know if it is convenient for you tomorrow.')
  })

  it('detects protected ranges for URLs, emails, and inline code', () => {
    const text = 'Check https://a.com?q=1 and `foo,bar` or test@example.com.'
    const ranges = findProtectedRanges(text)
    expect(ranges.length).toBe(3)
  })
})

describe('Grammar Engine — Chinese Detection', () => {
  it('catches expanded Chinese grammar errors and typos', async () => {
    const cases: Array<[string, string]> = [
      ['只有努力，就能成功。', '只有努力，才能成功。'],
      ['只要坚持，才会进步。', '只要坚持，就会进步。'],
      ['我们要避免不再犯同样的错误。', '我们要避免再犯同样的错误。'],
      ['通过这次活动，使我明白了道理。', '通过这次活动，我明白了道理。'],
      ['他正再认真的学习英语。', '他正在认真地学习英语。'],
      ['祝贺你金榜提名。', '祝贺你金榜题名。'],
    ]

    for (const [input, expected] of cases) {
      const res = await analyzeGrammar(input, {
        checkGrammar: true,
        checkIdiomatic: false,
        enableHarper: false,
      })
      expect(res.correctedText).toBe(expected)
    }
  })
})

describe('Grammar Engine — Local Offline Harper WASM Integration', () => {
  it('catches open-vocabulary spelling errors via local Harper WASM and merges cleanly with local rules', async () => {
    const res = await analyzeGrammar('I am agree that this is an unusal word.', {
      checkGrammar: true,
      checkIdiomatic: false,
      enableHarper: true,
      uiLocale: 'zh-CN',
    })
    expect(res.engine).toBe('local-rules+harper')
    expect(res.correctedText).toBe('I agree that this is an unusual word.')
    expect(res.issues.some(i => i.source === 'rule')).toBe(true)
    expect(res.issues.some(i => i.source === 'harper')).toBe(true)
  })
})

describe('Grammar Engine — Diff Binding, Single Accept & Persistent Ignore', () => {
  it('binds repeated errors to distinct issueIds by exact position', async () => {
    const res = await analyzeGrammar('I ate a apple and a apple.', {
      checkGrammar: true,
      checkIdiomatic: false,
      enableHarper: false,
    })
    expect(res.issues.length).toBe(2)
    const delSegments = res.diffSegments.filter(s => s.type === 'delete')
    expect(delSegments.length).toBe(2)
    expect(delSegments[0].issueId).toBe(res.issues[0].id)
    expect(delSegments[1].issueId).toBe(res.issues[1].id)
    expect(delSegments[0].issueId).not.toBe(delSegments[1].issueId)
  })

  it('applies only a single selected issue without touching other issues', async () => {
    const text = 'I ate a apple and he go home.'
    const res = await analyzeGrammar(text, {
      checkGrammar: true,
      checkIdiomatic: false,
      enableHarper: false,
    })
    expect(res.issues.length).toBe(2)
    const afterFirst = applySingleGrammarIssue(text, res.issues[0])
    expect(afterFirst).toBe('I ate an apple and he go home.')
  })

  it('skips locally ignored issues cleanly when ignoredKeys is provided', async () => {
    const text = 'I ate a apple and he go home.'
    const first = await analyzeGrammar(text, {
      checkGrammar: true,
      checkIdiomatic: false,
      enableHarper: false,
    })
    const ignoreKey = buildGrammarIgnoreKey(first.issues[0])
    const second = await analyzeGrammar(text, {
      checkGrammar: true,
      checkIdiomatic: false,
      enableHarper: false,
      ignoredKeys: new Set([ignoreKey]),
    })
    expect(second.correctedText).toBe('I ate a apple and he goes home.')
    expect(second.issues.length).toBe(1)
  })

  it('computeWordDiff handles sequential non-offset issues without binding duplicates to first issue', () => {
    const segs = computeWordDiff(
      'foo bar foo',
      'baz bar baz',
      [
        { id: 'i1', category: 'idiomatic', original: 'foo', suggestion: 'baz', reason: 'r1' },
        { id: 'i2', category: 'idiomatic', original: 'foo', suggestion: 'baz', reason: 'r2' },
      ],
    )
    const dels = segs.filter(s => s.type === 'delete')
    expect(dels[0].issueId).toBe('i1')
    expect(dels[1].issueId).toBe('i2')
  })
})

describe('Grammar Engine — Proofreader Stacking & Back-Translate Semantic Guards', () => {
  it('stacks idiomatic rules on top of Browser Proofreader API when both switches are enabled', async () => {
    const prevProofreader = (globalThis as any).Proofreader
    ;(globalThis as any).Proofreader = {
      availability: async () => 'available',
      create: async () => ({
        proofread: async () => ({
          correctedInput: 'I very like taking a photo.',
          corrections: [
            {
              startIndex: 12,
              endIndex: 18,
              correction: 'taking',
              type: 'grammar',
            },
          ],
        }),
        destroy: () => {},
      }),
    }

    try {
      const res = await analyzeGrammar('I very like taking a photo.', {
        checkGrammar: true,
        checkIdiomatic: true,
        enableHarper: false,
        uiLocale: 'zh-CN',
      })
      expect(res.engine).toBe('proofreader+idiomatic')
      expect(res.correctedText).toBe('I really like taking a photo.')
      expect(res.issues.some(i => i.source === 'proofreader')).toBe(true)
      expect(res.issues.some(i => i.category === 'idiomatic')).toBe(true)
    }
    finally {
      if (prevProofreader === undefined) {
        delete (globalThis as any).Proofreader
      }
      else {
        ;(globalThis as any).Proofreader = prevProofreader
      }
    }
  })

  it('rejects back-translation that drops numbers or flips negation polarity', async () => {
    const rNum = await analyzeGrammar('The budget is 150 dollars today.', {
      checkGrammar: false,
      checkIdiomatic: true,
      enableHarper: false,
      backTranslate: async () => 'The budget is two hundred dollars today.',
    })
    expect(rNum.correctedText).toBe('The budget is 150 dollars today.')
    expect(rNum.engine).toBe('local-rules')

    const rNeg = await analyzeGrammar('I do not want to leave early.', {
      checkGrammar: false,
      checkIdiomatic: true,
      enableHarper: false,
      backTranslate: async () => 'I want to leave early.',
    })
    expect(rNeg.correctedText).toBe('I do not want to leave early.')
    expect(rNeg.engine).toBe('local-rules')
  })

  it('uses globalThis.LanguageModel when availability() returns available and falls back when unavailable', async () => {
    const prevLanguageModel = globalThis.LanguageModel
    const prevProofreader = globalThis.Proofreader

    globalThis.Proofreader = {
      availability: async () => 'unavailable',
      create: async () => {
        throw new Error('Proofreader.create should not be called when unavailable')
      },
    }

    globalThis.LanguageModel = {
      availability: async () => 'available',
      create: async () => ({
        prompt: async () => JSON.stringify({
          correctedText: 'He goes to school every day.',
          issues: [
            {
              category: 'grammar',
              original: 'go',
              suggestion: 'goes',
              reason: 'Third-person singular verb agreement.',
            },
          ],
        }),
        destroy: () => {},
      }),
    }

    try {
      const res = await analyzeGrammar('He go to school every day.', {
        checkGrammar: true,
        checkIdiomatic: false,
        enableHarper: false,
        uiLocale: 'en-US',
      })
      expect(res.engine).toBe('browser-ai')
      expect(res.correctedText).toBe('He goes to school every day.')
      expect(res.issues.length).toBeGreaterThan(0)
    }
    finally {
      if (prevLanguageModel === undefined) {
        delete globalThis.LanguageModel
      }
      else {
        globalThis.LanguageModel = prevLanguageModel
      }
      if (prevProofreader === undefined) {
        delete globalThis.Proofreader
      }
      else {
        globalThis.Proofreader = prevProofreader
      }
    }
  })
})
