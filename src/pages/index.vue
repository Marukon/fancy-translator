<script setup lang="ts">
import type { HistoryItem } from '@/stores/history'
import { useStorage, useTextareaAutosize } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import DouButton from '@/components/base/DouButton.vue'
import DouProgress from '@/components/base/DouProgress.vue'
import CopyButton from '@/components/CopyButton.vue'
import GrammarResult from '@/components/GrammarResult.vue'
import HistoryDrawer from '@/components/HistoryDrawer.vue'
import ModeSelect from '@/components/ModeSelect.vue'
import SourceSelect from '@/components/SourceSelect.vue'
import SpeechButton from '@/components/SpeechButton.vue'
import TargetSelect from '@/components/TargetSelect.vue'
import { getDownloadMilestone, useAnnouncer } from '@/composables/useAnnouncer'
import { useDisplayName } from '@/composables/useDisplayName'
import { useHistoryStore } from '@/stores/history'
import { useTranslatorStore } from '@/stores/translator'
import { renderMarkdown } from '@/utils/markdown.util'
import { cleanPdfText } from '@/utils/text.util'

const displayName = useDisplayName()

const translatorStore = useTranslatorStore()
const historyStore = useHistoryStore()
const historyOpen = ref(false)
const autoCleanPdf = useStorage('fancy_auto_clean_pdf', false)

const {
  isTranslatorSupported,
  isLanguageDetectorSupported,
  languageDetectorStatus,
  translatorStatus,
  sourceText,
  sourceLanguage,
  realSourceLanguage,
  targetLanguage,
  realTargetLanguage,
  isTranslating,
  translateResult,
  languageDetectionList,
  supportMoreLanguages,
  activeTab,
  isCurrentDictionary,
  isCurrentGrammar,
  grammarCheckErrors,
  grammarCheckIdiomatic,
  ignoredGrammarEntries,
  grammarResult,
} = storeToRefs(translatorStore)

const {
  sendToGrammarTab,
  toggleGrammarErrors,
  toggleGrammarIdiomatic,
  ignoreGrammarIssue,
  restoreIgnoredGrammarEntry,
  clearIgnoredGrammarEntries,
  acceptSingleGrammarIssue,
} = translatorStore

const disabledTextarea = computed(() => {
  const _isTranslatorSupported = isTranslatorSupported.value

  return !_isTranslatorSupported
})

const { textarea } = useTextareaAutosize({ styleProp: 'height', input: sourceText })

const replacedTranslationResult = computed(() => {
  return (translateResult?.value?.result || '').replace(/<br>/g, '\n').trim()
})

const renderedMarkdown = computed(() => {
  return renderMarkdown(replacedTranslationResult.value)
})

const { t } = useI18n()
const { announcePolite, announceAssertive } = useAnnouncer()

watch(
  () => !isTranslatorSupported.value && !isCurrentGrammar.value,
  (unsupported) => {
    if (unsupported) {
      announceAssertive(t('browser_not_support'))
    }
  },
  { immediate: true },
)

watch(
  () => !isLanguageDetectorSupported.value && !isCurrentGrammar.value && isTranslatorSupported.value,
  (unsupported) => {
    if (unsupported) {
      announceAssertive(t('browser_not_support_language_detection'))
    }
  },
  { immediate: true },
)

// 自动写入历史记录（当翻译完成且有内容时）并播报状态变化
watch(isTranslating, (translating, wasTranslating) => {
  if (translating && !wasTranslating) {
    announcePolite(t('translating_status'))
  }
  else if (wasTranslating && !translating) {
    if (sourceText.value.trim() && replacedTranslationResult.value.trim()) {
      historyStore.addHistory({
        sourceText: sourceText.value,
        targetText: replacedTranslationResult.value,
        sourceLang: translatorStatus.value?.sourceLanguage || realSourceLanguage.value || 'auto',
        targetLang: translatorStatus.value?.targetLanguage || realTargetLanguage.value || 'zh-Hans',
      })
    }
    if (!translateResult.value?.error && translateResult.value?.duration) {
      announcePolite(t('translation_completed_duration', {
        duration: translateResult.value.duration.toFixed(2),
      }))
    }
  }
})

