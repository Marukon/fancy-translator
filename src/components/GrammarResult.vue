<script setup lang="ts">
import type { IgnoredGrammarEntry } from '@/utils/grammar-ignore.util'
import type { DiffSegment, GrammarAnalysisResult, GrammarIssue } from '@/utils/grammar.util'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import DouButton from '@/components/base/DouButton.vue'
import { computeWordDiff } from '@/utils/grammar.util'

const props = defineProps<{
  result?: GrammarAnalysisResult
  checkGrammar: boolean
  checkIdiomatic: boolean
  ignoredEntries?: IgnoredGrammarEntry[]
}>()

const emit = defineEmits<{
  apply: [text: string]
  acceptIssue: [issue: GrammarIssue]
  ignoreIssue: [issue: GrammarIssue]
  restoreIgnored: [key: string]
  clearIgnored: []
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
    case 'proofreader+idiomatic':
      return t('grammar_engine_proofreader_idiomatic')
    case 'local-rules+harper':
      return t('grammar_engine_rules_harper')
    case 'local-rules+backtranslate':
      return t('grammar_engine_rules_bt')
    case 'local-rules+harper+backtranslate':
      return t('grammar_engine_rules_harper_bt')
    default:
      return t('grammar_engine_rules')
  }
})

// 便利贴浮层状态
const activeIssueId = ref<string | null>(null)
const activeTriggerEl = ref<HTMLElement | null>(null)
const noteRef = ref<HTMLElement | null>(null)
const noteCoords = ref<{ top: number, left: number, placement: 'bottom' | 'top', arrowLeft: number }>({
  top: 0,
  left: 0,
  placement: 'bottom',
  arrowLeft: 140,
})

const issuesList = computed(() => props.result?.issues || [])

const activeIssueIndex = computed(() => {
  if (!activeIssueId.value) {
    return -1
  }
  return issuesList.value.findIndex(item => item.id === activeIssueId.value)
})

const activeIssue = computed<GrammarIssue | null>(() => {
  if (activeIssueIndex.value < 0) {
    return null
  }
  return issuesList.value[activeIssueIndex.value] || null
})

watch(() => props.result, () => {
  closeNote(false)
})

/**
 * 纯 JS 计算单条修改建议的词级 Diff：未变动词保持正常文本，仅不同词画删除线/高亮
 */
function getIssueDiffSegments(issue: GrammarIssue): DiffSegment[] {
  if (!issue.original && !issue.suggestion) {
    return []
  }
  return computeWordDiff(issue.original || '', issue.suggestion || '', [issue])
}

function resolveIssueForSegment(seg: DiffSegment): GrammarIssue | null {
  if (seg.issueId) {
    const exact = issuesList.value.find(it => it.id === seg.issueId)
    if (exact) {
      return exact
    }
  }
  const needle = seg.text.trim().toLowerCase()
  if (needle) {
    const matched = issuesList.value.find(it =>
      it.original.toLowerCase().includes(needle) || it.suggestion.toLowerCase().includes(needle),
    )
    if (matched) {
      return matched
    }
  }
  return issuesList.value[0] || null
}

function positionNote(trigger: HTMLElement) {
  const rect = trigger.getBoundingClientRect()
  const viewportWidth = document.documentElement.clientWidth || window.innerWidth
  const viewportHeight = document.documentElement.clientHeight || window.innerHeight
  const padding = 12
  const noteWidth = Math.min(320, viewportWidth - padding * 2)
  const estimatedHeight = noteRef.value?.offsetHeight || 195
  const gap = 12

  const spaceBelow = viewportHeight - rect.bottom
  const placement: 'bottom' | 'top' = spaceBelow < estimatedHeight + gap && rect.top > estimatedHeight + gap
    ? 'top'
    : 'bottom'

  const anchorCenterX = rect.left + rect.width / 2
  const rawLeft = anchorCenterX - noteWidth / 2
  const clampedLeft = Math.max(padding, Math.min(rawLeft, viewportWidth - noteWidth - padding))
  const arrowLeft = Math.max(22, Math.min(anchorCenterX - clampedLeft, noteWidth - 22))

  const top = placement === 'bottom'
    ? Math.min(rect.bottom + gap, viewportHeight - estimatedHeight - padding)
    : Math.max(padding, rect.top - estimatedHeight - gap)

  noteCoords.value = { top, left: clampedLeft, placement, arrowLeft }
}

