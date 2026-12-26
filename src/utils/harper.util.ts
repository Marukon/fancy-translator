import type { Linter } from 'harper.js'
import type { GrammarIssueCategory } from './grammar.util'

export interface HarperSpanEdit {
  start: number
  end: number
  original: string
  replacement: string
  category: GrammarIssueCategory
  kind: string
  reasonZh: string
  reasonEn: string
}

export interface ProtectedRange {
  start: number
  end: number
}

const IDIOMATIC_HARPER_KINDS = new Set([
  'Style',
  'Readability',
  'Redundancy',
  'Enhancement',
  'WordChoice',
  'Regionalism',
])

const HARPER_KIND_LABEL_ZH: Record<string, string> = {
  Spelling: '拼写错误',
  Typo: '拼写/打字错误',
  Grammar: '语法错误',
  Agreement: '一致性错误',
  Capitalization: '大小写规范',
  Punctuation: '标点符号错误',
  Repetition: '重复用词',
  BoundaryError: '词边界错误',
  Usage: '用法规范',
  Eggcorn: '易混词误用',
  Malapropism: '词义误用',
  Nonstandard: '非规范表达',
  WordOrder: '语序问题',
  Formatting: '格式规范',
  Miscellaneous: '语法校对',
  Style: '表达风格优化',
  Readability: '可读性优化',
  Redundancy: '冗余精简',
  Enhancement: '地道润色',
  WordChoice: '选词优化',
  Regionalism: '地区用语差异',
}

let harperLinterPromise: Promise<Linter | null> | null = null

/**
 * 懒加载本地离线 Harper WASM 引擎（100% 本地静态资源打包，零第三方 CDN 请求）
 * 浏览器端优先使用 WorkerLinter 避免阻塞主线程，失败或测试环境自动回退 LocalLinter。
 */
export async function getHarperLinter(): Promise<Linter | null> {
  if (harperLinterPromise) {
    return harperLinterPromise
  }

  harperLinterPromise = (async () => {
    try {
      const [{ Dialect, LocalLinter, WorkerLinter }, { slimBinary }] = await Promise.all([
        import('harper.js'),
        import('harper.js/slimBinary'),
      ])

      const canUseWorker = typeof window !== 'undefined' && typeof Worker !== 'undefined'

      if (canUseWorker) {
        try {
          const workerLinter = new WorkerLinter({
            binary: slimBinary,
            dialect: Dialect.American,
          })
          await workerLinter.setup()
          return workerLinter
        }
        catch {
          // 若当前环境 CSP 禁止 Blob Worker，回退至同线程 LocalLinter
        }
      }

      const localLinter = new LocalLinter({
        binary: slimBinary,
        dialect: Dialect.American,
      })
      await localLinter.setup()
      return localLinter
    }
    catch {
      return null
    }
  })()

  const resolved = await harperLinterPromise
  if (!resolved) {
    // 加载失败时重置缓存，允许后续重试
    harperLinterPromise = null
  }
  return resolved
}

function overlapsProtectedRange(start: number, end: number, ranges: ProtectedRange[]): boolean {
  for (const r of ranges) {
    if (start < r.end && end > r.start) {
      return true
    }
  }
  return false
}

function looksLikeTechnicalToken(word: string): boolean {
  const trimmed = word.trim()
  if (!trimmed) {
    return false
  }
  // 2~6 位纯大写缩写（如 API / SDK / WASM / JSON / PDF）
  if (/^[A-Z]{2,6}\d*$/.test(trimmed)) {
    return true
  }
  // camelCase 或 PascalCase 技术标识符（如 useState / TypeScript / VueUse）
  if (/[a-z][A-Z]/.test(trimmed)) {
    return true
  }
  // 含数字与字母混合的编号/型号（如 ES2024 / HTTP2 / GPT4）
  if (/[a-z]/i.test(trimmed) && /\d/.test(trimmed)) {
    return true
  }
  return false
}