watch(() => translateResult.value?.error?.message, (message) => {
  if (message) {
    announceAssertive(message)
  }
})

let lastLangDetectMilestone = 0
let lastLangDetectStatus: string | undefined

watch(languageDetectorStatus, (status) => {
  const currentStatus = status?.status
  if (currentStatus === 'downloading') {
    const milestone = getDownloadMilestone(status?.progress || 0)
    if (milestone > lastLangDetectMilestone) {
      lastLangDetectMilestone = milestone
      announcePolite(`${t('language_detection_model_downloading')} (${milestone}%)`)
    }
    else if (lastLangDetectStatus !== 'downloading' && milestone === 0) {
      announcePolite(t('language_detection_model_downloading'))
    }
  }
  else {
    lastLangDetectMilestone = 0
    if (currentStatus === 'error' && lastLangDetectStatus !== 'error') {
      const detail = status?.error?.message
      announceAssertive(
        detail
          ? `${t('language_detection_model_download_failed')}: ${detail}`
          : t('language_detection_model_download_failed'),
      )
    }
  }
  lastLangDetectStatus = currentStatus
}, { deep: true })

let lastTranslatorMilestone = 0
let lastTranslatorStatus: string | undefined

watch(translatorStatus, (status) => {
  const currentStatus = status?.status
  if (currentStatus === 'downloading') {
    if (status?.noNeedToDownload) {
      if (lastTranslatorStatus !== 'downloading') {
        announcePolite(t('translator_model_loading'))
      }
    }
    else {
      const milestone = getDownloadMilestone(status?.progress || 0)
      if (milestone > lastTranslatorMilestone) {
        lastTranslatorMilestone = milestone
        announcePolite(`${t('translator_model_downloading')} (${milestone}%)`)
      }
      else if (lastTranslatorStatus !== 'downloading' && milestone === 0) {
        announcePolite(t('translator_model_downloading'))
      }
    }
  }
  else {
    lastTranslatorMilestone = 0
    if (currentStatus === 'error' && lastTranslatorStatus !== 'error') {
      const detail = status?.error?.message
      announceAssertive(
        detail
          ? `${t('translator_model_download_failed')}: ${detail}`
          : t('translator_model_download_failed'),
      )
    }
  }
  lastTranslatorStatus = currentStatus
}, { deep: true })

// 自动清洗开关打开时，立即清洗当前已有文本
watch(autoCleanPdf, (val) => {
  if (val && sourceText.value) {
    sourceText.value = cleanPdfText(sourceText.value)
  }
})

function handleSwapLanguages() {
  let curSource = sourceLanguage.value === 'auto'
    ? (realSourceLanguage.value || 'zh-Hans')
    : sourceLanguage.value
  let curTarget = targetLanguage.value === 'auto'
    ? (realTargetLanguage.value || 'en')
    : targetLanguage.value

  if (curSource.startsWith('zh')) {
    curSource = 'zh-Hans'
  }
  if (curTarget.startsWith('zh')) {
    curTarget = 'zh-Hans'
  }

  sourceLanguage.value = curTarget
  targetLanguage.value = curSource
}

function handleSwapContent() {
  const currentResult = replacedTranslationResult.value
  if (!currentResult) {
    return
  }
  sourceText.value = currentResult
}

function handleCleanPdf() {
  if (!sourceText.value) {
    return
  }
  sourceText.value = cleanPdfText(sourceText.value)
}

function handleClear() {
  sourceText.value = ''
}

function handlePasteEvent(e: ClipboardEvent) {
  if (!autoCleanPdf.value) {
    return
  }
  const pastedText = e.clipboardData?.getData('text')
  if (!pastedText) {
    return
  }
  e.preventDefault()
  sourceText.value = cleanPdfText(pastedText)
}

async function handlePaste() {
  try {
    const clip = await navigator.clipboard.readText()
    if (clip) {
      sourceText.value = autoCleanPdf.value ? cleanPdfText(clip) : clip
    }
  }
  catch (e) {
    console.error('Failed to read clipboard:', e)
  }
}