function focusNote() {
  const noteEl = noteRef.value
  if (!noteEl) {
    return
  }
  const firstInteractive = noteEl.querySelector<HTMLElement>(
    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
  )
  ;(firstInteractive || noteEl).focus({ preventScroll: true })
}

async function handleTokenClick(seg: DiffSegment, event: MouseEvent) {
  const issue = resolveIssueForSegment(seg)
  if (!issue) {
    return
  }
  const trigger = event.currentTarget as HTMLElement
  if (activeIssueId.value === issue.id && activeTriggerEl.value === trigger) {
    closeNote(false)
    return
  }
  activeIssueId.value = issue.id
  activeTriggerEl.value = trigger
  await nextTick()
  positionNote(trigger)
  focusNote()
}

function closeNote(restoreFocus = true) {
  const prevTrigger = activeTriggerEl.value
  activeIssueId.value = null
  activeTriggerEl.value = null
  if (restoreFocus && prevTrigger && document.contains(prevTrigger)) {
    prevTrigger.focus()
  }
}

async function stepNote(delta: number) {
  if (issuesList.value.length <= 1 || activeIssueIndex.value < 0) {
    return
  }
  const nextIdx = (activeIssueIndex.value + delta + issuesList.value.length) % issuesList.value.length
  const nextIssue = issuesList.value[nextIdx]
  if (!nextIssue) {
    return
  }
  activeIssueId.value = nextIssue.id
  await nextTick()
  const matchedBtn = document.querySelector<HTMLElement>(`.diff-token-btn[data-issue-id="${CSS.escape(nextIssue.id)}"]`)
  if (matchedBtn) {
    activeTriggerEl.value = matchedBtn
    matchedBtn.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    positionNote(matchedBtn)
  }
  else if (activeTriggerEl.value) {
    positionNote(activeTriggerEl.value)
  }
}

async function focusIssueFromCard(issue: GrammarIssue, event?: MouseEvent) {
  const fallbackTrigger = (event?.currentTarget as HTMLElement | null)
    || (document.activeElement instanceof HTMLElement ? document.activeElement : null)
  activeIssueId.value = issue.id
  await nextTick()
  const matchedBtn = document.querySelector<HTMLElement>(`.diff-token-btn[data-issue-id="${CSS.escape(issue.id)}"]`)
  if (matchedBtn) {
    activeTriggerEl.value = matchedBtn
    matchedBtn.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    positionNote(matchedBtn)
  }
  else if (fallbackTrigger) {
    activeTriggerEl.value = fallbackTrigger
    positionNote(fallbackTrigger)
  }
  focusNote()
}

function handleAcceptSingle(issue: GrammarIssue) {
  closeNote(false)
  emit('acceptIssue', issue)
}

function handleIgnoreSingle(issue: GrammarIssue) {
  closeNote(false)
  emit('ignoreIssue', issue)
}

function handleDocumentPointerDown(e: MouseEvent) {
  if (!activeIssueId.value) {
    return
  }
  const target = e.target as Node | null
  if (!target) {
    return
  }
  if (noteRef.value?.contains(target)) {
    return
  }
  if ((target as HTMLElement).closest?.('.diff-token-btn')) {
    return
  }
  closeNote(false)
}

function handleDocumentKeydown(e: KeyboardEvent) {
  if (!activeIssueId.value) {
    return
  }
  if (e.key === 'Escape') {
    e.preventDefault()
    closeNote(true)
  }
}

function handleViewportUpdate() {
  if (activeIssueId.value && activeTriggerEl.value && document.contains(activeTriggerEl.value)) {
    positionNote(activeTriggerEl.value)
  }
}