function formatHarperReasonZh(
  kind: string,
  original: string,
  replacement: string,
  englishMessage: string,
): string {
  const label = HARPER_KIND_LABEL_ZH[kind] || '离线语法校对'
  const lowerMsg = englishMessage.toLowerCase()

  if (kind === 'Spelling' || kind === 'Typo' || lowerMsg.includes('did you mean to spell')) {
    return replacement
      ? `${label}：「${original}」疑似拼写有误，建议改为「${replacement}」。`
      : `${label}：「${original}」疑似拼写有误。`
  }
  if (lowerMsg.includes('indefinite article')) {
    return `${label}：不定冠词使用有误，建议将「${original}」改为「${replacement}」。`
  }
  if (lowerMsg.includes('must agree') || kind === 'Agreement') {
    return `${label}：主谓或单复数一致性有误，建议将「${original}」改为「${replacement}」。`
  }
  if (lowerMsg.includes('capital letter') || kind === 'Capitalization') {
    return `${label}：大小写不符合英文规范，建议将「${original}」改为「${replacement}」。`
  }
  if (kind === 'Repetition' || lowerMsg.includes('repeat')) {
    return replacement
      ? `${label}：存在重复用词「${original}」，建议精简为「${replacement}」。`
      : `${label}：存在重复用词「${original}」，建议删除多余重复项。`
  }
  if (kind === 'Punctuation') {
    return replacement
      ? `${label}：建议将「${original}」调整为「${replacement}」（${englishMessage}）。`
      : `${label}：建议移除多余标点「${original}」。`
  }
  if (kind === 'Redundancy') {
    return replacement
      ? `${label}：「${original}」存在语义冗余，建议精简为「${replacement}」。`
      : `${label}：「${original}」存在冗余成分，建议删去。`
  }

  return `${label}：${englishMessage}`
}

/**
 * 使用本地 Harper WASM 对英文文本进行离线词性级语法与拼写检查
 */
export async function runHarperCheck(
  text: string,
  options: {
    checkGrammar: boolean
    checkIdiomatic: boolean
    protectedRanges: ProtectedRange[]
    signal?: AbortSignal
  },
): Promise<HarperSpanEdit[]> {
  if (!text.trim() || options.signal?.aborted) {
    return []
  }

  const linter = await getHarperLinter()
  if (!linter || options.signal?.aborted) {
    return []
  }

  const lints = await linter.lint(text, {
    language: 'plaintext',
    dedup: true,
    isolateEnglish: /[\u4E00-\u9FFF]/.test(text),
  })

  if (options.signal?.aborted) {
    for (const lint of lints) {
      lint.free()
    }
    return []
  }

  const wordCount = (text.match(/[a-z0-9'’-]+/gi) || []).length
  const hasTerminalPunct = /[.!?]/.test(text)
  const edits: HarperSpanEdit[] = []

  for (const lint of lints) {
    const span = lint.span()
    const suggestions = lint.suggestions()
    try {
      const kind = lint.lint_kind()
      const message = lint.message()
      const category: GrammarIssueCategory = IDIOMATIC_HARPER_KINDS.has(kind) ? 'idiomatic' : 'grammar'

      if (category === 'grammar' && !options.checkGrammar) {
        continue
      }
      if (category === 'idiomatic' && !options.checkIdiomatic) {
        continue
      }

      const start = span.start
      const end = span.end
      if (start < 0 || end > text.length || start >= end) {
        continue
      }

      if (overlapsProtectedRange(start, end, options.protectedRanges)) {
        continue
      }

      if (suggestions.length === 0) {
        continue
      }

      const original = text.slice(start, end)
      if (!original) {
        continue
      }

      // 跳过技术缩写 / 驼峰变量名的拼写误报
      if ((kind === 'Spelling' || kind === 'Typo') && looksLikeTechnicalToken(original)) {
        continue
      }

      // 极短英文短语（<3 词且无句末标点）不强制要求句首大写
      if (kind === 'Capitalization' && start === 0 && wordCount < 3 && !hasTerminalPunct) {
        continue
      }

      const firstSugg = suggestions[0]
      const suggKind = firstSugg.kind()
      const rawReplacement = firstSugg.get_replacement_text()

      let editStart = start
      const editEnd = end
      let replacement = rawReplacement

      if (suggKind === 1) {
        // SuggestionKind.Remove：如果前后均有空格，连同前一个空格一起删除避免留下双空格
        replacement = ''
        if (editStart > 0 && text[editStart - 1] === ' ' && editEnd < text.length && text[editEnd] === ' ') {
          editStart -= 1
        }
      }
      else if (suggKind === 2) {
        // SuggestionKind.InsertAfter
        replacement = `${original}${rawReplacement}`
      }

      const finalOriginal = text.slice(editStart, editEnd)
      if (replacement === finalOriginal) {
        continue
      }

      edits.push({
        start: editStart,
        end: editEnd,
        original: finalOriginal,
        replacement,
        category,
        kind,
        reasonZh: formatHarperReasonZh(kind, finalOriginal.trim(), replacement.trim(), message),
        reasonEn: message,
      })
    }
    finally {
      for (const s of suggestions) {
        s.free()
      }
      span.free()
      lint.free()
    }
  }

  return edits
}