function handleHistorySelect(item: HistoryItem) {
  sourceText.value = item.sourceText
}

function handleApplyGrammar(corrected: string) {
  if (!corrected) {
    return
  }
  sourceText.value = corrected
}
</script>

<template>
  <div class="mx-auto mt-2 flex flex-col gap-4 max-w-1280px">
    <div class="h-8px md:h-16px" />
    <div v-if="!isTranslatorSupported && !isCurrentGrammar" role="alert" class="error-container f-ring">
      {{ t('browser_not_support') }}
    </div>
    <template v-else>
      <div
        id="workspace-tabpanel"
        role="tabpanel"
        :aria-labelledby="activeTab === 'grammar' ? 'tab-grammar' : 'tab-translate'"
        class="translator-grid"
      >
        <!-- 输入语言面板（原文 / 编辑区） -->
        <section
          class="panel-card panel-source"
          :aria-label="t('source_language_label')"
        >
          <div class="panel-header panel-header-source">
            <SourceSelect class="flex-shrink min-w-0" />

            <div class="ms-auto flex items-center gap-1.5 flex-shrink-0">
              <ModeSelect v-if="!isCurrentGrammar" class="flex-shrink min-w-0" />
              <DouButton
                small
                :title="t('history')"
                :aria-label="t('history')"
                class="flex items-center gap-1 text-xs py-1.5 px-2.5"
                @click="historyOpen = true"
              >
                <div class="i-mingcute-history-line text-base" aria-hidden="true" />
                <span class="hidden sm:inline">{{ t('history') }}</span>
              </DouButton>
            </div>
          </div>

          <label for="source-text-input" class="visually-hidden">
            {{ t('source_text_label') }}
          </label>
          <textarea
            id="source-text-input"
            ref="textarea"
            v-model="sourceText"
            :disabled="disabledTextarea && !isCurrentGrammar"
            name="input"
            rows="3"
            :placeholder="isCurrentGrammar ? t('grammar_input_placeholder') : t('input_placeholder')"
            class="source-textarea"
            @paste="handlePasteEvent"
          />

          <div class="panel-footer">
            <div class="flex items-center gap-2 flex-wrap">
              <!-- 清洗 PDF 换行 -->
              <DouButton
                v-if="sourceText && !autoCleanPdf"
                small
                :title="t('clean_pdf_title')"
                class="flex items-center gap-1 text-xs py-1 px-2 text-amber-700 dark:text-amber-400"
                @click="handleCleanPdf"
              >
                <div class="i-mingcute-broom-line text-sm" aria-hidden="true" />
                <span>{{ t('clean_pdf') }}</span>
              </DouButton>

              <!-- 自动清洗开关 -->
              <label class="flex items-center gap-1.5 text-xs select-none cursor-pointer text-dark-500/80 dark:text-light-500/80 hover:opacity-100 transition py-1 px-1.5 rounded-md hover:bg-dark-500/5 dark:hover:bg-light-300/5">
                <input
                  v-model="autoCleanPdf"
                  type="checkbox"
                  class="cursor-pointer accent-amber-600 w-3.5 h-3.5 rounded"
                >
                <span>{{ t('auto_clean_pdf') }}</span>
              </label>

              <!-- 清空输入 -->
              <DouButton
                v-if="sourceText"
                small
                :title="t('clear_input')"
                class="flex items-center gap-1 text-xs py-1 px-2 text-red-600! dark:text-red-400! hover:bg-red-500/10!"
                @click="handleClear"
              >
                <div class="i-mingcute-close-line text-sm" aria-hidden="true" />
                <span>{{ t('clear_input') }}</span>
              </DouButton>

              <!-- 粘贴剪贴板 -->
              <DouButton
                v-else
                small
                :title="t('paste')"
                class="flex items-center gap-1 text-xs py-1 px-2 opacity-80"
                @click="handlePaste"
              >
                <div class="i-mingcute-clipboard-line text-sm" aria-hidden="true" />
                <span>{{ t('paste') }}</span>
              </DouButton>
            </div>

            <div class="flex items-center gap-2 flex-shrink-0">
              <SpeechButton :text="sourceText" :lang="realSourceLanguage" />
              <CopyButton :text="sourceText" />
            </div>
          </div>
        </section>

        <!-- 中间流向衔接与互换控制（无遮挡，桌面端竖排 / 移动端横排） -->
        <div class="panel-connector">
          <div class="connector-top">
            <DouButton
              v-if="supportMoreLanguages && !isCurrentGrammar"
              small
              :title="t('swap_languages')"
              :aria-label="t('swap_languages')"
              class="connector-circle-btn"
              @click="handleSwapLanguages"
            >
              <div class="i-mingcute-transfer-line text-base" aria-hidden="true" />
            </DouButton>
            <div v-else class="flow-indicator" aria-hidden="true">
              <div class="hidden md:block i-mingcute-arrow-right-line text-base rtl:rotate-180" />
              <div class="block md:hidden i-mingcute-arrow-down-line text-base" />
            </div>
          </div>

          <div class="connector-mid">
            <!-- 桌面端文本互换按钮 -->
            <DouButton
              :disabled="!replacedTranslationResult"
              :title="t('swap_content')"
              :aria-label="t('swap_content')"
              class="connector-circle-btn connector-swap-desktop"
              @click="handleSwapContent"
            >
              <div class="i-mingcute-transfer-line text-base" aria-hidden="true" />
            </DouButton>

            <!-- 移动端文本互换按钮 -->
            <DouButton
              :disabled="!replacedTranslationResult"
              small
              :title="t('swap_content')"
              class="connector-swap-mobile rounded-full! py-1! px-3! items-center gap-1.5 text-xs"
              @click="handleSwapContent"
            >
              <div class="i-mingcute-transfer-line rotate-90 text-sm" aria-hidden="true" />
              <span>{{ t('swap_content') }}</span>
            </DouButton>
          </div>
        </div>

        <!-- 目标语言面板（译文 / 词典 / 语法和润色输出区） -->
        <section
          class="panel-card panel-target"
          :aria-label="isCurrentGrammar ? t('tab_grammar') : t('target_language_label')"
        >
          <div class="panel-header panel-header-target">
            <!-- 语法和润色标签页：高辨识度滑动开关（明确区分开启/关闭） -->
            <div
              v-if="isCurrentGrammar"
              class="grammar-switch-group"
              role="group"
              :aria-label="t('grammar_options_label')"
            >
              <button
                type="button"
                role="switch"
                class="grammar-switch grammar-switch-err"
                :class="{ 'is-on': grammarCheckErrors }"
                :aria-checked="grammarCheckErrors"
                :title="t('grammar_toggle_errors_tip')"
                @click="toggleGrammarErrors"
              >
                <span class="switch-label">{{ t('grammar_toggle_errors') }}</span>
                <span class="switch-track" aria-hidden="true">
                  <span class="switch-thumb" />
                </span>
                <span class="switch-state">{{ grammarCheckErrors ? t('switch_on') : t('switch_off') }}</span>
              </button>

              <button
                type="button"
                role="switch"
                class="grammar-switch grammar-switch-idiom"
                :class="{ 'is-on': grammarCheckIdiomatic }"
                :aria-checked="grammarCheckIdiomatic"
                :title="t('grammar_toggle_idiomatic_tip')"
                @click="toggleGrammarIdiomatic"
              >
                <span class="switch-label">{{ t('grammar_toggle_idiomatic') }}</span>
                <span class="switch-track" aria-hidden="true">
                  <span class="switch-thumb" />
                </span>
                <span class="switch-state">{{ grammarCheckIdiomatic ? t('switch_on') : t('switch_off') }}</span>
              </button>
            </div>
            <!-- 翻译标签页：展示目标语言选择器 -->
            <TargetSelect v-else class="flex-shrink min-w-0" />

            <div class="ms-auto flex items-center gap-2 flex-shrink-0">
              <h2
                v-if="!isCurrentGrammar"
                class="result-mode-badge"
                :class="{ 'is-dictionary': isCurrentDictionary }"
              >
                {{ isCurrentDictionary ? `📖 ${t('dictionary_analysis')}` : t('translate_result') }}
              </h2>
              <div
                v-if="isTranslating"
                class="i-mingcute-loading-3-line animate-spin text-base"
                style="color: var(--target-accent)"
                aria-hidden="true"
              />
              <span v-else-if="translateResult?.duration" class="duration-chip">
                {{ translateResult?.duration?.toFixed(2) }} ms
              </span>
            </div>
          </div>

          <div class="target-body">
            <!-- 语法和润色标签页：三段式结构化结果 -->
            <template v-if="isCurrentGrammar">
              <div
                v-if="translateResult?.error"
                role="alert"
                class="text-red-700 p-3 rounded-xl bg-red-600/10 dark:text-red-400 lh-[normal] text-base"
              >
                {{ translateResult?.error?.message }}
              </div>
              <GrammarResult
                v-else
                :result="grammarResult"
                :check-grammar="grammarCheckErrors"
                :check-idiomatic="grammarCheckIdiomatic"
                :ignored-entries="ignoredGrammarEntries"
                @apply="handleApplyGrammar"
                @accept-issue="acceptSingleGrammarIssue"
                @ignore-issue="ignoreGrammarIssue"
                @restore-ignored="restoreIgnoredGrammarEntry"
                @clear-ignored="clearIgnoredGrammarEntries"
              />
            </template>

            <template v-else>
              <div
                v-if="supportMoreLanguages && languageDetectionList?.length && sourceLanguage === 'auto'"
                class="status-card flex flex-col gap-2 select-none items-start justify-center"
              >
                <h3 class="text-xs font-medium opacity-80">
                  {{ t('language_detection_confidence') }}
                </h3>
                <div class="flex overflow-y-auto gap-1.5 min-w-100% w-0 flex-grow">
                  <div
                    v-for="item in languageDetectionList" :key="item.detectedLanguage"
                    class="confidence-pill"
                  >
                    <p class="whitespace-nowrap">
                      {{ displayName.getLabel(item.detectedLanguage) }}
                    </p>
                    <p class="whitespace-nowrap confidence-value">
                      {{ (item.confidence * 100).toPrecision(4) }}%
                    </p>
                  </div>
                </div>
              </div>
              <div
                v-if="!isLanguageDetectorSupported || languageDetectorStatus?.status === 'downloading' || languageDetectorStatus?.status === 'error'"
                class="status-card flex flex-col gap-2 select-none items-center justify-center"
              >
                <template v-if="!isLanguageDetectorSupported">
                  <div role="alert">
                    {{ t('browser_not_support_language_detection') }}
                  </div>
                </template>
                <template v-else-if="languageDetectorStatus?.status === 'downloading'">
                  <div class="flex flex-col gap-4 items-center">
                    <div class="flex gap-2 items-center">
                      <div class="i-mingcute-loading-3-line animate-spin text-lg" aria-hidden="true" />
                      {{ t('language_detection_model_downloading') }} ({{ ((languageDetectorStatus?.progress || 0) * 100).toFixed(2) }}%)
                    </div>
                    <DouProgress
                      :progress="(languageDetectorStatus?.progress || 0) * 100"
                      :label="t('language_detection_model_downloading')"
                    />
                  </div>
                </template>
                <template v-else-if="languageDetectorStatus?.status === 'error'">
                  <div role="alert" class="flex flex-col gap-4 items-center">
                    <div class="flex gap-2 items-center">
                      <div class="i-mingcute-warning-line text-lg" aria-hidden="true" />
                      {{ t('language_detection_model_download_failed') }}
                    </div>
                    {{ languageDetectorStatus?.error?.message }}
                  </div>
                </template>
              </div>
              <div
                v-if="translatorStatus?.status === 'downloading' || translatorStatus?.status === 'error'"
                class="status-card flex flex-col gap-2 select-none items-center justify-center"
              >
                <template v-if="translatorStatus?.status === 'downloading'">
                  <div class="flex flex-col gap-4 items-center">
                    <div>
                      {{ displayName.getLabel(translatorStatus?.sourceLanguage) }} -> {{
                        displayName.getLabel(translatorStatus?.targetLanguage)
                      }}
                    </div>
                    <div class="flex gap-2 items-center">
                      <div class="i-mingcute-loading-3-line animate-spin text-lg" aria-hidden="true" />
                      {{
                        translatorStatus?.noNeedToDownload ? t('translator_model_loading') : t('translator_model_downloading') }}
                      <template v-if="!translatorStatus?.noNeedToDownload">
                        ({{ ((translatorStatus?.progress || 0) * 100).toFixed(2) }}%)
                      </template>
                    </div>
                    <DouProgress
                      v-if="!translatorStatus?.noNeedToDownload"
                      :progress="(translatorStatus?.progress || 0) * 100"
                      :label="t('translator_model_downloading')"
                    />
                  </div>
                </template>
                <template v-else-if="translatorStatus?.status === 'error'">
                  <div role="alert" class="flex flex-col gap-4 items-center">
                    <div class="flex gap-2 items-center">
                      <div class="i-mingcute-warning-line text-lg" aria-hidden="true" />
                      {{ t('translator_model_download_failed') }}
                    </div>
                    {{ translatorStatus?.error?.message }}
                  </div>
                </template>
              </div>
              <template v-else>
                <div
                  v-if="translateResult?.error"
                  role="alert"
                  class="text-red-700 p-3 rounded-xl bg-red-600/10 dark:text-red-400 lh-[normal] text-base"
                >
                  {{ translateResult?.error?.message }}
                </div>
                <template v-else>
                  <!-- 词典模式下支持渲染结构化 Markdown -->
                  <div
                    v-if="isCurrentDictionary"
                    class="markdown-output text-base leading-relaxed select-text flex-grow"
                    v-html="renderedMarkdown || '...'"
                  />
                  <!-- 普通翻译模式下保留原生纯文本排版 -->
                  <div
                    v-else
                    class="target-plain-output whitespace-pre-wrap text-justify select-text flex-grow"
                    :class="{ 'is-placeholder': !replacedTranslationResult }"
                  >
                    {{ replacedTranslationResult || '...' }}
                  </div>
                </template>
              </template>
            </template>
          </div>

          <div
            v-if="(isCurrentGrammar || !(translatorStatus?.status === 'downloading' || translatorStatus?.status === 'error')) && !translateResult?.error"
            class="panel-footer"
            :class="{ 'panel-footer-end': isCurrentGrammar || !replacedTranslationResult || isCurrentDictionary }"
          >
            <DouButton
              v-if="!isCurrentGrammar && !isCurrentDictionary && replacedTranslationResult"
              small
              :title="t('send_result_to_grammar_tip')"
              class="polish-shortcut-btn"
              @click="sendToGrammarTab(replacedTranslationResult)"
            >
              <span class="i-mingcute-sparkles-2-line text-sm" aria-hidden="true" />
              <span>{{ t('send_result_to_grammar') }}</span>
            </DouButton>
            <div class="flex items-center gap-2">
              <SpeechButton
                :text="replacedTranslationResult"
                :lang="isCurrentGrammar ? realSourceLanguage : realTargetLanguage"
              />
              <CopyButton :text="replacedTranslationResult" />
            </div>
          </div>
        </section>
      </div>
    </template>
    <HistoryDrawer v-model:open="historyOpen" @select="handleHistorySelect" />
  </div>
