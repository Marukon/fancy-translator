<script setup lang="ts">
import { useClipboard } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import DouButton from './base/DouButton.vue'

const props = defineProps<{
  text: string
}>()

const { t } = useI18n()

const { copy, copied, isSupported } = useClipboard({
  source: () => props.text,
})
</script>

<template>
  <DouButton
    :disabled="!isSupported || text.length === 0"
    :aria-label="t('copy')"
    :title="copied ? t('copied') : t('copy')"
    @click="copy(text)"
  >
    <div v-if="!copied" class="i-mingcute-copy-2-line" aria-hidden="true" />
    <div v-else class="i-mingcute-check-line" aria-hidden="true" />
  </DouButton>
</template>

<style scoped>

</style>
