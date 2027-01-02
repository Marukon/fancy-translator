<script setup lang="ts">
import {
  DialogClose,
  DialogContent,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
  DialogTrigger,
} from 'reka-ui'
import { ref, useSlots, watch } from 'vue'

const props = withDefaults(defineProps<{
  variant?: 'modal' | 'drawer'
  title: string
  closeLabel: string
  titleClass?: string
  contentClass?: string
  ariaDescribedby?: string
}>(), {
  variant: 'modal',
})

defineSlots<{
  trigger?: () => any
  titlePrefix?: () => any
  title?: () => any
  titleSuffix?: () => any
  headerActions?: () => any
  close?: () => any
  default?: () => any
}>()

const open = defineModel<boolean>('open', { default: false })
const slots = useSlots()
const fallbackReturnFocusEl = ref<HTMLElement | null>(null)

watch(open, (isOpen) => {
  if (isOpen && !slots.trigger) {
    const active = document.activeElement
    fallbackReturnFocusEl.value = active instanceof HTMLElement && active !== document.body
      ? active
      : null
  }
})

function handleCloseAutoFocus(event: Event) {
  if (slots.trigger) {
    return
  }
  const target = fallbackReturnFocusEl.value
  fallbackReturnFocusEl.value = null
  if (target && document.contains(target)) {
    event.preventDefault()
    target.focus()
  }
}
</script>

<template>
  <DialogRoot v-model:open="open" :modal="true">
    <DialogTrigger v-if="$slots.trigger" as-child>
      <slot name="trigger" />
    </DialogTrigger>

    <DialogPortal>
      <Transition :name="props.variant === 'drawer' ? 'drawer-backdrop' : 'fade'">
        <DialogOverlay
          v-if="open"
          force-mount
          class="dou-dialog-backdrop"
        />
      </Transition>

      <Transition :name="props.variant === 'drawer' ? 'drawer-slide' : 'zoom'">
        <DialogContent
          v-if="open"
          force-mount
          aria-modal="true"
          :aria-describedby="props.ariaDescribedby"
          class="dou-dialog-content flex flex-col"
          :class="[
            props.variant === 'drawer' ? 'dou-dialog-drawer' : 'dou-dialog-modal',
            props.contentClass,
          ]"
          @close-auto-focus="handleCloseAutoFocus"
        >
          <div class="dou-dialog-header flex items-center justify-between pb-3 border-b border-dark-500/10 dark:border-light-300/10">
            <div class="flex items-center gap-2 min-w-0">
              <slot name="titlePrefix" />
              <DialogTitle
                as="h2"
                :class="props.titleClass || (props.variant === 'drawer' ? 'text-lg font-medium' : 'text-base font-medium')"
              >
                <slot name="title">
                  {{ props.title }}
                </slot>
              </DialogTitle>
              <slot name="titleSuffix" />
            </div>

            <div class="flex items-center gap-2 flex-shrink-0">
              <slot name="headerActions" />
              <DialogClose as-child>
                <slot name="close">
                  <button
                    type="button"
                    class="dou-dialog-close-btn"
                    :title="props.closeLabel"
                    :aria-label="props.closeLabel"
                  >
                    <div class="i-mingcute-close-line text-base" aria-hidden="true" />
                  </button>
                </slot>
              </DialogClose>
            </div>
          </div>

          <slot />
        </DialogContent>
      </Transition>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped lang="scss">
.dou-dialog-backdrop {
  --uno: fixed inset-0 bg-black/25 dark:bg-black/45 backdrop-blur-xs z-50;
}

.dou-dialog-content {
  &:focus {
    outline: none;
  }
}

.dou-dialog-modal {
  --uno: fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2;
  --uno: w-90vw max-w-420px gap-4;
  --uno: rounded-2xl bg-light-100/95 dark:bg-dark-800/95 backdrop-blur-xl;
  --uno: border-1 border-dark-500/20 dark:border-light-300/20;
  --uno: shadow-2xl shadow-dark/10 dark:shadow-light/5 p-5 z-51;
}

.dou-dialog-drawer {
  --uno: fixed top-0 right-0 bottom-0 w-full max-w-420px;
  --uno: bg-light-200/90 dark:bg-dark-800/90 backdrop-blur-xl;
  --uno: border-s-1 border-dark-500/15 dark:border-light-300/15;
  --uno: p-4 shadow-2xl z-51;
}

.dou-dialog-close-btn {
  --uno: p-1 rounded-lg opacity-70 hover:opacity-100 transition cursor-pointer;
  --uno: hover:bg-dark-500/10 dark:hover:bg-light-300/10;

  &:focus-visible {
    outline: 2px solid var(--focus-ring-color);
    outline-offset: 2px;
  }
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.15s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

.zoom-enter-active,
.zoom-leave-active {
  transition: opacity 0.15s ease, transform 0.15s ease;
}

.zoom-enter-from,
.zoom-leave-to {
  opacity: 0;
  transform: translate(-50%, -48%) scale(0.96);
}

.drawer-backdrop-enter-active,
.drawer-backdrop-leave-active {
  transition: opacity 0.2s ease;
}

.drawer-backdrop-enter-from,
.drawer-backdrop-leave-to {
  opacity: 0;
}

.drawer-slide-enter-active,
.drawer-slide-leave-active {
  transition: transform 0.25s cubic-bezier(0.16, 1, 0.3, 1);
}

.drawer-slide-enter-from,
.drawer-slide-leave-to {
  transform: translateX(100%);
}
</style>
