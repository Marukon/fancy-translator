<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { getLocaleLabel } from '@/locales'
import { usePageStore } from '@/stores/page'
import { getAvailableLanguages } from '@/utils/lang.util'
import DouSelect from './base/DouSelect.vue'

const { t } = useI18n()
const pageStore = usePageStore()

const availableLocales = getAvailableLanguages()
</script>

<template>
  <DouSelect
    v-model="pageStore.locale"
    :label="t('ui_language_label')"
    :title="t('ui_language_label')"
    :options="availableLocales.map((locale) => ({
      value: locale,
      label: getLocaleLabel(locale),
    }))"
    small
  />
</template>
