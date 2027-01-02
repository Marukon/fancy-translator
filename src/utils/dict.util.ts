/**
 * 浏览器端词典解析与智能单字识别引擎 (Browser-Powered Dictionary Engine)
 * 参照“混元软件开发”的模式设计（自动模式、翻译模式、词典模式），
 * 核心功能完全基于浏览器端能力与浏览器翻译引擎运行，无需任何外部大模型服务。
 */

export interface DictionaryLabels {
  pronunciation: string
  coreTranslation: string
  coreDefinition: string
  defaultPartOfSpeech: string
  example: string
  exampleTranslation: string
}

export interface DictionaryOptions {
  locale?: string
  labels?: Partial<DictionaryLabels>
  showPhonetics?: boolean
  showExamples?: boolean
  targetLangName?: string
  signal?: AbortSignal
  onChunk?: (chunk: string) => void
  translatorTranslate?: (text: string) => Promise<string>
}

const DEFAULT_LABELS_ZH: DictionaryLabels = {
  pronunciation: '读音',
  coreTranslation: '核心直译',
  coreDefinition: '核心释义',
  defaultPartOfSpeech: '释义',
  example: '例句',
  exampleTranslation: '译',
}

const DEFAULT_LABELS_EN: DictionaryLabels = {
  pronunciation: 'Pronunciation',
  coreTranslation: 'Core Translation',
  coreDefinition: 'Core Meaning',
  defaultPartOfSpeech: 'Definition',
  example: 'Example',
  exampleTranslation: 'Translation',
}

function isChineseLocale(locale?: string): boolean {
  return (locale || 'en-US').toLowerCase().startsWith('zh')
}

function resolveDictionaryLabels(locale?: string, labels?: Partial<DictionaryLabels>): DictionaryLabels {
  const defaults = isChineseLocale(locale) ? DEFAULT_LABELS_ZH : DEFAULT_LABELS_EN
  return {
    pronunciation: labels?.pronunciation || defaults.pronunciation,
    coreTranslation: labels?.coreTranslation || defaults.coreTranslation,
    coreDefinition: labels?.coreDefinition || defaults.coreDefinition,
    defaultPartOfSpeech: labels?.defaultPartOfSpeech || defaults.defaultPartOfSpeech,
    example: labels?.example || defaults.example,
    exampleTranslation: labels?.exampleTranslation || defaults.exampleTranslation,
  }
}

/**
 * 判断输入文本是否满足英文单词或简短词组的特征（适合自动触发词典查询）
 * 规则：
 * 1. 仅对英文生效（若已确定源语言则必须为英文，且输入须为纯英文；中文等非英文输入直接走翻译）；
 * 2. 判空；
 * 3. 包含硬回车换行（\r/\n）则判定为段落，非单词；
 * 4. 包含断句标点（.。!?！？;；）判定为句子，非单词；
 * 5. 长度超过 50 个字符不按查词处理；
 * 6. 英文单词数 <= 4（支持短语如 look forward to / break down），且至少包含英文字母。
 */
