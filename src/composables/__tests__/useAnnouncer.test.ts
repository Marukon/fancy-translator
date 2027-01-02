import { afterEach, describe, expect, it } from 'bun:test'
import { getDownloadMilestone, useAnnouncer } from '../useAnnouncer'

describe('useAnnouncer', () => {
  afterEach(() => {
    useAnnouncer().clear()
  })

  it('announces polite and assertive messages in separate live regions', async () => {
    const { politeMessage, assertiveMessage, announcePolite, announceAssertive } = useAnnouncer()

    announcePolite('Copied')
    announceAssertive('Browser not supported')

    await new Promise(resolve => setTimeout(resolve, 40))

    expect(politeMessage.value).toBe('Copied')
    expect(assertiveMessage.value).toBe('Browser not supported')
  })

  it('re-triggers identical consecutive announcements by clearing first', async () => {
    const { politeMessage, announcePolite } = useAnnouncer()

    announcePolite('Copied')
    await new Promise(resolve => setTimeout(resolve, 40))
    expect(politeMessage.value).toBe('Copied')

    announcePolite('Copied')
    expect(politeMessage.value).toBe('')
    await new Promise(resolve => setTimeout(resolve, 40))
    expect(politeMessage.value).toBe('Copied')
  })

  it('ignores blank messages', async () => {
    const { politeMessage, announcePolite } = useAnnouncer()

    announcePolite('   ')
    await new Promise(resolve => setTimeout(resolve, 40))
    expect(politeMessage.value).toBe('')
  })
})

describe('getDownloadMilestone', () => {
  it('throttles download progress to coarse 25/50/75/100 milestones', () => {
    expect(getDownloadMilestone(0)).toBe(0)
    expect(getDownloadMilestone(0.24)).toBe(0)
    expect(getDownloadMilestone(0.25)).toBe(25)
    expect(getDownloadMilestone(0.49)).toBe(25)
    expect(getDownloadMilestone(0.5)).toBe(50)
    expect(getDownloadMilestone(0.74)).toBe(50)
    expect(getDownloadMilestone(0.75)).toBe(75)
    expect(getDownloadMilestone(0.99)).toBe(75)
    expect(getDownloadMilestone(1)).toBe(100)
  })
})
