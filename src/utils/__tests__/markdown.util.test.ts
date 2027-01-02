import { describe, expect, it } from 'bun:test'
import { stripMarkdownToPlainText } from '../markdown.util'

describe('stripMarkdownToPlainText', () => {
  it('strips Markdown syntax and decorative emojis from dictionary output', () => {
    const markdown = [
      '📖 **hello**',
      '🔊 读音：`/həˈloʊ/`',
      '🎯 核心直译：**你好**',
      '',
      '**[noun]**',
      '• 一种问候语',
      '  *例句: Hello, how are you?*',
      '  *(译: 你好，你好吗？)*',
    ].join('\n')

    const plain = stripMarkdownToPlainText(markdown)

    expect(plain).toBe([
      'hello',
      '读音：/həˈloʊ/',
      '核心直译：你好',
      '',
      '[noun]',
      '一种问候语',
      '例句: Hello, how are you?',
      '(译: 你好，你好吗？)',
    ].join('\n'))
    expect(plain).not.toContain('**')
    expect(plain).not.toContain('`')
    expect(plain).not.toContain('•')
    expect(plain).not.toContain('📖')
    expect(plain).not.toContain('🔊')
    expect(plain).not.toContain('🎯')
  })

  it('strips headings, blockquotes, horizontal rules, links, and formatting markers', () => {
    const markdown = [
      '## Dictionary Entry',
      '---',
      '> A **quoted** _note_ with ~~old~~ [reference](https://example.com)',
      '- First item with `inline_code`',
      '* Second item with __bold__',
    ].join('\n')

    const plain = stripMarkdownToPlainText(markdown)

    expect(plain).toBe([
      'Dictionary Entry',
      '',
      'A quoted note with old reference',
      'First item with inline_code',
      'Second item with bold',
    ].join('\n'))
    expect(plain).not.toContain('#')
    expect(plain).not.toContain('`')
    expect(plain).not.toContain('**')
  })

  it('returns empty string for empty input', () => {
    expect(stripMarkdownToPlainText('')).toBe('')
  })
})