export function isDictionaryCandidate(text: string, sourceLanguage?: string): boolean {
  if (!text) {
    return false
  }
  const clean = text.trim()
  if (!clean) {
    return false
  }

  if (sourceLanguage && sourceLanguage !== 'auto' && !sourceLanguage.toLowerCase().startsWith('en')) {
    return false
  }

  if (clean.includes('\n') || clean.includes('\r')) {
    return false
  }
  if (/[.。!?！？;；]$/.test(clean) || /[.。!?！？]/.test(clean)) {
    return false
  }
  if (clean.length > 50) {
    return false
  }

  if (!/^[a-z0-9\s'’-]+$/i.test(clean)) {
    return false
  }
  if (!/[a-z]/i.test(clean)) {
    return false
  }

  const words = clean.match(/[a-z0-9'’-]+/gi) || []

  if (words.length > 0 && words.length <= 4) {
    return true
  }

  return false
}

/**
 * 严格按照设置过滤词典输出（双重保底兜底）
 */
export function filterDictOutput(
  text: string,
  showPhonetics: boolean,
  showExamples: boolean,
): string {
  if (!text) return ''
  let lines = text.split('\n')

  if (!showExamples) {
    const filtered: string[] = []
    let inExampleBlock = false

    for (const line of lines) {
      const trimmed = line.trim()
      // 匹配“例句”、“双语例句”、“Example”、“Examples”作为标题或小节开头
      if (
        /^(?:[-*•#>\s]*)?(?:[【\[(]?\s*(?:双语)?(?:实用)?例句\s*[】\])]?|Examples?)[：:]/i.test(trimmed)
        || /^(?:[-*•#>\s]*)?(?:例\s*\d*|eg\.|e\.g\.)[：:]/i.test(trimmed)
      ) {
        inExampleBlock = true
        continue
      }

      // 如果进入了例句块，遇到后续新的词性分类（如 [名词]、[动词]、[n.] 等），退出例句块
      if (
        inExampleBlock
        && /^(?:[-*•#>\s]*)?(?:\[[a-zA-Z.\s-]+\]|[【\[](?:名词|动词|形容词|副词|代词|介词|连词|感叹词|释义)[】\]])/i.test(trimmed)
      ) {
        inExampleBlock = false
      }

      if (!inExampleBlock) {
        // 过滤单行包含“*例句: ...*”、“*Example: ...*”或“*(译: ...)*”/“*(Translation: ...)*”
        if (
          !/^(?:[-*•\s]*)?(?:[【\[(]?\s*(?:双语)?例句\s*[】\])]?|Examples?)[：:]/i.test(trimmed)
          && !/^(?:[-*•\s]*)?[（(]\s*(?:译|Translation)\s*[：:]/i.test(trimmed)
        ) {
          filtered.push(line)
        }
      }
    }
    lines = filtered
  }

  if (!showPhonetics) {
    lines = lines.filter((line) => {
      const trimmed = line.trim()
      if (
        /^(?:[-*•#>\s🔊]*)?(?:[【\[(]?\s*(?:英美)?(?:音标|读音|发音)\s*[】\])]?|Phonetics?|Pronunciation)[：:]/i.test(trimmed)
      ) {
        return false
      }
      // 过滤类似 "[美] /.../  [英] /.../" 的独立音标行
      if (
        /^(?:[-*•\s]*)?(?:(?:\[?(?:美|英|UK|US)\]?|\/|\[)[\s\S]*(?:\/|\])\s*)+$/.test(trimmed)
        && trimmed.length < 40
        && !trimmed.includes('：')
        && !trimmed.includes(':')
      ) {
        return false
      }
      return true
    })
  }

  return lines.join('\n').replace(/\n{3,}/g, '\n\n')
}

/**
 * 构建提示词（用于浏览器内置 AI）
 */
export function buildBrowserDictPrompt(
  text: string,
  targetLangName?: string,
  showPhonetics: boolean = false,
  showExamples: boolean = false,
  locale: string = 'en-US',
): string {
  const isZh = isChineseLocale(locale)
  const resolvedTargetLang = targetLangName || (isZh ? '中文' : 'English')

  if (isZh) {
    const rules: string[] = [
      `请将以下词语作为词典词条进行权威解析，列出其常用词性和${resolvedTargetLang}释义。`,
    ]

    if (showPhonetics) {
      rules.push('- 音标要求：请在词条后标明英美音标或标准读音。')
    }
    else {
      rules.push('- 音标要求：严格禁止输出任何音标或注音，不需要发音标注。')
    }

    if (showExamples) {
      rules.push('- 例句要求：请附带1~2条典型地道实用的双语例句。')
    }
    else {
      rules.push('- 例句要求：严格禁止输出任何例句！绝对不要输出任何双语例句、用法例句或示例句子。')
    }

    rules.push('- 格式要求：层次分明、极简专业，严禁任何前言废话、开场白或多余说明，直接输出条目。')

    return `${rules.join('\n')}\n\n待解析词条：\n${text.trim()}`
  }

  const rules: string[] = [
    `Analyze the following word or phrase as a concise dictionary entry, listing its common parts of speech and ${resolvedTargetLang} definitions.`,
  ]

  if (showPhonetics) {
    rules.push('- Pronunciation: Include standard IPA phonetics or pronunciation after the headword.')
  }
  else {
    rules.push('- Pronunciation: Strictly omit all phonetic transcriptions and pronunciation guides.')
  }

  if (showExamples) {
    rules.push('- Examples: Include 1-2 natural, practical bilingual example sentences.')
  }
  else {
    rules.push('- Examples: Strictly omit all example sentences. Do not include any usage examples or sample sentences.')
  }

  rules.push('- Format: Keep the output well-structured, concise, and professional. Output the entry directly without any preamble or extra commentary.')

  return `${rules.join('\n')}\n\nEntry to analyze:\n${text.trim()}`
}

/**
 * 尝试通过浏览器原生 Chrome Prompt API (Gemini Nano) 解析
 */
async function streamFromBrowserAi(
  prompt: string,
  options: DictionaryOptions,
): Promise<string> {
  const aiObj = (globalThis as any).ai
  const lm = aiObj?.languageModel || (globalThis as any).LanguageModel
  if (!lm || typeof lm.create !== 'function') {
    throw new Error('Browser Prompt API is not available')
  }

  const systemPrompt = isChineseLocale(options.locale)
    ? '你是一个严格执行用户格式限制的双语词典解析引擎。当用户禁止输出例句时严禁包含任何例句，当用户禁止输出音标时严禁包含音标。仅输出精炼的词性与释义。'
    : 'You are a bilingual dictionary engine that strictly follows the user\'s formatting constraints. Omit all example sentences when examples are disabled, and omit all phonetic transcriptions when pronunciation is disabled. Output only concise parts of speech and definitions.'

  const session = await lm.create({
    systemPrompt,
    signal: options.signal,
  })

  let fullText = ''
  const emitChunk = (text: string) => {
    const filtered = filterDictOutput(
      text,
      options.showPhonetics ?? false,
      options.showExamples ?? false,
    )
    options.onChunk?.(filtered)
  }

  if (typeof session.promptStreaming === 'function') {
    const stream = session.promptStreaming(prompt, { signal: options.signal })
    for await (const chunk of stream) {
      if (options.signal?.aborted) break
      if (typeof chunk === 'string') {
        // 关键修复：Chrome Prompt API 在部分版本下返回增量 delta，在部分版本下返回全量文本
        // 如果 chunk 以已有 fullText 开头且更长，则为全量；否则为增量追加，避免文字被逐字顶替消失
        if (chunk.startsWith(fullText) && chunk.length >= fullText.length) {
          fullText = chunk
        }
        else {
          fullText += chunk
        }
        emitChunk(fullText)
      }
    }
  }
  else {
    fullText = await session.prompt(prompt, { signal: options.signal })
    emitChunk(fullText)
  }

  session.destroy?.()

  return filterDictOutput(
    fullText,
    options.showPhonetics ?? false,
    options.showExamples ?? false,
  )
}

/**
 * 浏览器端核心词典解析引擎
 * 核心使用浏览器的翻译引擎 (Translator API)，配合音标与结构化排版
 */
export async function resolveDictionaryEntry(
  text: string,
  options: DictionaryOptions,
): Promise<string> {
  const cleanWord = text.trim()
  const isZh = isChineseLocale(options.locale)
  const labels = resolveDictionaryLabels(options.locale, options.labels)
  const sep = isZh ? '：' : ': '

  // 1. 若浏览器内置了端侧 Prompt API，优先使用纯浏览器本地 AI
  try {
    const prompt = buildBrowserDictPrompt(
      cleanWord,
      options.targetLangName,
      options.showPhonetics || false,
      options.showExamples || false,
      options.locale,
    )
    return await streamFromBrowserAi(prompt, options)
  }
  catch {
    // 降级使用浏览器的翻译引擎 + 词典排版合成
  }

  // 2. 使用浏览器的翻译引擎进行核心词义直译
  let baseTranslation = cleanWord
  if (options.translatorTranslate) {
    try {
      baseTranslation = await options.translatorTranslate(cleanWord)
    }
    catch (err) {
      console.warn('[Dictionary] Failed to get base translation:', err)
    }
  }

  // 判断是否为英文单词
  const isEnglishWord = /^[a-zA-Z\s'-]+$/.test(cleanWord)

  if (isEnglishWord) {
    try {
      // 客户端获取权威音标与词性释义，并使用浏览器翻译引擎翻译释义
      const resp = await fetch(
        `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(cleanWord.toLowerCase())}`,
        { signal: options.signal },
      )
      if (resp.ok) {
        const data = await resp.json()
        if (Array.isArray(data) && data.length > 0) {
          const item = data[0]
          const phonetic = item.phonetic || item.phonetics?.find((p: any) => p.text)?.text || ''
          const lines: string[] = []

          lines.push(`📖 **${cleanWord}**`)
          if (options.showPhonetics && phonetic) {
            lines.push(`🔊 ${labels.pronunciation}${sep}\`${phonetic}\``)
          }
          lines.push(`🎯 ${labels.coreTranslation}${sep}**${baseTranslation}**\n`)

          // 提取词性与细分义项
          for (const meaning of (item.meanings || []).slice(0, 3)) {
            const pos = meaning.partOfSpeech || labels.defaultPartOfSpeech
            lines.push(`**[${pos}]**`)
            for (let i = 0; i < Math.min(meaning.definitions?.length || 0, 2); i++) {
              const def = meaning.definitions[i]
              let defText = def.definition || ''
              // 调用浏览器翻译引擎进行义项翻译
              if (options.translatorTranslate && defText) {
                try {
                  defText = await options.translatorTranslate(defText)
                }
                catch {}
              }
              lines.push(`• ${defText}`)
              if (options.showExamples && def.example) {
                let egTrans = def.example
                if (options.translatorTranslate) {
                  try {
                    egTrans = await options.translatorTranslate(def.example)
                  }
                  catch {}
                }
                lines.push(`  *${labels.example}${sep}${def.example}*`)
                lines.push(`  *(${labels.exampleTranslation}${sep}${egTrans})*`)
              }
            }
            lines.push('')
          }

          const rawResult = lines.join('\n').trim()
          const finalResult = filterDictOutput(
            rawResult,
            options.showPhonetics ?? false,
            options.showExamples ?? false,
          )
          options.onChunk?.(finalResult)
          return finalResult
        }
      }
    }
    catch {
      // 离线或请求未返回，直接使用浏览器翻译引擎结果
    }
  }

  // 中文或其他语言，或离线状态：基于浏览器翻译引擎输出结构化词典格式
  const lines: string[] = [
    `📖 **${cleanWord}**\n`,
    `🎯 ${labels.coreDefinition}${sep}**${baseTranslation}**`,
  ]

  if (options.showPhonetics) {
    lines.splice(1, 0, `🔊 ${labels.pronunciation}${sep}\`/${cleanWord}/\``)
  }

  const rawResult = lines.join('\n')
  const finalResult = filterDictOutput(
    rawResult,
    options.showPhonetics ?? false,
    options.showExamples ?? false,
  )
  options.onChunk?.(finalResult)
  return finalResult
}