onMounted(() => {
  document.addEventListener('mousedown', handleDocumentPointerDown)
  document.addEventListener('keydown', handleDocumentKeydown)
  window.addEventListener('resize', handleViewportUpdate, { passive: true })
  window.addEventListener('scroll', handleViewportUpdate, { passive: true, capture: true })
})

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', handleDocumentPointerDown)
  document.removeEventListener('keydown', handleDocumentKeydown)
  window.removeEventListener('resize', handleViewportUpdate)
  window.removeEventListener('scroll', handleViewportUpdate, true)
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

    <!-- 第二段：行内高亮 Diff 对比（点击错误词或修正词弹出便利贴解析） -->
    <div v-if="!result.noIssues && result.diffSegments.length > 0" class="grammar-card grammar-card-diff">
      <div class="card-header">
        <div class="card-title-group">
          <span class="i-mingcute-edit-3-line text-base opacity-75 flex-shrink-0" aria-hidden="true" />
          <span class="card-title">{{ t('grammar_diff_title') }}</span>
          <span class="diff-click-hint">
            {{ t('grammar_click_note_hint') }}
          </span>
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
          <button
            v-else-if="seg.type === 'delete'"
            type="button"
            class="diff-token-btn"
            :class="[
              seg.category === 'idiomatic' ? 'token-idiomatic' : 'token-grammar',
              { 'is-selected': activeIssueId && seg.issueId === activeIssueId },
            ]"
            :data-issue-id="seg.issueId || ''"
            :aria-expanded="Boolean(activeIssueId && seg.issueId === activeIssueId)"
            :title="t('grammar_click_note_tip')"
            @click="handleTokenClick(seg, $event)"
          >
            <del
              class="diff-del"
              :class="seg.category === 'idiomatic' ? 'diff-del-idiomatic' : 'diff-del-grammar'"
            >{{ seg.text }}</del>
          </button>
          <button
            v-else
            type="button"
            class="diff-token-btn"
            :class="[
              seg.category === 'idiomatic' ? 'token-idiomatic' : 'token-grammar',
              { 'is-selected': activeIssueId && seg.issueId === activeIssueId },
            ]"
            :data-issue-id="seg.issueId || ''"
            :aria-expanded="Boolean(activeIssueId && seg.issueId === activeIssueId)"
            :title="t('grammar_click_note_tip')"
            @click="handleTokenClick(seg, $event)"
          >
            <ins
              class="diff-ins"
              :class="seg.category === 'idiomatic' ? 'diff-ins-idiomatic' : 'diff-ins-grammar'"
            >{{ seg.text }}</ins>
          </button>
        </template>
      </p>
    </div>

    <!-- 第三段：逐条原因解析卡片（原生 <details> 手风琴，每条同样走 JS 词级 Diff） -->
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
          :class="[
            issue.category === 'idiomatic' ? 'issue-idiomatic' : 'issue-grammar',
            { 'is-active': activeIssueId === issue.id },
          ]"
        >
          <button
            type="button"
            class="issue-select-btn"
            :aria-expanded="activeIssueId === issue.id"
            @click="focusIssueFromCard(issue, $event)"
          >
            <span class="issue-top">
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

              <span class="issue-change select-text">
                <template v-for="(seg, sIdx) in getIssueDiffSegments(issue)" :key="sIdx">
                  <span v-if="seg.type === 'equal'">{{ seg.text }}</span>
                  <del
                    v-else-if="seg.type === 'delete'"
                    class="diff-del"
                    :class="issue.category === 'idiomatic' ? 'diff-del-idiomatic' : 'diff-del-grammar'"
                  >{{ seg.text }}</del>
                  <ins
                    v-else
                    class="diff-ins"
                    :class="issue.category === 'idiomatic' ? 'diff-ins-idiomatic' : 'diff-ins-grammar'"
                  >{{ seg.text }}</ins>
                </template>
              </span>
            </span>

            <span class="issue-reason">
              {{ issue.reason }}
            </span>
          </button>

          <div class="issue-actions">
            <button
              type="button"
              class="issue-action-btn issue-action-accept"
              :title="t('grammar_accept_single_tip')"
              @click="handleAcceptSingle(issue)"
            >
              <span class="i-mingcute-check-line text-xs" aria-hidden="true" />
              <span>{{ t('grammar_accept_single') }}</span>
            </button>
            <button
              type="button"
              class="issue-action-btn issue-action-ignore"
              :title="t('grammar_ignore_single_tip')"
              @click="handleIgnoreSingle(issue)"
            >
              <span class="i-mingcute-eye-close-line text-xs" aria-hidden="true" />
              <span>{{ t('grammar_ignore_single') }}</span>
            </button>
          </div>
        </div>
      </div>
    </details>

    <!-- 本地已忽略建议管理（存储在 localStorage，可逐条恢复或全部清空） -->
    <details v-if="ignoredEntries && ignoredEntries.length > 0" class="grammar-card grammar-issues-accordion ignored-accordion">
      <summary class="accordion-summary">
        <span class="summary-chevron i-mingcute-down-line" aria-hidden="true" />
        <span class="card-title opacity-80">
          {{ t('grammar_ignored_title', { count: ignoredEntries.length }) }}
        </span>
      </summary>

      <div class="ignored-list">
        <div class="ignored-list-toolbar">
          <button
            type="button"
            class="ignored-clear-btn"
            @click="emit('clearIgnored')"
          >
            {{ t('grammar_ignored_clear') }}
          </button>
        </div>
        <div
          v-for="entry in ignoredEntries"
          :key="entry.key"
          class="ignored-item"
        >
          <span class="ignored-pair select-text">
            <del class="ignored-orig">{{ entry.original }}</del>
            <span class="opacity-50 mx-1">→</span>
            <span class="ignored-sugg">{{ entry.suggestion || '∅' }}</span>
          </span>
          <button
            type="button"
            class="ignored-restore-btn"
            @click="emit('restoreIgnored', entry.key)"
          >
            {{ t('grammar_ignored_restore') }}
          </button>
        </div>
      </div>
    </details>

    <!-- 本地引擎来源提示 -->
    <div class="engine-meta select-none">
      <span class="i-mingcute-bulb-line text-xs flex-shrink-0" aria-hidden="true" />
      <span>{{ t('grammar_engine_prefix') }}：{{ engineLabel }}</span>
    </div>
  </div>

  <!-- 便利贴样式原因解析浮层（点击错误词或修正词弹出） -->
  <Teleport to="body">
    <Transition name="sticky-pop">
      <div
        v-if="activeIssue"
        ref="noteRef"
        tabindex="-1"
        role="dialog"
        aria-modal="false"
        :aria-label="t('grammar_note_dialog_label')"
        class="sticky-note"
        :class="[
          activeIssue.category === 'idiomatic' ? 'sticky-note-idiomatic' : 'sticky-note-grammar',
          `placement-${noteCoords.placement}`,
        ]"
        :style="{
          'top': `${noteCoords.top}px`,
          'left': `${noteCoords.left}px`,
          '--arrow-left': `${noteCoords.arrowLeft}px`,
        }"
      >
        <!-- 顶部半透明纸胶带装饰 -->
        <span class="sticky-tape" aria-hidden="true" />
        <!-- 指向点击单词的小三角 -->
        <span class="sticky-arrow" aria-hidden="true" />

        <div class="sticky-header">
          <div class="sticky-title-group">
            <span
              class="issue-badge"
              :class="activeIssue.category === 'idiomatic' ? 'badge-idiomatic' : 'badge-grammar'"
            >
              <span
                :class="activeIssue.category === 'idiomatic' ? 'i-mingcute-sparkles-line' : 'i-mingcute-alert-line'"
                class="text-xs"
                aria-hidden="true"
              />
              <span>{{ activeIssue.category === 'idiomatic' ? t('grammar_tag_idiomatic') : t('grammar_tag_error') }}</span>
            </span>
            <span v-if="issuesList.length > 1" class="sticky-counter">
              {{ activeIssueIndex + 1 }} / {{ issuesList.length }}
            </span>
          </div>

          <button
            type="button"
            class="sticky-close-btn"
            :aria-label="t('reload_prompt.close')"
            :title="t('reload_prompt.close')"
            @click="closeNote(true)"
          >
            <span class="i-mingcute-close-line text-sm" aria-hidden="true" />
          </button>
        </div>

        <div class="sticky-diff-box select-text">
          <template v-for="(seg, nIdx) in getIssueDiffSegments(activeIssue)" :key="nIdx">
            <span v-if="seg.type === 'equal'">{{ seg.text }}</span>
            <del
              v-else-if="seg.type === 'delete'"
              class="diff-del"
              :class="activeIssue.category === 'idiomatic' ? 'diff-del-idiomatic' : 'diff-del-grammar'"
            >{{ seg.text }}</del>
            <ins
              v-else
              class="diff-ins"
              :class="activeIssue.category === 'idiomatic' ? 'diff-ins-idiomatic' : 'diff-ins-grammar'"
            >{{ seg.text }}</ins>
          </template>
        </div>

        <p class="sticky-reason select-text">
          {{ activeIssue.reason }}
        </p>

        <div class="sticky-actions">
          <button
            type="button"
            class="sticky-action-btn sticky-action-accept"
            :title="t('grammar_accept_single_tip')"
            @click="handleAcceptSingle(activeIssue)"
          >
            <span class="i-mingcute-check-line text-xs" aria-hidden="true" />
            <span>{{ t('grammar_accept_single') }}</span>
          </button>
          <button
            type="button"
            class="sticky-action-btn sticky-action-ignore"
            :title="t('grammar_ignore_single_tip')"
            @click="handleIgnoreSingle(activeIssue)"
          >
            <span class="i-mingcute-eye-close-line text-xs" aria-hidden="true" />
            <span>{{ t('grammar_ignore_single') }}</span>
          </button>
        </div>

        <div v-if="issuesList.length > 1" class="sticky-footer">
          <button
            type="button"
            class="sticky-nav-btn"
            @click="stepNote(-1)"
          >
            <span class="i-mingcute-left-line text-xs" aria-hidden="true" />
            <span>{{ t('grammar_note_prev') }}</span>
          </button>
          <button
            type="button"
            class="sticky-nav-btn"
            @click="stepNote(1)"
          >
            <span>{{ t('grammar_note_next') }}</span>
            <span class="i-mingcute-right-line text-xs" aria-hidden="true" />
          </button>
        </div>
      </div>
    </Transition>
  </Teleport>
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

