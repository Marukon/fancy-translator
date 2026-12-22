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

const { targetLanguage, realTargetLanguage, supportMoreLanguages } = storeToRefs(translatorStore)

const displayName = useDisplayName()

const options = computed(() => {
  const _displayName = displayName.value
  const _realTargetLanguage = realTargetLanguage.value
  const _targetLanguage = targetLanguage.value
  const finalOptions: {
    value: string
    label: string
    disabled?: boolean
  }[] = []

  finalOptions.push({
    label: _realTargetLanguage && _targetLanguage === 'auto'
      ? `${t('auto_with_lang', {
        lang: _displayName.getLabel(_realTargetLanguage),
      })}`
      : t('auto'),
    value: 'auto',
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
    v-model="targetLanguage"
    :options="options"
    :label="t('target_language_label')"
    :placeholder="t('target_language')"
    variant="target"
  >
    <template #prefix>
      <span class="lang-role-tag" aria-hidden="true">
        <span class="i-mingcute-translate-2-line text-sm" />
        <span>{{ t('target_tag') }}</span>
      </span>
      <span class="lang-role-divider" aria-hidden="true" />
    </template>
  </DouSelect>
</template>

<style scoped lang="scss">
.lang-role-tag {
  --uno: inline-flex items-center gap-1 flex-shrink-0 text-xs font-semibold tracking-wide;
  color: var(--target-accent);
}

.lang-role-divider {
  inline-size: 1px;
  block-size: 0.875rem;
  flex-shrink: 0;
  background-color: var(--target-accent-border);
}
</style>
