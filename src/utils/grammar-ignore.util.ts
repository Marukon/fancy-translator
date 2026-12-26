import type { GrammarIssue, GrammarIssueCategory } from './grammar.util'

export const GRAMMAR_IGNORED_STORAGE_KEY = 'fancy_grammar_ignored_items'

export interface IgnoredGrammarEntry {
  key: string
  category: GrammarIssueCategory
  original: string
  suggestion: string
  reason: string
  createdAt: number
}

/**
 * 为单条语法/润色建议生成稳定的忽略指纹（按类别 + 原文 + 建议词归一化）
 */
export function buildGrammarIgnoreKey(
  issue: Pick<GrammarIssue, 'category' | 'original' | 'suggestion'>,
): string {
  const normOrig = issue.original.trim().toLowerCase().replace(/\s+/g, ' ')
  const normSugg = issue.suggestion.trim().toLowerCase().replace(/\s+/g, ' ')
  return `${issue.category}::${normOrig}::${normSugg}`
}

export function loadIgnoredGrammarEntries(): IgnoredGrammarEntry[] {
  if (typeof localStorage === 'undefined') {
    return []
  }
  try {
    const raw = localStorage.getItem(GRAMMAR_IGNORED_STORAGE_KEY)
    if (!raw) {
      return []
    }
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      return []
    }
    return parsed.filter((item): item is IgnoredGrammarEntry => {
      return Boolean(
        item
        && typeof item.key === 'string'
        && (item.category === 'grammar' || item.category === 'idiomatic')
        && typeof item.original === 'string'
        && typeof item.suggestion === 'string',
      )
    })
  }
  catch {
    return []
  }
}

export function saveIgnoredGrammarEntries(entries: IgnoredGrammarEntry[]): void {
  if (typeof localStorage === 'undefined') {
    return
  }
  try {
    localStorage.setItem(GRAMMAR_IGNORED_STORAGE_KEY, JSON.stringify(entries))
  }
  catch {
    // 忽略存储空间满或隐私模式异常
  }
}
