<script setup lang="ts">
import { ProgressIndicator, ProgressRoot } from 'reka-ui'

defineProps<{
  /**
   * 进度值 0-100
   */
  progress: number
  /**
   * 无障碍名称
   */
  label: string
}>()
</script>

<template>
  <ProgressRoot
    :model-value="progress"
    :aria-label="label"
    class="progress-root rounded-full bg-white h-2 w-[250px] relative overflow-hidden dark:bg-stone-950"
  >
    <ProgressIndicator
      class="indicator rounded-full h-full w-full block transition-transform duration-[660ms] ease-[cubic-bezier(0.65,0,0.35,1)] relative overflow-hidden"
      :style="`transform: translateX(-${100 - progress}%)`"
    />
  </ProgressRoot>
</template>

<style scoped lang="scss">
@keyframes progress {
  0% {
    background-position: 0 0;
  }

  100% {
    background-position: 30px 30px;
  }
}

.progress-root {
  border: 1px solid var(--border-subtle);
}

.indicator {
  background-color: var(--progress-indicator);

  &::after {
    content: '';
    position: absolute;
    background-size: 30px 30px;
    inset: 0;
    animation: progress 1s infinite linear;
    background-image: linear-gradient(-45deg,
        rgba(255, 255, 255, 0.2) 25%,
        transparent 25%,
        transparent 50%,
        rgba(255, 255, 255, 0.2) 50%,
        rgba(255, 255, 255, 0.2) 75%,
        transparent 75%,
        transparent);
  }
}
</style>
