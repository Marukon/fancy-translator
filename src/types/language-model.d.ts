/**
 * LanguageModel (Prompt API) 最小环境类型定义
 */
declare interface Window {
  LanguageModel?: LanguageModel
}

declare type LanguageModelAvailability
  = | 'available'
    | 'downloadable'
    | 'downloading'
    | 'unavailable'

declare interface LanguageModelCreateOptions {
  systemPrompt?: string
  signal?: AbortSignal
}

declare interface LanguageModelPromptOptions {
  signal?: AbortSignal
  responseConstraint?: Record<string, unknown>
}

declare interface LanguageModelSession {
  prompt: (input: string, options?: LanguageModelPromptOptions) => Promise<string>
  promptStreaming?: (input: string, options?: LanguageModelPromptOptions) => AsyncIterable<string>
  destroy?: () => void
}

declare interface LanguageModel {
  availability?: (options?: Record<string, unknown>) => Promise<LanguageModelAvailability | null>
  create: (options?: LanguageModelCreateOptions) => Promise<LanguageModelSession>
}

// eslint-disable-next-line ts/no-redeclare
declare var LanguageModel: LanguageModel | undefined // oxlint-disable-line no-var, vars-on-top
