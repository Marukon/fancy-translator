<script setup lang="ts">
import type { GrammarAnalysisResult } from '@/utils/grammar.util'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import DouButton from '@/components/base/DouButton.vue'

const props = defineProps<{
  result?: GrammarAnalysisResult
  checkGrammar: boolean
  checkIdiomatic: boolean
}>()

const emit = defineEmits<{
  apply: [text: string]
}>()

const { t } = useI18n()

const grammarCount = computed(() =>
  props.result?.issues.filter(item => item.category === 'grammar').length || 0,
)

const idiomaticCount = computed(() =>
  props.result?.issues.filter(item => item.category === 'idiomatic').length || 0,
)

const engineLabel = computed(() => {
  switch (props.result?.engine) {
    case 'browser-ai':
      return t('grammar_engine_ai')
    case 'proofreader':
      return t('grammar_engine_proofreader')
    case 'local-rules+backtranslate':
      return t('grammar_engine_rules_bt')
    default:
      return t('grammar_engine_rules')
  }
})
</script>

<template>
  <div v-if="!result || !result.originalText" class="grammar-empty">
    <div class="i-mingcute-file-check-line text-2xl opacity-50" aria-hidden="true" />
    <p class="text-sm opacity-70">
      {{ t('grammar_empty_hint') }}
    </p>
  </div>

  <div v-else class="grammar-sections">
    <!-- 第一段：修正后纯净全文 -->
    <div class="grammar-card grammar-card-clean">
      <div class="card-header">
        <div class="card-title-group">
          <span
            class="i-mingcute-check-circle-line text-base flex-shrink-0"
            style="color: var(--grammar-fix-accent)"
            aria-hidden="true"
          />
          <span class="card-title">
            {{ result.noIssues ? t('grammar_no_issues') : t('grammar_corrected_title') }}
          </span>
          <span v-if="grammarCount > 0" class="count-pill count-pill-grammar">
            {{ t('grammar_count_errors', { count: grammarCount }) }}
          </span>
          <span v-if="idiomaticCount > 0" class="count-pill count-pill-idiomatic">
            {{ t('grammar_count_idiomatic', { count: idiomaticCount }) }}
          </span>
        </div>

        <DouButton
          v-if="!result.noIssues"
          small
          :title="t('grammar_apply_tip')"
          class="apply-btn"
          @click="emit('apply', result.correctedText)"
        >
          <span class="i-mingcute-arrow-left-line text-sm rtl:rotate-180" aria-hidden="true" />
          <span>{{ t('grammar_apply') }}</span>
        </DouButton>
      </div>

      <div class="corrected-text whitespace-pre-wrap select-text">
        {{ result.correctedText }}
      </div>
    </div>

    <!-- 第二段：行内高亮 Diff 对比 -->
    <div v-if="!result.noIssues && result.diffSegments.length > 0" class="grammar-card grammar-card-diff">
      <div class="card-header">
        <div class="card-title-group">
          <span class="i-mingcute-edit-3-line text-base opacity-75 flex-shrink-0" aria-hidden="true" />
          <span class="card-title">{{ t('grammar_diff_title') }}</span>
        </div>

        <div class="diff-legend" aria-hidden="true">
          <span v-if="checkGrammar" class="legend-item">
            <span class="legend-dot legend-dot-grammar" />
            <span>{{ t('grammar_tag_error') }}</span>
          </span>
          <span v-if="checkIdiomatic" class="legend-item">
            <span class="legend-dot legend-dot-idiomatic" />
            <span>{{ t('grammar_tag_idiomatic') }}</span>
          </span>
        </div>
      </div>

      <p class="diff-paragraph whitespace-pre-wrap select-text">
        <template v-for="(seg, idx) in result.diffSegments" :key="idx">
          <span v-if="seg.type === 'equal'">{{ seg.text }}</span>
          <del
            v-else-if="seg.type === 'delete'"
            class="diff-del"
            :class="seg.category === 'idiomatic' ? 'diff-del-idiomatic' : 'diff-del-grammar'"
          >{{ seg.text }}</del>
          <ins
            v-else
            class="diff-ins"
            :class="seg.category === 'idiomatic' ? 'diff-ins-idiomatic' : 'diff-ins-grammar'"
          >{{ seg.text }}</ins>
        </template>
      </p>
    </div>

    <!-- 第三段：逐条原因解析卡片（原生 <details> 手风琴） -->
    <details v-if="result.issues.length > 0" class="grammar-card grammar-issues-accordion" open>
      <summary class="accordion-summary">
        <span class="summary-chevron i-mingcute-down-line" aria-hidden="true" />
        <span class="card-title">
          {{ t('grammar_issues_title', { count: result.issues.length }) }}
        </span>
      </summary>

      <div class="issues-list">
        <div
          v-for="issue in result.issues"
          :key="issue.id"
          class="issue-item"
          :class="issue.category === 'idiomatic' ? 'issue-idiomatic' : 'issue-grammar'"
        >
          <div class="issue-top">
            <span
              class="issue-badge"
              :class="issue.category === 'idiomatic' ? 'badge-idiomatic' : 'badge-grammar'"
            >
              <span
                :class="issue.category === 'idiomatic' ? 'i-mingcute-sparkles-line' : 'i-mingcute-alert-line'"
                class="text-xs"
                aria-hidden="true"
              />
              <span>{{ issue.category === 'idiomatic' ? t('grammar_tag_idiomatic') : t('grammar_tag_error') }}</span>
            </span>

            <div class="issue-change select-text">
              <del v-if="issue.original" class="issue-orig">{{ issue.original }}</del>
              <span v-if="issue.original && issue.suggestion" class="issue-arrow" aria-hidden="true">→</span>
              <ins v-if="issue.suggestion" class="issue-sugg">{{ issue.suggestion }}</ins>
            </div>
          </div>

          <p class="issue-reason">
            {{ issue.reason }}
          </p>
        </div>
      </div>
    </details>

    <!-- 本地引擎来源提示 -->
    <div class="engine-meta select-none">
      <span class="i-mingcute-bulb-line text-xs flex-shrink-0" aria-hidden="true" />
      <span>{{ t('grammar_engine_prefix') }}：{{ engineLabel }}</span>
    </div>
  </div>
