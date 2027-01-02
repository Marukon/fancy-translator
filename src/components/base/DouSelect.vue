<script setup lang="ts" generic="T extends string | number, U">
import {
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectItemText,
  SelectPortal,
  SelectRoot,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectTrigger,
  SelectValue,
  SelectViewport,
} from 'reka-ui'
import { ref } from 'vue'

defineProps<{
  options: {
    value: T
    label: string
    disabled?: boolean
    extra?: U
  }[]
  label: string
  placeholder?: string
  disabled?: boolean
  small?: boolean
  variant?: 'default' | 'source' | 'target'
}>()

defineSlots<{
  default?: (props: { index: number, value: T, label: string, disabled?: boolean, extra?: U }) => any
  prefix?: () => any
}>()

const modelValue = defineModel<T>({ required: true })

const open = ref(false)
</script>

<template>
  <SelectRoot v-model="modelValue" v-model:open="open" :disabled="disabled">
    <SelectTrigger
      v-bind="$attrs"
      class="select-wrapper"
      :class="[
        { active: open, small },
        variant && variant !== 'default' ? `variant-${variant}` : '',
      ]"
      :aria-label="label"
    >
      <slot name="prefix" />
      <SelectValue :placeholder="placeholder" class="label" :disabled="disabled">
        <template v-for="option, index of options" :key="option.value">
          <template v-if="modelValue === option.value">
            <template v-if="!$slots.default">
              {{ option.label }}
            </template>
            <slot
              v-else :value="option.value" :label="option.label" :disabled="option.disabled" :extra="option.extra"
              :index="index"
            />
          </template>
        </template>
      </SelectValue>
      <div class="chevron i-mingcute-down-line" aria-hidden="true" />
    </SelectTrigger>
    <SelectPortal>
      <Transition name="trans-fade">
        <SelectContent
          v-if="open"
          :body-lock="true"
          class="popup-wrapper"
          :side-offset="6"
          :class="[
            { small },
            variant && variant !== 'default' ? `variant-${variant}` : '',
          ]"
        >
          <SelectScrollUpButton class="scroll-button">
            <div class="i-mingcute-up-fill" aria-hidden="true" />
          </SelectScrollUpButton>

          <SelectViewport class="popup-content">
            <template v-for="option, index of options" :key="option.value">
              <SelectItem :value="option.value" class="popup-label" :disabled="option.disabled">
                <SelectItemText class="popup-item-text">
                  <template v-if="!$slots.default">
                    {{ option.label }}
                  </template>
                  <slot
                    v-else :value="option.value" :label="option.label" :disabled="option.disabled"
                    :extra="option.extra" :index="index"
                  />
                </SelectItemText>
                <SelectItemIndicator class="popup-check">
                  <div class="i-mingcute-check-line text-sm" aria-hidden="true" />
                </SelectItemIndicator>
              </SelectItem>
            </template>
          </SelectViewport>

          <SelectScrollDownButton class="scroll-button">
            <div class="i-mingcute-down-fill" aria-hidden="true" />
          </SelectScrollDownButton>
        </SelectContent>
      </Transition>
    </SelectPortal>
  </SelectRoot>
</template>

<style lang="scss" scoped>
.select-wrapper {
  --uno: flex items-center gap-1.5 text-sm cursor-pointer select-none;
  min-block-size: 34px;
  padding-inline-start: 0.65rem;
  padding-inline-end: 0.5rem;
  padding-block: 0.325rem;
  border-radius: 0.625rem;
  corner-shape: squircle;
  --uno: bg-light-400/90 dark:bg-dark-800/90;
  border: 1px solid var(--border-subtle);
  --uno: shadow-sm shadow-dark/4 dark:shadow-black/20;
  transition: background-color 150ms ease, border-color 150ms ease, box-shadow 150ms ease;

  &:hover:not([data-disabled]) {
    --uno: bg-light-600/80 dark:bg-dark-600/90;
  }

  &:focus-visible {
    outline: 2px solid var(--focus-ring-color);
    outline-offset: 2px;
  }

  .label {
    --uno: flex-grow min-w-0 whitespace-nowrap text-ellipsis overflow-hidden font-medium;
  }

  .chevron {
    --uno: flex-shrink-0 text-sm opacity-70;

    @media (prefers-reduced-motion: no-preference) {
      transition: transform 160ms ease, opacity 160ms ease;
    }
  }

  &.active .chevron {
    opacity: 1;
    transform: rotate(180deg);
  }

  &.variant-source {
    background-color: var(--source-accent-soft);
    border-color: var(--source-accent-border);
    color: var(--source-accent-text);

    &:hover:not([data-disabled]),
    &.active {
      background-color: var(--source-accent-hover);
      border-color: var(--source-accent);
    }

    &:focus-visible {
      outline-color: var(--source-accent);
    }
  }

  &.variant-target {
    background-color: var(--target-accent-soft);
    border-color: var(--target-accent-border);
    color: var(--target-accent-text);

    &:hover:not([data-disabled]),
    &.active {
      background-color: var(--target-accent-hover);
      border-color: var(--target-accent);
    }

    &:focus-visible {
      outline-color: var(--target-accent);
    }
  }

  &.small {
    --uno: text-xs;
    min-block-size: 28px;
    padding-block: 0.15rem;
    padding-inline-start: 0.5rem;
    padding-inline-end: 0.35rem;
  }

  @media (pointer: coarse) {
    min-block-size: 40px;

    &.small {
      min-block-size: 34px;
    }
  }
}