.diff-click-hint {
  font-size: 0.7rem;
  opacity: 0.6;
  font-weight: 500;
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
  line-height: 1.85;
  word-break: break-word;
}

.diff-token-btn {
  display: inline;
  padding: 0;
  margin: 0;
  border: 0;
  background: transparent;
  font: inherit;
  line-height: inherit;
  color: inherit;
  cursor: pointer;
  border-radius: 0.3rem;
  transition: box-shadow 140ms ease, filter 140ms ease;

  &:hover .diff-del,
  &:hover .diff-ins {
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.14);
    filter: brightness(0.96);
  }

  &.is-selected .diff-del,
  &.is-selected .diff-ins {
    box-shadow: 0 0 0 2px color-mix(in oklab, currentColor 45%, transparent);
  }

  &:focus-visible {
    outline: 2px solid var(--focus-ring-color);
    outline-offset: 2px;
  }
}

.diff-del {
  text-decoration: line-through;
  text-decoration-thickness: 1.5px;
  padding-inline: 0.22rem;
  padding-block: 0.05rem;
  border-radius: 0.3rem;
  margin-inline: 0.06rem;
  transition: box-shadow 140ms ease, filter 140ms ease;
}

.diff-del-grammar {
  background-color: var(--grammar-err-soft);
  color: var(--grammar-err-accent);
}