</template>

<style scoped lang="scss">
.grammar-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  min-block-size: 132px;
  text-align: center;
  padding-inline: 1rem;
  user-select: none;
}

.grammar-sections {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  font-size: 1rem;
}

.grammar-card {
  border-radius: 0.875rem;
  corner-shape: squircle;
  border: 1px solid var(--border-subtle);
  background-color: color-mix(in oklab, var(--surface-source) 72%, transparent);
  padding-inline: 0.875rem;
  padding-block: 0.75rem;
}

.grammar-card-clean {
  border-color: var(--grammar-fix-border);
  background-color: color-mix(in oklab, var(--grammar-fix-soft) 45%, var(--surface-source));
}

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  flex-wrap: wrap;
  margin-block-end: 0.5rem;
}

.card-title-group {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  flex-wrap: wrap;
}

.card-title {
  font-size: 0.8125rem;
  font-weight: 600;
  letter-spacing: 0.01em;
}

.count-pill {
  font-size: 0.7rem;
  font-weight: 600;
  padding-inline: 0.45rem;
  padding-block: 0.1rem;
  border-radius: 9999px;
}

.count-pill-grammar {
  background-color: var(--grammar-err-soft);
  color: var(--grammar-err-accent);
  border: 1px solid var(--grammar-err-border);
}

.count-pill-idiomatic {
  background-color: var(--idiom-soft);
  color: var(--idiom-accent);
  border: 1px solid var(--idiom-border);
}

.apply-btn {
  --uno: flex items-center gap-1 text-xs py-1 px-2.5 font-medium;
  color: var(--grammar-fix-accent);
  border-color: var(--grammar-fix-border);
}

.corrected-text {
  font-size: 1.125rem;
  line-height: 1.65;
  word-break: break-word;
}

.diff-legend {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  font-size: 0.72rem;
  opacity: 0.8;
}

.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
}

.legend-dot {
  inline-size: 0.5rem;
  block-size: 0.5rem;
  border-radius: 9999px;
}

.legend-dot-grammar {
  background-color: var(--grammar-err-accent);
}

.legend-dot-idiomatic {
  background-color: var(--idiom-accent);
}

.diff-paragraph {
  font-size: 1rem;
  line-height: 1.75;
  word-break: break-word;
}

.diff-del {
  text-decoration: line-through;
  text-decoration-thickness: 1.5px;
  padding-inline: 0.2rem;
  border-radius: 0.25rem;
  margin-inline: 0.05rem;
}

.diff-del-grammar {
  background-color: var(--grammar-err-soft);
  color: var(--grammar-err-accent);
}

