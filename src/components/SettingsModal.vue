<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import DouDialog from '@/components/base/DouDialog.vue'
import { useTranslatorStore } from '@/stores/translator'

const open = ref(false)
const { t } = useI18n()

const translatorStore = useTranslatorStore()
const { supportMoreLanguages, dictShowPhonetics, dictShowExamples } = storeToRefs(translatorStore)
</script>

<template>
  <DouDialog
    v-model:open="open"
    variant="modal"
    :title="t('settings')"
    :close-label="t('close')"
    content-class="settings-modal"
  >
    <template #trigger>
      <button
        type="button"
        class="settings-trigger-btn"
        :title="t('settings')"
        :aria-label="t('settings')"
      >
        <div class="i-mingcute-settings-3-line text-lg" aria-hidden="true" />
      </button>
    </template>

    <template #titlePrefix>
      <div class="i-mingcute-settings-3-line text-lg" aria-hidden="true" />
    </template>

    <div class="flex flex-col gap-3">
      <label class="setting-item flex items-start gap-3 cursor-pointer p-3 rounded-xl border-1 border-dark-500/10 dark:border-light-300/10 hover:bg-dark-500/5 dark:hover:bg-light-300/5 transition">
        <input
          v-model="supportMoreLanguages"
          type="checkbox"
          class="cursor-pointer accent-blue-600 mt-1 w-4 h-4 rounded"
        >
        <div class="flex flex-col gap-0.5">
          <span class="text-sm font-medium text-dark-800 dark:text-light-100">
            {{ t('support_more_languages') }}
          </span>
          <span class="text-xs text-dark-500/70 dark:text-light-400/70 leading-relaxed">
            {{ t('support_more_languages_desc') }}
          </span>
        </div>
      </label>

      <div class="pt-2 pb-1 border-t border-dark-500/10 dark:border-light-300/10">
        <span class="text-xs font-semibold text-dark-400 dark:text-light-400 uppercase tracking-wider">
          📖 {{ t('dict_options_title') }}
        </span>
      </div>

      <label class="setting-item flex items-start gap-3 cursor-pointer p-3 rounded-xl border-1 border-dark-500/10 dark:border-light-300/10 hover:bg-dark-500/5 dark:hover:bg-light-300/5 transition">
        <input
          v-model="dictShowPhonetics"
          type="checkbox"
          class="cursor-pointer accent-teal-600 mt-1 w-4 h-4 rounded"
        >
        <div class="flex flex-col gap-0.5">
          <span class="text-sm font-medium text-dark-800 dark:text-light-100">
            {{ t('dict_show_phonetics') }}
          </span>
          <span class="text-xs text-dark-500/70 dark:text-light-400/70 leading-relaxed">
            {{ t('dict_show_phonetics_desc') }}
          </span>
        </div>
      </label>

      <label class="setting-item flex items-start gap-3 cursor-pointer p-3 rounded-xl border-1 border-dark-500/10 dark:border-light-300/10 hover:bg-dark-500/5 dark:hover:bg-light-300/5 transition">
        <input
          v-model="dictShowExamples"
          type="checkbox"
          class="cursor-pointer accent-teal-600 mt-1 w-4 h-4 rounded"
        >
        <div class="flex flex-col gap-0.5">
          <span class="text-sm font-medium text-dark-800 dark:text-light-100">
            {{ t('dict_show_examples') }}
          </span>
          <span class="text-xs text-dark-500/70 dark:text-light-400/70 leading-relaxed">
            {{ t('dict_show_examples_desc') }}
          </span>
        </div>
      </label>
    </div>
  </DouDialog>
</template>

<style scoped lang="scss">
.settings-trigger-btn {
  --uno: flex items-center justify-center p-1.5 text-lg cursor-pointer select-none;
  --uno: rounded-lg bg-light-400 dark:bg-dark-800;
  --uno: border-1 border-dark/20 dark:border-light/20;
  --uno: shadow-lg shadow-dark/3 dark:shadow-light/3;
  --uno: transition duration-100;

  &:hover {
    --uno: bg-light-700 dark:bg-dark-200;
  }

  &:focus-visible {
    outline: 2px solid var(--focus-ring-color);
    outline-offset: 2px;
  }

  &:active {
    --uno: scale-90;
  }
}
</style>
