<script setup lang="ts">
import { useClipboard } from '@vueuse/core'
import { watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAnnouncer } from '@/composables/useAnnouncer'
import DouButton from './base/DouButton.vue'

const props = defineProps<{
  text: string
}>()

const { t } = useI18n()
const { announcePolite } = useAnnouncer()

const { copy, copied, isSupported } = useClipboard({
  source: () => props.text,
})

watch(copied, (isCopied, wasCopied) => {
  if (isCopied && !wasCopied) {
    announcePolite(t('copied'))
  }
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