.diff-del-idiomatic {
  background-color: var(--idiom-soft);
  color: var(--idiom-accent);
  opacity: 0.9;
}

.diff-ins {
  text-decoration: underline;
  text-underline-offset: 3px;
  text-decoration-thickness: 1.5px;
  font-weight: 500;
  padding-inline: 0.25rem;
  padding-block: 0.05rem;
  border-radius: 0.3rem;
  margin-inline: 0.06rem;
  transition: box-shadow 140ms ease, filter 140ms ease;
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
  display: flex;
  align-items: flex-start;
  gap: 0.5rem;
  border-radius: 0.625rem;
  padding-inline: 0.75rem;
  padding-block: 0.55rem;
  border-inline-start: 3px solid var(--grammar-err-accent);
  background-color: color-mix(in oklab, var(--surface-target) 65%, transparent);
  border-block: 1px solid var(--border-subtle);
  border-inline-end: 1px solid var(--border-subtle);
  transition: box-shadow 160ms ease, border-color 160ms ease;

  &.is-active {
    box-shadow: 0 0 0 2px color-mix(in oklab, var(--idiom-accent) 35%, transparent);
  }
}

.issue-select-btn {
  flex: 1 1 0;
  min-inline-size: 0;
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: start;
  cursor: pointer;
  border-radius: 0.375rem;

  &:focus-visible {
    outline: 2px solid var(--focus-ring-color);
    outline-offset: 2px;
  }
}