</template>

<style scoped lang="scss">
.polish-shortcut-btn {
  --uno: flex items-center gap-1 text-xs py-1 px-2.5 font-medium;
  color: var(--target-accent-text);
  border-color: var(--target-accent-border);
  background-color: var(--target-accent-soft) !important;
}

.translator-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0.75rem;
  align-items: stretch;

  @media (min-width: 768px) {
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    gap: 0.625rem;
  }
}

.f-ring {
  --uno: shadow-xl shadow-dark-500/3 dark:shadow-light-500/3 border-1 border-dark-500/20 dark:border-light-300/20 rounded-2xl;
  --uno: bg-white/30 dark:bg-dark-700/30;
  --uno: backdrop-blur-md;
}

.panel-card {
  display: flex;
  flex-direction: column;
  min-inline-size: 0;
  min-block-size: 250px;
  max-block-size: 75dvh;
  border-radius: 1.125rem;
  corner-shape: squircle;
  overflow: hidden;
  backdrop-filter: blur(14px);
  transition: border-color 180ms ease, box-shadow 180ms ease, background-color 180ms ease;
}

.panel-source {
  background-color: var(--surface-source);
  border: 1px solid var(--border-source);
  box-shadow: var(--shadow-source);

  &:focus-within {
    border-color: var(--border-source-focus);
    box-shadow: var(--shadow-source-focus);
  }
}

