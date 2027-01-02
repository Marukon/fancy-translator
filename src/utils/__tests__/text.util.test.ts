import { describe, expect, it } from 'bun:test'
import { cleanPdfText, insertTextAtSelection } from '../text.util'

describe('insertTextAtSelection', () => {
  it('inserts cleaned PDF text at the cursor without overwriting surrounding text', () => {
    const existing = 'First paragraph.\n\nSecond paragraph.'
    const pasted = cleanPdfText('approxi-\nmately one\nline')
    const caretPos = 'First paragraph.\n\n'.length

    const result = insertTextAtSelection(existing, `${pasted} `, caretPos, caretPos)

    expect(result.value).toBe('First paragraph.\n\napproximately one line Second paragraph.')
    expect(result.caret).toBe(caretPos + `${pasted} `.length)
  })

  it('replaces selected text range and places caret right after inserted text', () => {
    const result = insertTextAtSelection('Hello old world', 'new', 6, 9)

    expect(result.value).toBe('Hello new world')
    expect(result.caret).toBe(9)
  })

  it('appends gracefully when selection offsets are unavailable', () => {
    const result = insertTextAtSelection('Intro: ', 'appended text', null, null)

    expect(result.value).toBe('Intro: appended text')
    expect(result.caret).toBe('Intro: appended text'.length)
  })
})