.issue-idiomatic {
  border-inline-start-color: var(--idiom-accent);
}

.issue-top {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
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
  display: inline;
  font-size: 0.9rem;
  line-height: 1.65;
  word-break: break-word;
}

.issue-actions {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  margin-inline-start: auto;
  flex-shrink: 0;
}

.issue-action-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.2rem;
  font-size: 0.7rem;
  font-weight: 600;
  padding-inline: 0.45rem;
  padding-block: 0.16rem;
  border-radius: 0.4rem;
  border: 1px solid var(--border-subtle);
  background-color: color-mix(in oklab, var(--surface-source) 80%, transparent);
  color: inherit;
  cursor: pointer;
  transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;

  &:focus-visible {
    outline: 2px solid var(--focus-ring-color);
    outline-offset: 2px;
  }
}

.issue-action-accept {
  color: var(--grammar-fix-accent);
  border-color: var(--grammar-fix-border);

  &:hover {
    background-color: var(--grammar-fix-soft);
  }
}

.issue-action-ignore {
  opacity: 0.78;

  &:hover {
    opacity: 1;
    background-color: color-mix(in oklab, currentColor 10%, transparent);
  }
}

.issue-reason {
  display: block;
  font-size: 0.8125rem;
  line-height: 1.5;
  opacity: 0.84;
}

.ignored-accordion {
  border-style: dashed;
}

.ignored-list-toolbar {
  display: flex;
  justify-content: flex-end;
}

.ignored-clear-btn {
  font-size: 0.7rem;
  font-weight: 600;
  padding-inline: 0.45rem;
  padding-block: 0.15rem;
  border-radius: 0.375rem;
  border: 1px solid var(--border-subtle);
  background: transparent;
  color: inherit;
  opacity: 0.78;
  cursor: pointer;

  &:hover {
    opacity: 1;
    background-color: color-mix(in oklab, currentColor 8%, transparent);
  }

  &:focus-visible {
    outline: 2px solid var(--focus-ring-color);
    outline-offset: 2px;
  }
}

.ignored-list {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  padding-block-start: 0.55rem;
}

.ignored-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  font-size: 0.78rem;
  padding-inline: 0.55rem;
  padding-block: 0.35rem;
  border-radius: 0.45rem;
  background-color: color-mix(in oklab, var(--surface-target) 55%, transparent);
  border: 1px solid var(--border-subtle);
}

.ignored-pair {
  min-inline-size: 0;
  word-break: break-word;
}

.ignored-orig {
  opacity: 0.7;
}