.panel-target {
  background-color: var(--surface-target);
  border: 1px solid var(--border-target);
  box-shadow: var(--shadow-target);
}

.panel-header {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  min-inline-size: 0;
  padding-inline: 1rem;
  padding-block: 0.75rem;
  border-block-end: 1px solid var(--border-subtle);
}

.panel-header-source {
  background-color: var(--surface-source-header);
}

.panel-header-target {
  background-color: var(--surface-target-header);
  border-block-end-color: var(--border-target);
}

.source-textarea {
  --uno: w-full resize-none text-xl flex-grow min-h-0 text-justify bg-transparent;
  min-block-size: 132px;
  padding-inline: 1rem;
  padding-block: 0.875rem;
  line-height: 1.6;

  &:focus-visible {
    outline: 2px solid var(--focus-ring-color);
    outline-offset: -2px;
  }

  &::placeholder {
    color: var(--text-placeholder);
    opacity: 1;
  }
}

.target-body {
  display: flex;
  flex-direction: column;
  gap: 0.875rem;
  flex-grow: 1;
  min-block-size: 132px;
  overflow-y: auto;
  padding-inline: 1rem;
  padding-block: 0.875rem;
  font-size: 1.25rem;
  line-height: 1.6;
}

.target-plain-output {
  &.is-placeholder {
    color: var(--text-placeholder);
    --uno: select-none;
  }
}

