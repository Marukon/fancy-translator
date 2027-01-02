import { readonly, ref } from 'vue'

export type AnnouncePoliteness = 'polite' | 'assertive'

const DOWNLOAD_MILESTONES = [25, 50, 75, 100] as const

const politeMessage = ref('')
const assertiveMessage = ref('')

let politeTimer: ReturnType<typeof setTimeout> | undefined
let assertiveTimer: ReturnType<typeof setTimeout> | undefined

/**
 * Maps a normalized download progress value (0..1) to coarse screen-reader
 * milestones (25, 50, 75, 100) so rapid progress ticks do not flood speech queues.
 */
export function getDownloadMilestone(progress: number): number {
  const percent = Math.max(0, Math.min(100, (progress || 0) * 100))
  let reached = 0
  for (const milestone of DOWNLOAD_MILESTONES) {
    if (percent >= milestone) {
      reached = milestone
    }
  }
  return reached
}

export function useAnnouncer() {
  function announce(message: string, politeness: AnnouncePoliteness = 'polite') {
    const trimmed = message.trim()
    if (!trimmed) {
      return
    }

    if (politeness === 'assertive') {
      if (assertiveTimer !== undefined) {
        clearTimeout(assertiveTimer)
      }
      assertiveMessage.value = ''
      assertiveTimer = setTimeout(() => {
        assertiveMessage.value = trimmed
        assertiveTimer = undefined
      }, 20)
    }
    else {
      if (politeTimer !== undefined) {
        clearTimeout(politeTimer)
      }
      politeMessage.value = ''
      politeTimer = setTimeout(() => {
        politeMessage.value = trimmed
        politeTimer = undefined
      }, 20)
    }
  }

  function announcePolite(message: string) {
    announce(message, 'polite')
  }

  function announceAssertive(message: string) {
    announce(message, 'assertive')
  }

  function clear() {
    if (politeTimer !== undefined) {
      clearTimeout(politeTimer)
      politeTimer = undefined
    }
    if (assertiveTimer !== undefined) {
      clearTimeout(assertiveTimer)
      assertiveTimer = undefined
    }
    politeMessage.value = ''
    assertiveMessage.value = ''
  }

  return {
    politeMessage: readonly(politeMessage),
    assertiveMessage: readonly(assertiveMessage),
    announce,
    announcePolite,
    announceAssertive,
    clear,
  }
}