.diff-del-idiomatic {
  background-color: var(--idiom-soft);
  color: var(--idiom-accent);
  opacity: 0.85;
}

.diff-ins {
  text-decoration: underline;
  text-underline-offset: 3px;
  text-decoration-thickness: 1.5px;
  font-weight: 500;
  padding-inline: 0.25rem;
  border-radius: 0.25rem;
  margin-inline: 0.05rem;
}

.diff-ins-grammar {
  background-color: var(--grammar-fix-soft);
  color: var(--grammar-fix-accent);
  text-decoration-style: solid;
}

.diff-ins-idiomatic {
  background-color: var(--idiom-soft);
  color: var(--idiom-accent);
  text-decoration-style: dotted;
}

.grammar-issues-accordion {
  padding-block: 0.625rem;

  &::details-content {
    interpolate-size: allow-keywords;
    overflow: clip;
    contain: layout;
  }

  &:not([open])::details-content {
    block-size: 0;
  }

  @media (prefers-reduced-motion: no-preference) {
    &::details-content {
      transition: block-size 0.22s ease, content-visibility 0.22s ease;
      transition-behavior: allow-discrete;
    }
  }
}

.accordion-summary {
  list-style: none;
  display: flex;
  align-items: center;
  gap: 0.4rem;
  cursor: pointer;
  user-select: none;
  border-radius: 0.5rem;
  padding-block: 0.15rem;

  &::-webkit-details-marker {
    display: none;
  }

  &:focus-visible {
    outline: 2px solid var(--focus-ring-color);
    outline-offset: 2px;
  }
}

.summary-chevron {
  font-size: 0.9rem;
  flex-shrink: 0;
  rotate: -90deg;

  @media (prefers-reduced-motion: no-preference) {
    transition: rotate 0.18s ease;
  }
}

.accordion-summary:dir(rtl) .summary-chevron {
  rotate: 90deg;
}

.grammar-issues-accordion[open] > .accordion-summary .summary-chevron {
  rotate: 0deg;
}

.issues-list {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding-block-start: 0.625rem;
}

.issue-item {
  border-radius: 0.625rem;
  padding-inline: 0.75rem;
  padding-block: 0.55rem;
  border-inline-start: 3px solid var(--grammar-err-accent);
  background-color: color-mix(in oklab, var(--surface-target) 65%, transparent);
  border-block: 1px solid var(--border-subtle);
  border-inline-end: 1px solid var(--border-subtle);
}

.issue-idiomatic {
  border-inline-start-color: var(--idiom-accent);
}

.issue-top {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
  margin-block-end: 0.3rem;
}

.issue-badge {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  font-size: 0.7rem;
  font-weight: 600;
  padding-inline: 0.45rem;
  padding-block: 0.12rem;
  border-radius: 9999px;
  flex-shrink: 0;
}

.badge-grammar {
  background-color: var(--grammar-err-soft);
  color: var(--grammar-err-accent);
  border: 1px solid var(--grammar-err-border);
}

.badge-idiomatic {
  background-color: var(--idiom-soft);
  color: var(--idiom-accent);
  border: 1px solid var(--idiom-border);
}

.issue-change {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  flex-wrap: wrap;
  font-size: 0.875rem;
  line-height: 1.4;
}

.issue-orig {
  text-decoration: line-through;
  color: var(--grammar-err-accent);
  opacity: 0.9;
}

.issue-idiomatic .issue-orig {
  color: var(--idiom-accent);
}

.issue-arrow {
  opacity: 0.5;
  font-size: 0.75rem;
}

.issue-sugg {
  text-decoration: none;
  font-weight: 600;
  color: var(--grammar-fix-accent);
}

.issue-idiomatic .issue-sugg {
  color: var(--idiom-accent);
}

.issue-reason {
  font-size: 0.8125rem;
  line-height: 1.5;
  opacity: 0.84;
}

.engine-meta {
  display: flex;
  align-items: center;
  gap: 0.3rem;
  font-size: 0.72rem;
  opacity: 0.58;
  padding-inline-start: 0.25rem;
}

@media (forced-colors: active) {
  .grammar-card,
  .issue-item,
  .count-pill,
  .issue-badge {
    border: 1px solid CanvasText;
  }

  .diff-del {
    text-decoration: line-through;
  }

  .diff-ins {
    text-decoration: underline;
  }
}
</style>
