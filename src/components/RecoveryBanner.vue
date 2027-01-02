<script setup lang="ts">
import type { RecoveryDescriptor } from '@/utils/error-recovery.util'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import DouButton from '@/components/base/DouButton.vue'

const props = withDefaults(defineProps<{
  descriptor: RecoveryDescriptor
  retrying?: boolean
  compact?: boolean
  dismissible?: boolean
  contextLabel?: string
}>(), {
  retrying: false,
  compact: false,
  dismissible: false,
  contextLabel: undefined,
})

const emit = defineEmits<{
  retry: []
  fallback: []
  dismiss: []
}>()

const { t } = useI18n()

const iconClass = computed(() => {
  if (props.descriptor.severity === 'error') {
    return 'i-mingcute-close-circle-line'
  }
  if (props.descriptor.severity === 'info') {
    return 'i-mingcute-information-line'
  }
  return 'i-mingcute-warning-line'
})

const fallbackLabel = computed(() => {
  if (props.descriptor.fallbackAction === 'open_grammar') {
    return t('recovery.action_open_grammar')
  }
  if (props.descriptor.fallbackAction === 'select_manual_language') {
    return t('recovery.action_select_manual_lang')
  }
  return ''
})

const fallbackIconClass = computed(() => {
  if (props.descriptor.fallbackAction === 'open_grammar') {
    return 'i-mingcute-sparkles-2-line'
  }
  if (props.descriptor.fallbackAction === 'select_manual_language') {
    return 'i-mingcute-translate-2-line'
  }
  return ''
})

const hasActions = computed(() => {
  return props.descriptor.retryable || props.descriptor.fallbackAction !== 'none'
})
</script>

<template>
  <div
    role="alert"
    class="recovery-banner"
    :class="[
      `is-${descriptor.severity}`,
      { 'is-compact': compact },
    ]"
  >
    <div class="recovery-header">
      <div class="recovery-title-row">
        <span :class="iconClass" class="recovery-icon" aria-hidden="true" />
        <div class="recovery-heading-wrap">
          <p class="recovery-title">
            {{ t(descriptor.titleKey) }}
          </p>
          <p v-if="contextLabel" class="recovery-context">
            {{ contextLabel }}
          </p>
        </div>
      </div>

      <DouButton
        v-if="dismissible"
        type="button"
        small
        :aria-label="t('close')"
        :title="t('close')"
        class="recovery-dismiss-btn"
        @click="emit('dismiss')"
      >
        <span class="i-mingcute-close-line text-sm" aria-hidden="true" />
      </DouButton>
    </div>

    <p class="recovery-guidance">
      {{ t(descriptor.guidanceKey) }}
    </p>

    <div v-if="hasActions" class="recovery-actions">
      <DouButton
        v-if="descriptor.retryable"
        type="button"
        small
        :disabled="retrying"
        class="recovery-btn recovery-btn-primary"
        @click="emit('retry')"
      >
        <span
          :class="retrying ? 'i-mingcute-loading-3-line animate-spin' : 'i-mingcute-refresh-2-line'"
          class="text-sm"
          aria-hidden="true"
        />
        <span>{{ retrying ? t('recovery.action_retrying') : t('recovery.action_retry') }}</span>
      </DouButton>

      <DouButton
        v-if="descriptor.fallbackAction !== 'none'"
        type="button"
        small
        class="recovery-btn"
        :class="descriptor.retryable ? 'recovery-btn-secondary' : 'recovery-btn-primary'"
        @click="emit('fallback')"
      >
        <span v-if="fallbackIconClass" :class="fallbackIconClass" class="text-sm" aria-hidden="true" />
        <span>{{ fallbackLabel }}</span>
      </DouButton>
    </div>

    <details v-if="descriptor.rawMessage" class="recovery-details">
      <summary class="recovery-details-summary">
        {{ t('recovery.technical_details') }}
      </summary>
      <code class="recovery-details-code">{{ descriptor.rawMessage }}</code>
    </details>
  </div>
</template>

<style scoped lang="scss">
.recovery-banner {
  --banner-accent: var(--idiom-accent);
  --banner-soft: var(--idiom-soft);
  --banner-border: var(--idiom-border);

  display: flex;
  flex-direction: column;
  gap: 0.625rem;
  width: 100%;
  padding: 0.875rem 1rem;
  border-radius: 0.875rem;
  corner-shape: squircle;
  border: 1px solid var(--banner-border);
  background-color: var(--banner-soft);
  line-height: 1.5;
  text-align: start;

  &.is-error {
    --banner-accent: var(--grammar-err-accent);
    --banner-soft: var(--grammar-err-soft);
    --banner-border: var(--grammar-err-border);
  }

  &.is-warning {
    --banner-accent: var(--idiom-accent);
    --banner-soft: var(--idiom-soft);
    --banner-border: var(--idiom-border);
  }

  &.is-info {
    --banner-accent: var(--source-accent);
    --banner-soft: var(--source-accent-soft);
    --banner-border: var(--source-accent-border);
  }

  &.is-compact {
    gap: 0.375rem;
    padding: 0.625rem 0.75rem;
    border-radius: 0.75rem;
  }
}

.recovery-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.5rem;
}

.recovery-title-row {
  display: flex;
  align-items: flex-start;
  gap: 0.5rem;
  min-inline-size: 0;
}

.recovery-icon {
  font-size: 1.15rem;
  flex-shrink: 0;
  margin-block-start: 0.1rem;
  color: var(--banner-accent);
}

.recovery-heading-wrap {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
  min-inline-size: 0;
}

.recovery-title {
  font-size: 0.9375rem;
  font-weight: 600;
  color: var(--banner-accent);
  margin: 0;
}

.is-compact .recovery-title {
  font-size: 0.8125rem;
}

.recovery-context {
  font-size: 0.75rem;
  opacity: 0.75;
  margin: 0;
}

.recovery-guidance {
  font-size: 0.875rem;
  margin: 0;
  opacity: 0.92;
}

.is-compact .recovery-guidance {
  font-size: 0.8125rem;
}

.recovery-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  margin-block-start: 0.125rem;
}

.recovery-btn {
  --uno: inline-flex items-center gap-1.5 text-xs font-semibold py-1.5 px-3;
}

.recovery-btn-primary {
  color: var(--target-accent-text);
  border-color: var(--target-accent-border);
  background-color: var(--target-accent-soft) !important;
}

.recovery-btn-secondary {
  opacity: 0.92;
}

.recovery-dismiss-btn {
  --uno: inline-flex items-center justify-center p-1 flex-shrink-0;
}

.recovery-details {
  font-size: 0.75rem;
  opacity: 0.85;
}

.recovery-details-summary {
  cursor: pointer;
  user-select: none;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  border-radius: 0.25rem;

  &:focus-visible {
    outline: 2px solid var(--focus-ring-color);
    outline-offset: 2px;
  }
}

.recovery-details-code {
  display: block;
  margin-block-start: 0.375rem;
  padding: 0.5rem 0.625rem;
  border-radius: 0.5rem;
  font-family: var(--font-mono);
  font-size: 0.75rem;
  line-height: 1.45;
  word-break: break-word;
  white-space: pre-wrap;
  background-color: color-mix(in oklab, currentColor 8%, transparent);
  border: 1px solid var(--border-subtle);
}

@media (forced-colors: active) {
  .recovery-banner,
  .recovery-details-code {
    border: 1px solid CanvasText;
  }

  .recovery-btn-primary {
    border: 1px solid Highlight;
  }
}
</style>