.ignored-sugg {
  font-weight: 500;
}

.ignored-restore-btn {
  font-size: 0.7rem;
  font-weight: 600;
  padding-inline: 0.45rem;
  padding-block: 0.14rem;
  border-radius: 0.35rem;
  border: 1px solid var(--border-subtle);
  background: transparent;
  color: var(--grammar-fix-accent);
  cursor: pointer;
  flex-shrink: 0;

  &:hover {
    background-color: var(--grammar-fix-soft);
  }

  &:focus-visible {
    outline: 2px solid var(--focus-ring-color);
    outline-offset: 2px;
  }
}

.sticky-actions {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  margin-block-start: 0.65rem;
}

.sticky-action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.25rem;
  flex: 1 1 0;
  font-size: 0.74rem;
  font-weight: 600;
  padding-inline: 0.5rem;
  padding-block: 0.28rem;
  border-radius: 0.45rem;
  border: 1px solid var(--sticky-btn-border);
  background-color: var(--sticky-btn-bg);
  color: inherit;
  cursor: pointer;
  transition: background-color 140ms ease, border-color 140ms ease;

  &:hover {
    background-color: var(--sticky-btn-hover);
  }

  &:focus-visible {
    outline: 2px solid var(--focus-ring-color);
    outline-offset: 2px;
  }
}

.sticky-action-accept {
  color: var(--grammar-fix-accent);
  border-color: var(--grammar-fix-border);
}

.engine-meta {
  display: flex;
  align-items: center;
  gap: 0.3rem;
  font-size: 0.72rem;
  opacity: 0.58;
  padding-inline-start: 0.25rem;
}

/* ====== 便利贴样式浮层（本地纯 CSS，基于语义 Token 自动适配亮/暗主题与折角质感） ====== */
.sticky-note {
  --sticky-band-current: var(--sticky-band-grammar);

  position: fixed;
  z-index: 60;
  inline-size: min(320px, calc(100vw - 24px));
  padding-inline: 1rem;
  padding-block-start: 1.15rem;
  padding-block-end: 0.875rem;
  border-radius: 0.45rem 0.45rem 1.15rem 0.45rem;
  color: var(--sticky-ink);
  background-image:
    repeating-linear-gradient(
      to bottom,
      transparent 0,
      transparent 23px,
      var(--sticky-line) 23px,
      var(--sticky-line) 24px
    ),
    linear-gradient(162deg, var(--sticky-bg-start) 0%, var(--sticky-bg-mid) 55%, var(--sticky-bg-end) 100%);
  border: 1px solid var(--sticky-border);
  box-shadow: var(--sticky-shadow);
  transform-origin: var(--arrow-left, 50%) top;

  &.sticky-note-idiomatic {
    --sticky-band-current: var(--sticky-band-idiomatic);
  }

  &.placement-top {
    transform-origin: var(--arrow-left, 50%) bottom;
  }

  @media (prefers-reduced-motion: no-preference) {
    rotate: -0.45deg;
  }

  /* 右下角微折纸效果 */
  &::after {
    content: '';
    position: absolute;
    inset-inline-end: 0;
    inset-block-end: 0;
    inline-size: 18px;
    block-size: 18px;
    border-start-start-radius: 0.35rem;
    background: linear-gradient(
      135deg,
      var(--sticky-fold-1) 0%,
      var(--sticky-fold-2) 48%,
      transparent 52%
    );
    pointer-events: none;
  }
}

/* 顶部便利贴粘胶色带（全宽无缝融合指向箭头，避免重叠遮挡） */
.sticky-tape {
  position: absolute;
  inset-block-start: 0;
  inset-inline: 0;
  block-size: 7px;
  border-start-start-radius: calc(0.45rem - 1px);
  border-start-end-radius: calc(0.45rem - 1px);
  background-color: var(--sticky-band-current);
  border-block-end: 1px solid color-mix(in oklab, var(--sticky-border) 55%, transparent);
  pointer-events: none;
}

