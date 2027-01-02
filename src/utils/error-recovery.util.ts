export type RecoveryContext = 'unsupported_browser' | 'language_detector' | 'translator' | 'clipboard'

export type RecoveryErrorCode
  = | 'browser_unsupported'
    | 'language_detector_unavailable'
    | 'language_pair_unsupported'
    | 'network_download_failed'
    | 'storage_quota_exceeded'
    | 'user_gesture_required'
    | 'aborted'
    | 'clipboard_permission_denied'
    | 'clipboard_unavailable'
    | 'model_load_failed'
    | 'unknown'

export type RecoveryFallbackAction = 'open_grammar' | 'select_manual_language' | 'none'

export type RecoverySeverity = 'error' | 'warning' | 'info'

export interface RecoveryDescriptor {
  code: RecoveryErrorCode
  severity: RecoverySeverity
  titleKey: string
  guidanceKey: string
  retryable: boolean
  fallbackAction: RecoveryFallbackAction
  rawMessage?: string
}

interface ExtractedErrorInfo {
  name: string
  message: string
}

function extractErrorInfo(error: unknown): ExtractedErrorInfo {
  if (!error) {
    return { name: '', message: '' }
  }
  if (typeof error === 'string') {
    return { name: '', message: error.trim() }
  }
  if (typeof error === 'object') {
    const maybeErr = error as { name?: unknown, message?: unknown }
    const name = typeof maybeErr.name === 'string' ? maybeErr.name.trim() : ''
    const message = typeof maybeErr.message === 'string' ? maybeErr.message.trim() : ''
    return { name, message }
  }
  return { name: '', message: String(error).trim() }
}

function hasAnyKeyword(text: string, keywords: string[]): boolean {
  const lower = text.toLowerCase()
  return keywords.some(keyword => lower.includes(keyword))
}

export function classifyError(error: unknown, context: RecoveryContext): RecoveryDescriptor {
  const { name, message } = extractErrorInfo(error)
  const rawMessage = message || (name && name !== 'Error' ? name : undefined)

  if (context === 'unsupported_browser') {
    return {
      code: 'browser_unsupported',
      severity: 'warning',
      titleKey: 'recovery.browser_unsupported_title',
      guidanceKey: 'browser_not_support',
      retryable: false,
      fallbackAction: 'open_grammar',
    }
  }

  if (context === 'clipboard') {
    const isPermissionError = name === 'NotAllowedError'
      || name === 'SecurityError'
      || hasAnyKeyword(message, ['permission', 'denied', 'not allowed', 'blocked', 'focus', 'secure context'])

    if (isPermissionError) {
      return {
        code: 'clipboard_permission_denied',
        severity: 'warning',
        titleKey: 'recovery.clipboard_permission_title',
        guidanceKey: 'recovery.clipboard_permission_guidance',
        retryable: false,
        fallbackAction: 'none',
        rawMessage,
      }
    }

    return {
      code: 'clipboard_unavailable',
      severity: 'warning',
      titleKey: 'recovery.clipboard_unavailable_title',
      guidanceKey: 'recovery.clipboard_unavailable_guidance',
      retryable: false,
      fallbackAction: 'none',
      rawMessage,
    }
  }

  const fallbackAction: RecoveryFallbackAction = context === 'language_detector'
    ? 'select_manual_language'
    : 'none'

  if (
    name === 'QuotaExceededError'
    || hasAnyKeyword(message, ['quota', 'disk', 'storage', 'space', 'out of memory'])
  ) {
    return {
      code: 'storage_quota_exceeded',
      severity: 'error',
      titleKey: 'recovery.storage_quota_title',
      guidanceKey: 'recovery.storage_quota_guidance',
      retryable: true,
      fallbackAction,
      rawMessage,
    }
  }

  if (
    name === 'NotAllowedError'
    || hasAnyKeyword(message, ['user gesture', 'user activation', 'gesture required', 'requires a user'])
  ) {
    return {
      code: 'user_gesture_required',
      severity: 'warning',
      titleKey: 'recovery.user_gesture_title',
      guidanceKey: 'recovery.user_gesture_guidance',
      retryable: true,
      fallbackAction,
      rawMessage,
    }
  }

  if (
    name === 'NetworkError'
    || hasAnyKeyword(message, ['network', 'offline', 'fetch', 'download', 'connection', 'timeout', 'timed out', 'net::'])
  ) {
    return {
      code: 'network_download_failed',
      severity: 'error',
      titleKey: 'recovery.network_download_title',
      guidanceKey: 'recovery.network_download_guidance',
      retryable: true,
      fallbackAction,
      rawMessage,
    }
  }

  if (
    name === 'AbortError'
    || hasAnyKeyword(message, ['abort', 'cancel'])
  ) {
    return {
      code: 'aborted',
      severity: 'warning',
      titleKey: 'recovery.aborted_title',
      guidanceKey: 'recovery.aborted_guidance',
      retryable: true,
      fallbackAction,
      rawMessage,
    }
  }

  if (context === 'language_detector') {
    if (
      name === 'NotSupportedError'
      || hasAnyKeyword(message, ['unavailable', 'not supported', 'unsupported'])
    ) {
      return {
        code: 'language_detector_unavailable',
        severity: 'warning',
        titleKey: 'recovery.detector_unavailable_title',
        guidanceKey: 'recovery.detector_unavailable_guidance',
        retryable: true,
        fallbackAction: 'select_manual_language',
        rawMessage,
      }
    }

    return {
      code: 'model_load_failed',
      severity: 'error',
      titleKey: 'language_detection_model_download_failed',
      guidanceKey: 'recovery.detector_load_failed_guidance',
      retryable: true,
      fallbackAction: 'select_manual_language',
      rawMessage,
    }
  }

  if (context === 'translator') {
    if (
      name === 'NotSupportedError'
      || hasAnyKeyword(message, ['not supported', 'unsupported', 'unavailable', '不支持'])
    ) {
      return {
        code: 'language_pair_unsupported',
        severity: 'warning',
        titleKey: 'recovery.lang_pair_unsupported_title',
        guidanceKey: 'recovery.lang_pair_unsupported_guidance',
        retryable: true,
        fallbackAction: 'none',
        rawMessage,
      }
    }

    return {
      code: 'model_load_failed',
      severity: 'error',
      titleKey: 'translator_model_download_failed',
      guidanceKey: 'recovery.translator_load_failed_guidance',
      retryable: true,
      fallbackAction: 'none',
      rawMessage,
    }
  }

  return {
    code: 'unknown',
    severity: 'error',
    titleKey: 'recovery.unknown_title',
    guidanceKey: 'recovery.unknown_guidance',
    retryable: true,
    fallbackAction: 'none',
    rawMessage,
  }
}

export function resolveManualSourceLanguage(
  sourceText: string,
  realSourceLanguage?: string,
  targetLanguage?: string,
): string {
  let candidate = ''
  if (realSourceLanguage && realSourceLanguage !== 'auto' && realSourceLanguage !== 'und') {
    candidate = realSourceLanguage.startsWith('zh') ? 'zh-Hans' : realSourceLanguage
  }
  else {
    candidate = /[\u4E00-\u9FFF]/.test(sourceText || '') ? 'zh-Hans' : 'en'
  }

  if (targetLanguage && targetLanguage !== 'auto' && candidate === targetLanguage) {
    return candidate === 'zh-Hans' ? 'en' : 'zh-Hans'
  }

  return candidate
}
