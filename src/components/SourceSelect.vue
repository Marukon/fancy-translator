<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useDisplayName } from '@/composables/useDisplayName'
import { LANGUAGES } from '@/constants/lang'
import { useTranslatorStore } from '@/stores/translator'
import DouSelect from './base/DouSelect.vue'

const { t } = useI18n()

const translatorStore = useTranslatorStore()
const { realSourceLanguage, sourceLanguage, isLanguageDetectorSupported, supportMoreLanguages } = storeToRefs(translatorStore)

const displayName = useDisplayName()

const options = computed(() => {
  const _displayName = displayName.value
  const _isLanguageDetectorSupported = isLanguageDetectorSupported.value
  const _realSourceLanguage = realSourceLanguage.value
  const _sourceLanguage = sourceLanguage.value
  const finalOptions: {
    value: string
    label: string
    disabled?: boolean
  }[] = []

  finalOptions.push({
    label: _realSourceLanguage && _sourceLanguage === 'auto'
      ? `${t('auto_detect_with_lang', {
        lang: _displayName.getLabel(_realSourceLanguage),
      })}`
      : t('auto_detect'),
    value: 'auto',
    disabled: !_isLanguageDetectorSupported,
  })

  const langList = supportMoreLanguages.value ? LANGUAGES : ['zh-Hans', 'en']
  langList.forEach((item) => {
    finalOptions.push({
      label: _displayName.getLabel(item),
      value: item,
    })
  })

  return finalOptions
})
</script>

<template>
  <DouSelect
    v-model="sourceLanguage"
    :options="options"
    :label="t('source_language_label')"
    :placeholder="t('source_language')"
    variant="source"
  >
    <template #prefix>
      <span class="lang-role-tag" aria-hidden="true">
        <span class="i-mingcute-edit-2-line text-sm" />
        <span>{{ t('source_tag') }}</span>
      </span>
      <span class="lang-role-divider" aria-hidden="true" />
    </template>
  </DouSelect>
</template>

<style scoped lang="scss">
.lang-role-tag {
  --uno: inline-flex items-center gap-1 flex-shrink-0 text-xs font-semibold tracking-wide;
  color: var(--source-accent);
}

.lang-role-divider {
  inline-size: 1px;
  block-size: 0.875rem;
  flex-shrink: 0;
  background-color: var(--source-accent-border);
}
</style>