.panel-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding-inline: 1rem;
  padding-block-start: 0.5rem;
  padding-block-end: 0.875rem;
}

.panel-footer-end {
  justify-content: flex-end;
}

.panel-connector {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  padding-block: 0.125rem;

  @media (min-width: 768px) {
    flex-direction: column;
    justify-content: flex-start;
    padding-block-start: 0.75rem;
    gap: 0;
  }
}

.connector-top {
  display: flex;
  align-items: center;
  justify-content: center;

  @media (min-width: 768px) {
    min-block-size: 34px;
  }
}

.connector-mid {
  display: flex;
  align-items: center;
  justify-content: center;

  @media (min-width: 768px) {
    flex-grow: 1;
  }
}

.flow-indicator {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  inline-size: 2rem;
  block-size: 2rem;
  border-radius: 9999px;
  background-color: var(--target-accent-soft);
  border: 1px solid var(--target-accent-border);
  color: var(--target-accent-text);
}

.connector-circle-btn {
  border-radius: 9999px !important;
  inline-size: 2.25rem;
  block-size: 2.25rem;
  padding: 0 !important;
  display: flex;
  align-items: center;
  justify-content: center;
}

.connector-swap-desktop {
  display: none;

  @media (min-width: 768px) {
    display: flex;
  }
}

