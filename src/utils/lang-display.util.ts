/**
 * Resolve a BCP-47 language code to a human-readable localized language name
 * using Intl.DisplayNames for the given UI locale.
 */
export function getLocalizedLanguageName(
  langCode: string,
  uiLocale: string,
  unknownLabel: string,
): string {
  if (!langCode || langCode === 'und') {
    return unknownLabel
  }

  if ('Intl' in globalThis && 'DisplayNames' in Intl) {
    try {
      const displayNames = new Intl.DisplayNames([uiLocale], { type: 'language' })
      return displayNames.of(langCode) || langCode
    }
    catch {
      return langCode
    }
  }

  return langCode
}