.trans-fade-enter-active,
.trans-fade-leave-active {
  transition: opacity 0.12s ease-out;

  @media (prefers-reduced-motion: no-preference) {
    transition: opacity 0.12s ease-out, transform 0.12s ease-out;
  }
}

.trans-fade-enter-from,
.trans-fade-leave-to {
  opacity: 0;

  @media (prefers-reduced-motion: no-preference) {
    transform: translateY(-6px);
  }
}

:deep(.popup-wrapper) {
  --uno: z-50 select-none max-w-90vw;
  --uno: overflow-hidden;
  border-radius: 0.875rem;
  corner-shape: squircle;
  background-color: var(--surface-popup);
  backdrop-filter: blur(18px);
  border: 1px solid var(--border-subtle);
  box-shadow: 0 16px 38px -12px rgba(0, 0, 0, 0.18), 0 4px 12px -4px rgba(0, 0, 0, 0.08);

  &.variant-source {
    border-color: var(--source-accent-border);
  }

  &.variant-target {
    border-color: var(--target-accent-border);
  }

  .popup-label {
    --uno: flex items-center justify-between gap-2 m-1 py-1.5 ps-2.5 pe-2.5 min-w-36 whitespace-nowrap;
    --uno: rounded-lg;
    --uno: transition-colors;
    --uno: cursor-pointer;

    &[data-disabled] {
      --uno: opacity-45;
      --uno: cursor-not-allowed;
    }

    &[data-highlighted] {
      --uno: bg-dark-300/8 dark:bg-light-300/10;
      outline: 2px solid var(--focus-ring-color);
      outline-offset: -2px;
    }

    &:focus-visible {
      outline: 2px solid var(--focus-ring-color);
      outline-offset: -2px;
    }

    &[data-state="checked"] {
      --uno: font-medium bg-dark-300/8 dark:bg-light-300/12;
      border: 1px solid var(--border-subtle);
    }
  }

  &.variant-source .popup-label[data-state="checked"] {
    background-color: var(--source-accent-soft);
    border-color: var(--source-accent-border);
    color: var(--source-accent-text);
  }

  &.variant-target .popup-label[data-state="checked"] {
    background-color: var(--target-accent-soft);
    border-color: var(--target-accent-border);
    color: var(--target-accent-text);
  }

  .popup-item-text {
    --uno: min-w-0 truncate;
  }

  .popup-check {
    --uno: flex items-center flex-shrink-0;
  }

  .popup-content {
    --uno: text-sm p-1 max-h-72;
  }

  .scroll-button {
    --uno: h-24px flex cursor-default items-center justify-center;
    --uno: bg-transparent opacity-70;
  }

  &.small {
    --uno: text-xs;

    .popup-label {
      --uno: py-1 ps-2 pe-2 text-xs min-w-28;
    }

    .scroll-button {
      --uno: h-20px;
    }
  }
}

@media (forced-colors: active) {
  .select-wrapper {
    border: 1px solid ButtonBorder;

    &:focus-visible {
      outline: 2px solid Highlight;
    }
  }

  :deep(.popup-wrapper) .popup-label[data-highlighted],
  :deep(.popup-wrapper) .popup-label:focus-visible {
    outline: 2px solid Highlight;
    outline-offset: -2px;
  }
}
</style>
