<script setup lang="ts">
import type { HistoryItem } from '@/stores/history'
import { storeToRefs } from 'pinia'
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import DouButton from '@/components/base/DouButton.vue'
import DouDialog from '@/components/base/DouDialog.vue'
import { useDisplayName } from '@/composables/useDisplayName'
import { useHistoryStore } from '@/stores/history'

const emit = defineEmits<{
  select: [item: HistoryItem]
}>()

defineSlots<{
  trigger?: () => any
}>()

const open = defineModel<boolean>('open', { default: false })

const { t } = useI18n()
const historyStore = useHistoryStore()
const { historyList } = storeToRefs(historyStore)
const displayName = useDisplayName()

const copiedId = ref<string | null>(null)

function handleSelect(item: HistoryItem) {
  emit('select', item)
  open.value = false
}

async function copyText(id: string, text: string) {
  await navigator.clipboard.writeText(text)
  copiedId.value = id
  setTimeout(() => {
    if (copiedId.value === id) {
      copiedId.value = null
    }
  }, 1500)
}

function formatTime(timestamp: number) {
  const diff = Date.now() - timestamp
  if (diff < 60 * 1000) {
    return t('just_now')
  }
  if (diff < 60 * 60 * 1000) {
    return `${Math.floor(diff / (60 * 1000))} ${t('minutes_ago')}`
  }
  const date = new Date(timestamp)
  return `${date.getMonth() + 1}/${date.getDate()} ${date.getHours().toString().padStart(2, '0')}:${date.getMinutes().toString().padStart(2, '0')}`
}
</script>

<template>
  <DouDialog
    v-model:open="open"
    variant="drawer"
    :title="t('history')"
    :close-label="t('close')"
    content-class="drawer-panel"
  >
    <template v-if="$slots.trigger" #trigger>
      <slot name="trigger" />
    </template>

    <template #titlePrefix>
      <div class="i-mingcute-history-line text-xl" aria-hidden="true" />
    </template>

    <template #titleSuffix>
      <span class="text-xs px-2 py-0.5 rounded-full bg-dark-500/10 dark:bg-light-300/10 opacity-70">
        {{ historyList.length }}
      </span>
    </template>

    <template #headerActions>
      <DouButton
        v-if="historyList.length > 0"
        small
        type="button"
        class="text-xs text-red-500! hover:bg-red-500/10!"
        @click="historyStore.clearHistory"
      >
        {{ t('clear_all') }}
      </DouButton>
    </template>

    <template #close>
      <DouButton
        small
        type="button"
        :title="t('close')"
        :aria-label="t('close')"
      >
        <div class="i-mingcute-close-line text-sm" aria-hidden="true" />
      </DouButton>
    </template>

    <div v-if="historyList.length === 0" class="flex-grow flex flex-col items-center justify-center text-sm opacity-50 gap-2">
      <div class="i-mingcute-empty-page-line text-3xl" aria-hidden="true" />
      {{ t('no_history') }}
    </div>

    <div v-else class="flex-grow overflow-y-auto pt-3 flex flex-col gap-3 min-h-0 pe-1">
      <div
        v-for="item in historyList" :key="item.id"
        class="history-card f-ring group"
      >
        <button
          type="button"
          class="history-card-trigger"
          @click="handleSelect(item)"
        >
          <span class="flex items-center justify-between text-xs opacity-60 mb-1.5 w-full">
            <span class="font-mono">
              {{ displayName.getLabel(item.sourceLang) }} &rarr; {{ displayName.getLabel(item.targetLang) }}
            </span>
            <span>{{ formatTime(item.timestamp) }}</span>
          </span>

          <span class="block text-sm font-medium line-clamp-2 mb-1.5 text-dark-800 dark:text-light-200">
            {{ item.sourceText }}
          </span>

          <span class="block text-xs line-clamp-2 opacity-75 text-dark-600 dark:text-light-400">
            {{ item.targetText }}
          </span>
        </button>

        <div class="flex items-center justify-end gap-1.5 mt-2 pt-2 border-t border-dark-500/10 dark:border-light-300/10">
          <button
            type="button"
            class="icon-btn"
            :title="t('copy')"
            :aria-label="t('copy')"
            @click="copyText(item.id, item.targetText)"
          >
            <div v-if="copiedId === item.id" class="i-mingcute-check-line text-green-500" aria-hidden="true" />
            <div v-else class="i-mingcute-copy-line" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="icon-btn hover:text-red-500!"
            :title="t('delete')"
            :aria-label="t('delete')"
            @click="historyStore.removeHistory(item.id)"
          >
            <div class="i-mingcute-delete-2-line" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  </DouDialog>
</template>

<style scoped lang="scss">
.history-card {
  --uno: p-3 rounded-xl transition duration-150;
  --uno: bg-white/40 dark:bg-dark-700/40 border-1 border-dark-500/10 dark:border-light-300/10;
  --uno: hover:bg-white/70 dark:hover:bg-dark-700/70 hover:shadow-md;
}

.history-card-trigger {
  display: block;
  inline-size: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: start;
  cursor: pointer;
  border-radius: 0.5rem;

  &:focus-visible {
    outline: 2px solid var(--focus-ring-color);
    outline-offset: 2px;
  }
}

.icon-btn {
  --uno: p-1.5 rounded-lg text-xs opacity-70 hover:opacity-100 transition;
  --uno: hover:bg-dark-500/10 dark:hover:bg-light-300/10 cursor-pointer;

  &:focus-visible {
    outline: 2px solid var(--focus-ring-color);
    outline-offset: 2px;
  }
}
</style>