.connector-swap-mobile {
  display: inline-flex;

  @media (min-width: 768px) {
    display: none;
  }
}

.grammar-switch-group {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
}

.grammar-switch {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  min-block-size: 36px;
  padding-inline: 0.65rem;
  padding-block: 0.3rem;
  border-radius: 0.7rem;
  corner-shape: squircle;
  font-size: 0.8rem;
  font-weight: 600;
  cursor: pointer;
  user-select: none;
  border: 1.5px dashed var(--border-subtle);
  background-color: transparent;
  opacity: 0.62;
  transition: background-color 160ms ease, border-color 160ms ease, color 160ms ease, opacity 160ms ease, box-shadow 160ms ease;

  &:hover {
    opacity: 0.92;
  }

  &:focus-visible {
    outline: 2px solid var(--focus-ring-color);
    outline-offset: 2px;
  }

  .switch-track {
    position: relative;
    display: inline-flex;
    align-items: center;
    inline-size: 2rem;
    block-size: 1.15rem;
    padding: 0.125rem;
    border-radius: 9999px;
    background-color: color-mix(in oklab, currentColor 24%, transparent);
    flex-shrink: 0;
    transition: background-color 160ms ease;
  }

  .switch-thumb {
    inline-size: 0.9rem;
    block-size: 0.9rem;
    border-radius: 9999px;
    background-color: #ffffff;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.28);
    transform: translateX(0);

    @media (prefers-reduced-motion: no-preference) {
      transition: transform 160ms cubic-bezier(0.22, 1, 0.36, 1);
    }
  }

  .switch-state {
    font-size: 0.68rem;
    font-weight: 700;
    letter-spacing: 0.02em;
    min-inline-size: 1.1rem;
    text-align: center;
    opacity: 0.8;
  }

  &.is-on {
    opacity: 1;
    border-style: solid;
    box-shadow: 0 2px 8px -4px rgba(0, 0, 0, 0.16);

    .switch-thumb {
      transform: translateX(0.85rem);
    }

    &:dir(rtl) .switch-thumb {
      transform: translateX(-0.85rem);
    }

    .switch-state {
      opacity: 1;
    }
  }

  &.grammar-switch-err.is-on {
    background-color: var(--grammar-err-soft);
    border-color: var(--grammar-err-border);
    color: var(--grammar-err-accent);

    .switch-track {
      background-color: var(--grammar-err-accent);
    }
  }

  &.grammar-switch-idiom.is-on {
    background-color: var(--idiom-soft);
    border-color: var(--idiom-border);
    color: var(--idiom-accent);

    .switch-track {
      background-color: var(--idiom-accent);
    }
  }

  @media (pointer: coarse) {
    min-block-size: 42px;
  }
}

