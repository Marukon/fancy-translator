/**
 * Proofreader API 最小环境类型定义
 */
declare interface Window {
  Proofreader?: Proofreader
}

declare type ProofreaderAvailability
  = | 'available'
    | 'downloadable'
    | 'downloading'
    | 'unavailable'

declare interface ProofreaderOptions {
  expectedInputLanguages?: string[]
}

declare interface ProofreaderCreateOptions extends ProofreaderOptions {
  signal?: AbortSignal
}

declare interface ProofreaderOperationOptions {
  signal?: AbortSignal
}

declare interface ProofreaderCorrection {
  startIndex: number
  endIndex: number
  correction?: string
  type?: string
  explanation?: string
}

declare interface ProofreaderResult {
  correctedInput: string
  corrections?: ProofreaderCorrection[]
}

declare interface ProofreaderInstance {
  proofread: (input: string, options?: ProofreaderOperationOptions) => Promise<ProofreaderResult>
  destroy?: () => void
}

declare interface Proofreader {
  availability?: (options?: ProofreaderOptions) => Promise<ProofreaderAvailability | null>
  create: (options?: ProofreaderCreateOptions) => Promise<ProofreaderInstance>
}

// eslint-disable-next-line ts/no-redeclare
declare var Proofreader: Proofreader | undefined // oxlint-disable-line no-var, vars-on-top
