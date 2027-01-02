<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useTranslatorStore } from '@/stores/translator'

const { t } = useI18n()
const translatorStore = useTranslatorStore()
const { activeTab } = storeToRefs(translatorStore)
const { switchTab, preloadGrammar } = translatorStore

function handleTabKeydown(e: KeyboardEvent) {
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    e.preventDefault()
    const nextTab = activeTab.value === 'translate' ? 'grammar' : 'translate'
    switchTab(nextTab)
    const nextId = nextTab === 'translate' ? 'tab-translate' : 'tab-grammar'
    document.getElementById(nextId)?.focus()
  }
}
</script>

<template>
  <nav
    class="workspace-tablist"
    role="tablist"
    :aria-label="t('workspace_tabs_label')"
    @keydown="handleTabKeydown"
  >
    <button
      id="tab-translate"
      type="button"
      role="tab"
      :aria-selected="activeTab === 'translate'"
      aria-controls="workspace-tabpanel"
      :tabindex="activeTab === 'translate' ? 0 : -1"
      class="workspace-tab"
      :class="{ 'is-active is-translate': activeTab === 'translate' }"
      @click="switchTab('translate')"
    >
      <span class="i-mingcute-translate-2-line text-sm md:text-base" aria-hidden="true" />
      <span>{{ t('tab_translate') }}</span>
    </button>

    <button
      id="tab-grammar"
      type="button"
      role="tab"
      :aria-selected="activeTab === 'grammar'"
      aria-controls="workspace-tabpanel"
      :tabindex="activeTab === 'grammar' ? 0 : -1"
      class="workspace-tab"
      :class="{ 'is-active is-grammar': activeTab === 'grammar' }"
      @pointerenter="preloadGrammar"
      @focus="preloadGrammar"
      @click="switchTab('grammar')"
    >
      <span class="i-mingcute-sparkles-2-line text-sm md:text-base" aria-hidden="true" />
      <span>{{ t('tab_grammar') }}</span>
    </button>
  </nav>
</template>

<style scoped lang="scss">
.workspace-tablist {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.2rem;
  border-radius: 0.8rem;
  corner-shape: squircle;
  background-color: color-mix(in oklab, var(--surface-source) 72%, transparent);
  border: 1px solid var(--border-subtle);
  backdrop-filter: blur(12px);
  box-shadow: 0 4px 14px -6px rgba(0, 0, 0, 0.08);
}

.workspace-tab {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  min-block-size: 32px;
  padding-inline: 0.75rem;
  padding-block: 0.3rem;
  border-radius: 0.6rem;
  corner-shape: squircle;
  font-size: 0.8125rem;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
  border: 1px solid transparent;
  background-color: transparent;
  opacity: 0.68;
  transition: background-color 160ms ease, color 160ms ease, border-color 160ms ease, box-shadow 160ms ease, opacity 160ms ease;

  @media (min-width: 768px) {
    min-block-size: 36px;
    padding-inline: 0.95rem;
    font-size: 0.875rem;
  }

  &:hover:not(.is-active) {
    opacity: 0.95;
    background-color: color-mix(in oklab, currentColor 5%, transparent);
  }

  &:focus-visible {
    outline: 2px solid var(--focus-ring-color);
    outline-offset: 2px;
  }

  &.is-active {
    opacity: 1;
    box-shadow: 0 2px 8px -2px rgba(0, 0, 0, 0.12);
  }

  &.is-active.is-translate {
    background-color: var(--source-accent-soft);
    border-color: var(--source-accent-border);
    color: var(--source-accent-text);
  }

  &.is-active.is-grammar {
    background-color: var(--target-accent-soft);
    border-color: var(--target-accent-border);
    color: var(--target-accent-text);
  }

  @media (pointer: coarse) {
    min-block-size: 40px;
  }
}

@media (forced-colors: active) {
  .workspace-tablist,
  .workspace-tab.is-active {
    border: 1px solid CanvasText;
  }
}
</style>