.result-mode-badge {
  --uno: select-none text-xs font-medium px-2.5 py-1 rounded-full whitespace-nowrap;
  background-color: color-mix(in oklab, currentColor 8%, transparent);
  opacity: 0.78;

  &.is-dictionary {
    opacity: 1;
    background-color: var(--target-accent-soft);
    color: var(--target-accent-text);
    border: 1px solid var(--target-accent-border);
  }
}

.duration-chip {
  --uno: text-xs font-mono whitespace-nowrap select-none;
  color: var(--text-muted);
}

.status-card {
  --uno: lh-[normal] text-sm p-3 rounded-xl;
  background-color: color-mix(in oklab, var(--surface-target) 70%, transparent);
  border: 1px solid var(--border-subtle);
}

.confidence-pill {
  --uno: lh-[normal] text-xs px-2 py-1 flex flex-col rounded-lg;
  border: 1px solid var(--border-subtle);
}

.confidence-value {
  color: var(--text-muted);
}

.error-container {
  --uno: flex items-center justify-center rounded-xl text-sm md:text-lg py-4 px-6 mx-auto;
  --uno: select-none;
}

:deep(.markdown-output) {
  --uno: w-full leading-relaxed;

  code {
    --uno: font-mono text-xs px-1.5 py-0.5 rounded bg-dark-500/10 dark:bg-light-300/10 text-teal-700 dark:text-teal-300 font-medium select-all;
  }

  strong {
    --uno: font-semibold;
  }

  blockquote {
    --uno: border-s-3 border-teal-500/50 ps-3 my-1.5 opacity-85 italic;
  }
}

@media (forced-colors: active) {
  .panel-source,
  .panel-target,
  .workspace-tablist,
  .workspace-tab.is-active {
    border: 1px solid CanvasText;
  }

  .panel-source:focus-within {
    outline: 2px solid Highlight;
    outline-offset: 2px;
  }

  .flow-indicator,
  .result-mode-badge,
  .grammar-switch,
  .grammar-switch .switch-track {
    border: 1px solid CanvasText;
  }

  .grammar-switch.is-on .switch-track {
    background-color: Highlight;
  }
}
</style>