.sticky-arrow {
  position: absolute;
  inset-inline-start: var(--arrow-left, 50%);
  inset-block-start: -5.5px;
  inline-size: 11px;
  block-size: 11px;
  transform: translateX(-50%) rotate(45deg);
  clip-path: polygon(0 0, 100% 0, 0 100%);
  background-color: var(--sticky-band-current);
  border-inline-start: 1px solid var(--sticky-border);
  border-block-start: 1px solid var(--sticky-border);
  pointer-events: none;
}

.sticky-note.placement-top .sticky-arrow {
  inset-block-start: auto;
  inset-block-end: -5.5px;
  clip-path: polygon(100% 100%, 0 100%, 100% 0);
  background-color: var(--sticky-bg-end);
  border-inline-start: none;
  border-block-start: none;
  border-inline-end: 1px solid var(--sticky-border);
  border-block-end: 1px solid var(--sticky-border);
}

.sticky-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  margin-block-end: 0.6rem;
}

.sticky-title-group {
  display: flex;
  align-items: center;
  gap: 0.45rem;
}

.sticky-counter {
  font-size: 0.7rem;
  font-family: var(--font-mono);
  font-weight: 600;
  opacity: 0.68;
}

.sticky-close-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  inline-size: 26px;
  block-size: 26px;
  border-radius: 9999px;
  border: 0;
  background: transparent;
  color: inherit;
  opacity: 0.72;
  cursor: pointer;
  transition: background-color 140ms ease, opacity 140ms ease;

  &:hover {
    opacity: 1;
    background-color: var(--sticky-close-hover);
  }

  &:focus-visible {
    outline: 2px solid var(--focus-ring-color);
    outline-offset: 2px;
  }
}

.sticky-diff-box {
  font-size: 0.925rem;
  line-height: 1.65;
  padding-inline: 0.65rem;
  padding-block: 0.45rem;
  margin-block-end: 0.55rem;
  border-radius: 0.5rem;
  background-color: var(--sticky-diff-bg);
  border: 1px dashed var(--sticky-diff-border);
  word-break: break-word;
}

.sticky-reason {
  font-size: 0.84rem;
  line-height: 1.6;
  margin: 0;
  opacity: 0.94;
}

.sticky-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  margin-block-start: 0.7rem;
  padding-block-start: 0.5rem;
  border-block-start: 1px dashed var(--sticky-divider);
}

.sticky-nav-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.2rem;
  font-size: 0.74rem;
  font-weight: 600;
  padding-inline: 0.45rem;
  padding-block: 0.22rem;
  border-radius: 0.4rem;
  border: 1px solid var(--sticky-btn-border);
  background-color: var(--sticky-btn-bg);
  color: inherit;
  cursor: pointer;
  transition: background-color 140ms ease;

  &:hover {
    background-color: var(--sticky-btn-hover);
  }

  &:focus-visible {
    outline: 2px solid var(--focus-ring-color);
    outline-offset: 2px;
  }
}

.sticky-pop-enter-active,
.sticky-pop-leave-active {
  transition: opacity 150ms ease-out;

  @media (prefers-reduced-motion: no-preference) {
    transition:
      opacity 160ms ease-out,
      transform 240ms ease-out;
    transition:
      opacity 160ms ease-out,
      transform 260ms linear(0, 0.45 15%, 1.06 38%, 0.98 62%, 1);
  }
}

.sticky-pop-enter-from,
.sticky-pop-leave-to {
  opacity: 0;

  @media (prefers-reduced-motion: no-preference) {
    transform: scale(0.92) translateY(-4px);
  }
}

@media (forced-colors: active) {
  .grammar-card,
  .issue-item,
  .count-pill,
  .issue-badge,
  .sticky-note {
    border: 1px solid CanvasText;
    background: Canvas;
    color: CanvasText;
  }

  .sticky-tape,
  .sticky-arrow {
    display: none;
  }

  .diff-del {
    text-decoration: line-through;
  }

  .diff-ins {
    text-decoration: underline;
  }
}
</style>
