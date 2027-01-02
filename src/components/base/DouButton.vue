<script setup lang="ts">
withDefaults(defineProps<{
  small?: boolean
  ariaLabel?: string
  pressed?: boolean
}>(), {
  pressed: undefined,
})
</script>

<template>
  <button
    :class="{ small }"
    :aria-label="ariaLabel"
    :aria-pressed="pressed"
  >
    <slot />
  </button>
</template>

<style scoped lang="scss">
button {
  --uno: p-2 select-none cursor-pointer;
  border-radius: 0.625rem;
  corner-shape: squircle;
  --uno: bg-light-400/90 dark:bg-dark-800/90;
  border: 1px solid var(--border-subtle);
  --uno: shadow-sm shadow-dark/4 dark:shadow-black/20;
  transition: background-color 150ms ease, border-color 150ms ease, transform 120ms ease;

  &.small {
    --uno: py-1 px-2 text-sm;
  }

  &:hover:not(:disabled) {
    --uno: bg-light-700/85 dark:bg-dark-500/90;
  }

  &:focus-visible {
    outline: 2px solid var(--focus-ring-color);
    outline-offset: 2px;
  }

  &:active:not(:disabled) {
    @media (prefers-reduced-motion: no-preference) {
      transform: scale(0.95);
    }
  }

  &:disabled {
    --uno: opacity-45 cursor-not-allowed;
  }
}
</style>
