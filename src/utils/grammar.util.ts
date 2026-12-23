/**
 * 纯本地离线语法纠错与地道润色引擎 (Offline Browser Grammar & Idiomatic Polish Engine)
 * 100% 本地运行，零外部网络请求：
 * 1. 优先尝试浏览器端侧内置 AI（Proofreader API / Prompt API）；
 * 2. 未启用端侧 AI 时自动运行本地高精准语法规则库 + 中式英语/地道表达规则库；
 * 3. 开启「地道润色」且内置 Translator 可用时，可辅以本地回译对比提供润色建议；
 * 4. 内置词级 LCS Diff 算法，生成精确的行内红删绿改 / 琥珀色对比片段。
 */

export type GrammarIssueCategory = 'grammar' | 'idiomatic'

export interface GrammarIssue {
  id: string
  category: GrammarIssueCategory
  original: string
  suggestion: string
  reason: string
}

export interface DiffSegment {
  type: 'equal' | 'delete' | 'insert'
  text: string
  category?: GrammarIssueCategory
  issueId?: string
}

export type GrammarEngineType = 'browser-ai' | 'proofreader' | 'local-rules' | 'local-rules+backtranslate'

export interface GrammarAnalysisResult {
  originalText: string
  correctedText: string
  issues: GrammarIssue[]
  diffSegments: DiffSegment[]
  engine: GrammarEngineType
  noIssues: boolean
}

export interface GrammarAnalyzeOptions {
  checkGrammar: boolean
  checkIdiomatic: boolean
  sourceLanguage?: string
  uiLocale?: string
  signal?: AbortSignal
  /** 本地回译辅助函数（由浏览器端 Translator API 驱动，纯本地离线） */
  backTranslate?: (text: string) => Promise<string | null>
}

interface LocalRule {
  id: string
  category: GrammarIssueCategory
  pattern: RegExp
  replace: (match: RegExpExecArray, fullText: string) => {
    replacement: string
    reasonZh: string
    reasonEn: string
  } | null
}

const PRECEDING_MODAL_OR_AUX = /\b(?:does|did|do|will|would|can|could|should|must|may|might|let|lets|make|makes|made|help|helps|helped|have|has|had|watch|see|hear|to)\s+$/i

const IRREGULAR_THIRD_PERSON: Record<string, string> = {
  'don\'t': 'doesn\'t',
  'do not': 'does not',
  'have': 'has',
  'go': 'goes',
  'are': 'is',
  'were': 'was',
  'do': 'does',
  'try': 'tries',
  'study': 'studies',
  'fly': 'flies',
  'carry': 'carries',
  'watch': 'watches',
  'wash': 'washes',
  'teach': 'teaches',
  'fix': 'fixes',
  'miss': 'misses',
  'pass': 'passes',
}

const PAST_TO_BASE: Record<string, string> = {
  went: 'go',
  came: 'come',
  saw: 'see',
  ate: 'eat',
  took: 'take',
  made: 'make',
  did: 'do',
  had: 'have',
  got: 'get',
  knew: 'know',
  thought: 'think',
  felt: 'feel',
  found: 'find',
  told: 'tell',
  said: 'say',
  gave: 'give',
  kept: 'keep',
  left: 'leave',
  brought: 'bring',
  bought: 'buy',
  wrote: 'write',
  spoke: 'speak',
  ran: 'run',
  began: 'begin',
  drank: 'drink',
  slept: 'sleep',
  drove: 'drive',
  met: 'meet',
  paid: 'pay',
  sent: 'send',
  spent: 'spend',
  built: 'build',
  won: 'win',
  lost: 'lose',
  was: 'be',
  were: 'be',
}

const PAST_TO_PARTICIPLE: Record<string, string> = {
  went: 'gone',
  saw: 'seen',
  ate: 'eaten',
  took: 'taken',
  did: 'done',
  wrote: 'written',
  spoke: 'spoken',
  drank: 'drunk',
  drove: 'driven',
  began: 'begun',
  knew: 'known',
  gave: 'given',
  broke: 'broken',
  chose: 'chosen',
  fell: 'fallen',
  flew: 'flown',
  forgot: 'forgotten',
  grew: 'grown',
  hid: 'hidden',
  rode: 'ridden',
  rose: 'risen',
  shook: 'shaken',
  stole: 'stolen',
  swam: 'swum',
  threw: 'thrown',
  woke: 'woken',
  wore: 'worn',
}

const GERUND_MAP: Record<string, string> = {
  see: 'seeing',
  hear: 'hearing',
  meet: 'meeting',
  work: 'working',
  receive: 'receiving',
  visit: 'visiting',
  talk: 'talking',
  get: 'getting',
  have: 'having',
  go: 'going',
  do: 'doing',
  eat: 'eating',
  live: 'living',
  study: 'studying',
  read: 'reading',
  write: 'writing',
  watch: 'watching',
  play: 'playing',
  learn: 'learning',
  make: 'making',
  take: 'taking',
  come: 'coming',
  use: 'using',
  speak: 'speaking',
  travel: 'traveling',
  buy: 'buying',
  find: 'finding',
  wait: 'waiting',
  run: 'running',
  sit: 'sitting',
  swim: 'swimming',
  stop: 'stopping',
  plan: 'planning',
  begin: 'beginning',
  win: 'winning',
  cut: 'cutting',
  put: 'putting',
  shop: 'shopping',
  drop: 'dropping',
  chat: 'chatting',
  step: 'stepping',
  try: 'trying',
  grow: 'growing',
  move: 'moving',
  smile: 'smiling',
  share: 'sharing',
  explore: 'exploring',
  create: 'creating',
  improve: 'improving',
  become: 'becoming',
  believe: 'believing',
  appreciate: 'appreciating',
  listen: 'listening',
  think: 'thinking',
  drive: 'driving',
  cook: 'cooking',
  ask: 'asking',
  give: 'giving',
  help: 'helping',
  build: 'building',
  pay: 'paying',
  send: 'sending',
  sell: 'selling',
  walk: 'walking',
  sleep: 'sleeping',
  drink: 'drinking',
  sing: 'singing',
  dance: 'dancing',
  laugh: 'laughing',
  cry: 'crying',
}

const COMMON_SPELLING_MAP: Record<string, string> = {
  alot: 'a lot',
  definately: 'definitely',
  recieve: 'receive',
  seperate: 'separate',
  occured: 'occurred',
  untill: 'until',
  wich: 'which',
  becuase: 'because',
  teh: 'the',
  thier: 'their',
  freind: 'friend',
  goverment: 'government',
  enviroment: 'environment',
  accomodate: 'accommodate',
  occurence: 'occurrence',
  neccessary: 'necessary',
  tommorow: 'tomorrow',
  beleive: 'believe',
  acheive: 'achieve',
  writting: 'writing',
  runing: 'running',
  stoped: 'stopped',
  planed: 'planned',
  begining: 'beginning',
  dont: 'don\'t',
  doesnt: 'doesn\'t',
  didnt: 'didn\'t',
  cant: 'can\'t',
  wont: 'won\'t',
  isnt: 'isn\'t',
  arent: 'aren\'t',
  wasnt: 'wasn\'t',
  werent: 'weren\'t',
  havent: 'haven\'t',
  hasnt: 'hasn\'t',
  shouldnt: 'shouldn\'t',
  wouldnt: 'wouldn\'t',
  couldnt: 'couldn\'t',
  im: 'I\'m',
  ive: 'I\'ve',
  adress: 'address',
  arguement: 'argument',
  calender: 'calendar',
  commitee: 'committee',
  concious: 'conscious',
  embarass: 'embarrass',
  existance: 'existence',
  foriegn: 'foreign',
  grammer: 'grammar',
  independant: 'independent',
  knowlege: 'knowledge',
  maintainance: 'maintenance',
  noticable: 'noticeable',
  occassion: 'occasion',
  persistant: 'persistent',
  posession: 'possession',
  priviledge: 'privilege',
  profesional: 'professional',
  realy: 'really',
  recomend: 'recommend',
  refered: 'referred',
  relevent: 'relevant',
  sucess: 'success',
  sucessful: 'successful',
  surprize: 'surprise',
  truely: 'truly',
  wierd: 'weird',
  wether: 'whether',
  langauge: 'language',
  sentance: 'sentence',
  diffrent: 'different',
  importent: 'important',
  intresting: 'interesting',
  experiance: 'experience',
  chalenge: 'challenge',
  oppertunity: 'opportunity',
  developement: 'development',
  finaly: 'finally',
  usally: 'usually',
  actualy: 'actually',
  probaly: 'probably',
  basicaly: 'basically',
}

const UNCOUNTABLE_PLURAL_MAP: Record<string, string> = {
  informations: 'information',
  advices: 'advice',
  equipments: 'equipment',
  furnitures: 'furniture',
  homeworks: 'homework',
  knowledges: 'knowledge',
  luggages: 'luggage',
  baggages: 'baggage',
  newses: 'news',
  childs: 'children',
  mans: 'men',
  womans: 'women',
}

function preserveCase(source: string, target: string): string {
  if (!source || !target) {
    return target
  }
  if (source === source.toUpperCase() && /[A-Z]/.test(source) && source.length > 1) {
    return target.toUpperCase()
  }
  if (source[0] === source[0].toUpperCase() && source[0] !== source[0].toLowerCase()) {
    return target[0].toUpperCase() + target.slice(1)
  }
  return target
}

function toThirdPersonVerb(verb: string): string {
  const lower = verb.toLowerCase()
  if (IRREGULAR_THIRD_PERSON[lower]) {
    return preserveCase(verb, IRREGULAR_THIRD_PERSON[lower])
  }
  if (/(?:[sxzo]|sh|ch)$/i.test(lower)) {
    return `${verb}es`
  }
  if (/[^aeiou]y$/i.test(lower)) {
    return `${verb.slice(0, -1)}ies`
  }
  return `${verb}s`
}

function toGerund(verb: string): string {
  const lower = verb.toLowerCase()
  if (GERUND_MAP[lower]) {
    return preserveCase(verb, GERUND_MAP[lower])
  }
  if (lower.endsWith('ie')) {
    return `${verb.slice(0, -2)}ying`
  }
  if (lower.endsWith('e') && !lower.endsWith('ee')) {
    return `${verb.slice(0, -1)}ing`
  }
  return `${verb}ing`
}

const COMMON_SPELLING_REGEX = new RegExp(`\\b(${Object.keys(COMMON_SPELLING_MAP).join('|')})\\b`, 'gi')

const ENGLISH_GRAMMAR_RULES: LocalRule[] = [
  {
    id: 'common-spelling',
    category: 'grammar',
    pattern: COMMON_SPELLING_REGEX,
    replace: (match) => {
      const fixed = COMMON_SPELLING_MAP[match[1].toLowerCase()]
      if (!fixed) {
        return null
      }
      return {
        replacement: fixed.startsWith('I\'') ? fixed : preserveCase(match[1], fixed),
        reasonZh: `拼写或缩写缺失撇号，建议修正为「${fixed}」。`,
        reasonEn: `Spelling or missing apostrophe; replace with "${fixed}".`,
      }
    },
  },
  {
    id: 'duplicate-word',
    category: 'grammar',
    pattern: /\b(the|a|an|is|are|was|were|to|in|on|at|for|of|and|or|that|this|with|very|really|have|has|had|it|we|they)\s+\1\b/gi,
    replace: match => ({
      replacement: match[1],
      reasonZh: `重复单词「${match[1]}」，建议删除多余重复项。`,
      reasonEn: `Duplicate word "${match[1]}"; remove the repeated word.`,
    }),
  },
  {
    id: 'article-a-to-an',
    category: 'grammar',
    pattern: /\b(a)\s+((?:hour|honest|honor|honour|heir)[a-z]*|[aeiou][a-z]*)\b/gi,
    replace: (match) => {
      const nextWord = match[2]
      const lowerNext = nextWord.toLowerCase()
      if (/^(?:uni|use|usu|usab|unanim|euro|one|once|util|utop|euph|eul)/i.test(lowerNext)) {
        return null
      }
      const article = preserveCase(match[1], 'an')
      return {
        replacement: `${article} ${nextWord}`,
        reasonZh: `「${nextWord}」以元音音素开头，不定冠词应使用 an 而非 a。`,
        reasonEn: `"${nextWord}" starts with a vowel sound; use "an" instead of "a".`,
      }
    },
  },
  {
    id: 'article-an-to-a',
    category: 'grammar',
    pattern: /\b(an)\s+([b-df-hj-np-tv-z][a-z]*|uni[a-z]+|use[a-z]*|european|one)\b/gi,
    replace: (match) => {
      const nextWord = match[2]
      const lowerNext = nextWord.toLowerCase()
      if (/^(?:hour|honest|honor|honour|heir|herb)/i.test(lowerNext)) {
        return null
      }
      // 跳过常见元音发音首字母缩写如 MBA / HTML / FPS / NGO
      if (/^[FHLMNRSX][A-Z0-9]*$/.test(nextWord)) {
        return null
      }
      const article = preserveCase(match[1], 'a')
      return {
        replacement: `${article} ${nextWord}`,
        reasonZh: `「${nextWord}」以辅音音素开头，不定冠词应使用 a 而非 an。`,
        reasonEn: `"${nextWord}" starts with a consonant sound; use "a" instead of "an".`,
      }
    },
  },
  {
    id: 'sva-third-person',
    category: 'grammar',
    pattern: /\b(he|she|it)\s+(don't|do not|have|go|are|were|want|need|like|make|know|think|work|live|say|come|take|give|get|look|use|find|tell|feel|try|leave|call|study|watch|teach)\b/gi,
    replace: (match, fullText) => {
      const before = fullText.slice(Math.max(0, match.index - 24), match.index)
      if (PRECEDING_MODAL_OR_AUX.test(before)) {
        return null
      }
      const subject = match[1]
      const verb = match[2]
      const fixedVerb = toThirdPersonVerb(verb)
      return {
        replacement: `${subject} ${fixedVerb}`,
        reasonZh: `第三人称单数主语「${subject}」后的谓语动词应使用单数形式「${fixedVerb}」。`,
        reasonEn: `Third-person singular subject "${subject}" requires "${fixedVerb}".`,
      }
    },
  },
  {
    id: 'sva-i-verb',
    category: 'grammar',
    pattern: /\b(I)\s+(is|are|has|doesn't|does not)\b/g,
    replace: (match) => {
      const map: Record<string, string> = {
        'is': 'am',
        'are': 'am',
        'has': 'have',
        'doesn\'t': 'don\'t',
        'does not': 'do not',
      }
      const fixed = map[match[2].toLowerCase()]
      if (!fixed) {
        return null
      }
      return {
        replacement: `I ${fixed}`,
        reasonZh: `第一人称主语「I」应与「${fixed}」搭配，而非「${match[2]}」。`,
        reasonEn: `Subject "I" should be paired with "${fixed}" instead of "${match[2]}".`,
      }
    },
  },
  {
    id: 'sva-plural-verb',
    category: 'grammar',
    pattern: /\b(we|they|you)\s+(is|was|has|doesn't|does not)\b/gi,
    replace: (match) => {
      const map: Record<string, string> = {
        'is': 'are',
        'was': 'were',
        'has': 'have',
        'doesn\'t': 'don\'t',
        'does not': 'do not',
      }
      const fixed = map[match[2].toLowerCase()]
      if (!fixed) {
        return null
      }
      return {
        replacement: `${match[1]} ${fixed}`,
        reasonZh: `主语「${match[1]}」应搭配复数/第二人称动词「${fixed}」。`,
        reasonEn: `Subject "${match[1]}" takes "${fixed}" instead of "${match[2]}".`,
      }
    },
  },
  {
    id: 'there-is-plural',
    category: 'grammar',
    pattern: /\b(there)\s+is\s+(many|several|some|few|two|three|four|five|six|seven|eight|nine|ten|lots of|a lot of|various|multiple|numerous)\b/gi,
    replace: match => ({
      replacement: `${match[1]} are ${match[2]}`,
      reasonZh: `后接复数限定词「${match[2]}」，there be 句型应使用 there are。`,
      reasonEn: `Use "there are" before plural quantifier "${match[2]}".`,
    }),
  },
  {
    id: 'aux-past-verb',
    category: 'grammar',
    pattern: /\b(didn't|did not|doesn't|does not|don't|do not)\s+(went|came|saw|ate|took|made|did|had|got|knew|thought|felt|found|told|said|gave|kept|left|brought|bought|wrote|spoke|ran|began|drank|slept|drove|met|paid|sent|spent|built|won|lost|was|were)\b/gi,
    replace: (match) => {
      const base = PAST_TO_BASE[match[2].toLowerCase()]
      if (!base) {
        return null
      }
      return {
        replacement: `${match[1]} ${base}`,
        reasonZh: `助动词「${match[1]}」之后必须接动词原形「${base}」，不能使用过去式「${match[2]}」。`,
        reasonEn: `After auxiliary "${match[1]}", use the base verb "${base}" instead of "${match[2]}".`,
      }
    },
  },
  {
    id: 'modal-to-verb',
    category: 'grammar',
    pattern: /\b(will|would|can|could|should|must|may|might)\s+to\s+([a-z]+)\b/gi,
    replace: match => ({
      replacement: `${match[1]} ${match[2]}`,
      reasonZh: `情态动词「${match[1]}」后直接接动词原形，不需要加 to。`,
      reasonEn: `Modal verb "${match[1]}" is followed directly by the base verb without "to".`,
    }),
  },
  {
    id: 'modal-past-or-ing',
    category: 'grammar',
    pattern: /\b(will|would|can|could|should|must|may|might)\s+(went|came|saw|ate|took|made|did|had|got|wrote|spoke|going|having|being)\b/gi,
    replace: (match) => {
      const raw = match[2].toLowerCase()
      const base = PAST_TO_BASE[raw] || (raw === 'going' ? 'go' : raw === 'having' ? 'have' : raw === 'being' ? 'be' : null)
      if (!base) {
        return null
      }
      return {
        replacement: `${match[1]} ${base}`,
        reasonZh: `情态动词「${match[1]}」后应接动词原形「${base}」。`,
        reasonEn: `Modal verb "${match[1]}" must be followed by base verb "${base}".`,
      }
    },
  },
  {
    id: 'perfect-tense-participle',
    category: 'grammar',
    pattern: /\b(have|has|had)\s+(went|saw|ate|took|did|wrote|spoke|drank|drove|began|knew|gave|broke|chose|fell|flew|forgot|grew|hid|rode|rose|shook|stole|swam|threw|woke|wore)\b/gi,
    replace: (match) => {
      const pp = PAST_TO_PARTICIPLE[match[2].toLowerCase()]
      if (!pp) {
        return null
      }
      return {
        replacement: `${match[1]} ${pp}`,
        reasonZh: `完成时「${match[1]} + 过去分词」应使用「${pp}」，而非过去式「${match[2]}」。`,
        reasonEn: `Perfect tense "${match[1]}" requires the past participle "${pp}" instead of "${match[2]}".`,
      }
    },
  },
  {
    id: 'although-but',
    category: 'grammar',
    pattern: /\b(although|though)\b([^.!?;\n]{1,90}?),\s*but\b/gi,
    replace: match => ({
      replacement: `${match[1]}${match[2]},`,
      reasonZh: `英语中「${match[1]}」与「but」不能同时出现在同一句中，删除 but 即可。`,
      reasonEn: `Do not use "${match[1]}" and "but" together in the same sentence; remove "but".`,
    }),
  },
  {
    id: 'because-so',
    category: 'grammar',
    pattern: /\b(because)\b([^.!?;\n]{1,90}?),\s*so\b/gi,
    replace: match => ({
      replacement: `${match[1]}${match[2]},`,
      reasonZh: '英语中「because」与「so」不能连用，删除 so 即可。',
      reasonEn: 'Do not use "because" and "so" together in the same sentence; remove "so".',
    }),
  },
  {
    id: 'double-comparative',
    category: 'grammar',
    pattern: /\b(more)\s+(better|worse|bigger|smaller|faster|slower|easier|harder|cheaper|higher|lower|longer|shorter|older|younger|stronger|weaker|smarter|happier|nicer|larger|closer|earlier|later|simpler)\b/gi,
    replace: match => ({
      replacement: preserveCase(match[1], match[2]),
      reasonZh: `「${match[2]}」本身已是比较级，不能再加 more（避免双重比较级）。`,
      reasonEn: `"${match[2]}" is already a comparative; avoid double comparative with "more".`,
    }),
  },
  {
    id: 'double-superlative',
    category: 'grammar',
    pattern: /\b(most)\s+(best|worst|biggest|smallest|fastest|easiest|hardest|highest|lowest|largest|oldest)\b/gi,
    replace: match => ({
      replacement: preserveCase(match[1], match[2]),
      reasonZh: `「${match[2]}」本身已是最高级，不能再加 most。`,
      reasonEn: `"${match[2]}" is already a superlative; avoid double superlative with "most".`,
    }),
  },
  {
    id: 'discuss-about',
    category: 'grammar',
    pattern: /\b(discuss(?:es|ed|ing)?)\s+about\b/gi,
    replace: match => ({
      replacement: match[1],
      reasonZh: 'discuss 是及物动词，直接接宾语，不需要加 about。',
      reasonEn: '"discuss" is transitive and takes a direct object without "about".',
    }),
  },
  {
    id: 'marry-with',
    category: 'grammar',
    pattern: /\b(marry|marries|married)\s+with\b/gi,
    replace: (match) => {
      const verb = match[1]
      if (verb.toLowerCase() === 'married') {
        return {
          replacement: `${verb} to`,
          reasonZh: '表示“与某人结婚”用 be married to，而非 married with。',
          reasonEn: 'Use "married to" rather than "married with".',
        }
      }
      return {
        replacement: verb,
        reasonZh: 'marry 为及物动词，直接接宾语，不需要加 with。',
        reasonEn: '"marry" is transitive; omit "with".',
      }
    },
  },
  {
    id: 'return-back',
    category: 'grammar',
    pattern: /\b(return(?:s|ed|ing)?)\s+back\b/gi,
    replace: match => ({
      replacement: match[1],
      reasonZh: 'return 本身已包含“返回”之意，与 back 语义重复。',
      reasonEn: '"return" already means "go back"; "back" is redundant.',
    }),
  },
  {
    id: 'repeat-again',
    category: 'grammar',
    pattern: /\b(repeat(?:s|ed|ing)?)\s+again\b/gi,
    replace: match => ({
      replacement: match[1],
      reasonZh: 'repeat 本身已包含“再次”之意，与 again 语义重复。',
      reasonEn: '"repeat" already means "do again"; "again" is redundant.',
    }),
  },
  {
    id: 'go-to-home',
    category: 'grammar',
    pattern: /\b(go|goes|went|going|come|comes|came|get|gets|got|arrive|arrives|arrived)\s+to\s+(home|abroad|here|there|upstairs|downstairs)\b/gi,
    replace: match => ({
      replacement: `${match[1]} ${match[2]}`,
      reasonZh: `「${match[2]}」在此作地点副词，前面不加介词 to。`,
      reasonEn: `"${match[2]}" acts as an adverb of place here; omit "to".`,
    }),
  },
  {
    id: 'listen-without-to',
    category: 'grammar',
    pattern: /\b(listen(?:s|ed|ing)?)\s+(music|the music|me|him|her|them|us|this|that)\b/gi,
    replace: match => ({
      replacement: `${match[1]} to ${match[2]}`,
      reasonZh: 'listen 为不及物动词，接宾语时必须加介词 to（listen to）。',
      reasonEn: '"listen" is intransitive; add "to" before the object.',
    }),
  },
  {
    id: 'arrive-to',
    category: 'grammar',
    pattern: /\b(arrive(?:s|ed|ing)?)\s+to\b/gi,
    replace: match => ({
      replacement: `${match[1]} at`,
      reasonZh: 'arrive 不与 to 搭配，接具体地点用 arrive at，接城市/国家用 arrive in。',
      reasonEn: 'Use "arrive at" (specific place) or "arrive in" (city/country) instead of "arrive to".',
    }),
  },
  {
    id: 'depend-of',
    category: 'grammar',
    pattern: /\b(depend(?:s|ed|ing)?)\s+of\b/gi,
    replace: match => ({
      replacement: `${match[1]} on`,
      reasonZh: '固定搭配为 depend on，而非 depend of。',
      reasonEn: 'The correct preposition is "depend on", not "depend of".',
    }),
  },
  {
    id: 'interested-on',
    category: 'grammar',
    pattern: /\b(interested)\s+on\b/gi,
    replace: match => ({
      replacement: `${match[1]} in`,
      reasonZh: '固定搭配为 interested in，而非 interested on。',
      reasonEn: 'The correct collocation is "interested in".',
    }),
  },
  {
    id: 'look-forward-to-gerund',
    category: 'grammar',
    pattern: /\b(look(?:s|ed|ing)?\s+forward\s+to)\s+(see|hear|meet|work|receive|visit|talk|get|have|go|learn|join)\b/gi,
    replace: (match) => {
      const gerund = toGerund(match[2])
      return {
        replacement: `${match[1]} ${gerund}`,
        reasonZh: `look forward to 中的 to 是介词，后接动名词「${gerund}」而非动词原形。`,
        reasonEn: 'In "look forward to", "to" is a preposition and requires a gerund (-ing).',
      }
    },
  },
  {
    id: 'explain-me',
    category: 'grammar',
    pattern: /\b(explain(?:s|ed|ing)?)\s+(me|him|her|us|them)\b/gi,
    replace: match => ({
      replacement: `${match[1]} to ${match[2]}`,
      reasonZh: 'explain 后接对象（人）时必须加介词 to（explain to sb.）。',
      reasonEn: 'Use "explain to someone", not "explain someone".',
    }),
  },
  {
    id: 'spend-time-to-do',
    category: 'grammar',
    pattern: /\b(spend(?:s|ing)?|spent)\s+((?:(?:a lot of|lots of|too much|much|some|more|most of the|my|his|her|our|their|\d+\s+(?:hours|minutes|days|weeks))\s+)?time)\s+to\s+(do|eat|live|work|study|read|write|watch|play|learn|make|take|use|speak|travel|buy|find|wait)\b/gi,
    replace: (match) => {
      const gerund = toGerund(match[3])
      return {
        replacement: `${match[1]} ${match[2]} ${gerund}`,
        reasonZh: `固定句型为 spend time doing sth.，此处应使用动名词「${gerund}」。`,
        reasonEn: `Use "spend time ${gerund}" instead of "spend time to ${match[3]}".`,
      }
    },
  },
  {
    id: 'uncountable-plurals',
    category: 'grammar',
    pattern: /\b(informations|advices|equipments|furnitures|homeworks|knowledges|luggages|baggages|newses|childs|mans|womans)\b/gi,
    replace: (match) => {
      const fixed = UNCOUNTABLE_PLURAL_MAP[match[1].toLowerCase()]
      if (!fixed) {
        return null
      }
      return {
        replacement: preserveCase(match[1], fixed),
        reasonZh: `「${match[1]}」形式有误，正确拼写/不可数形式应为「${fixed}」。`,
        reasonEn: `"${match[1]}" is incorrect; use "${fixed}".`,
      }
    },
  },
  {
    id: 'sva-singular-noun-phrase',
    category: 'grammar',
    pattern: /\b(the\s+(?:(?:most|least)\s+[a-z]+\s+|(?:best|worst|main|key|only|first|last|biggest|greatest|next|whole|single|primary|major|central|ultimate|real|true|core|essential|important)\s+)?(?:thing|way|reason|point|part|problem|issue|question|answer|goal|step|idea|fact|truth|rule|plan|result|difference|challenge|secret|solution|benefit|advantage|disadvantage|purpose|meaning|value|choice|decision|mistake|experience|moment|journey|life|world|time|money|work|news|information|advice|progress|knowledge|research|evidence|equipment|furniture|weather|music|water|air|food))\s+(are|were|have|don't|do not)\b/gi,
    replace: (match) => {
      const map: Record<string, string> = {
        'are': 'is',
        'were': 'was',
        'have': 'has',
        'don\'t': 'doesn\'t',
        'do not': 'does not',
      }
      const fixed = map[match[2].toLowerCase()]
      if (!fixed) {
        return null
      }
      return {
        replacement: `${match[1]} ${fixed}`,
        reasonZh: `单数主语「${match[1]}」应搭配单数谓语动词「${fixed}」，而非复数形式「${match[2]}」。`,
        reasonEn: `Singular subject "${match[1]}" requires singular verb "${fixed}" instead of "${match[2]}".`,
      }
    },
  },
  {
    id: 'sva-indefinite-pronoun',
    category: 'grammar',
    pattern: /\b(everyone|everybody|everything|someone|somebody|something|anyone|anybody|anything|no one|nobody|nothing)\s+(are|were|have|don't|do not|go|need|want|like|know|make|think)\b/gi,
    replace: (match) => {
      const fixedVerb = toThirdPersonVerb(match[2])
      return {
        replacement: `${match[1]} ${fixedVerb}`,
        reasonZh: `不定代词「${match[1]}」作主语时视为第三人称单数，谓语动词应使用「${fixedVerb}」。`,
        reasonEn: `Indefinite pronoun "${match[1]}" is singular and takes "${fixedVerb}".`,
      }
    },
  },
  {
    id: 'sva-one-of-the',
    category: 'grammar',
    pattern: /\b(one of the\s+(?:[a-z]+\s+){0,2}[a-z]+(?:\s+to\s+[a-z]+)?)\s+(are|were|have|don't|do not)\b/gi,
    replace: (match) => {
      const map: Record<string, string> = {
        'are': 'is',
        'were': 'was',
        'have': 'has',
        'don\'t': 'doesn\'t',
        'do not': 'does not',
      }
      const fixed = map[match[2].toLowerCase()]
      if (!fixed) {
        return null
      }
      return {
        replacement: `${match[1]} ${fixed}`,
        reasonZh: `「one of the ...」的核心主语是单数 one，谓语动词应使用「${fixed}」。`,
        reasonEn: `"one of the ..." has singular head "one" and takes "${fixed}".`,
      }
    },
  },
  {
    id: 'sva-this-that-singular',
    category: 'grammar',
    pattern: /\b((?:this|that)\s+(?:thing|way|reason|problem|issue|question|goal|idea|plan|result|challenge|solution|decision|experience|moment|journey|method|approach|book|person|student|project|system|feature|change|step))\s+(are|were|have|don't|do not)\b/gi,
    replace: (match) => {
      const map: Record<string, string> = {
        'are': 'is',
        'were': 'was',
        'have': 'has',
        'don\'t': 'doesn\'t',
        'do not': 'does not',
      }
      const fixed = map[match[2].toLowerCase()]
      if (!fixed) {
        return null
      }
      return {
        replacement: `${match[1]} ${fixed}`,
        reasonZh: `单数指示词短语「${match[1]}」应搭配单数谓语动词「${fixed}」。`,
        reasonEn: `Singular subject "${match[1]}" takes "${fixed}" instead of "${match[2]}".`,
      }
    },
  },
  {
    id: 'sva-these-those-plural',
    category: 'grammar',
    pattern: /\b((?:these|those)\s+[a-z]+s)\s+(is|was|has|doesn't|does not)\b/gi,
    replace: (match) => {
      const map: Record<string, string> = {
        'is': 'are',
        'was': 'were',
        'has': 'have',
        'doesn\'t': 'don\'t',
        'does not': 'do not',
      }
      const fixed = map[match[2].toLowerCase()]
      if (!fixed) {
        return null
      }
      return {
        replacement: `${match[1]} ${fixed}`,
        reasonZh: `复数主语「${match[1]}」应搭配复数谓语动词「${fixed}」。`,
        reasonEn: `Plural subject "${match[1]}" takes "${fixed}" instead of "${match[2]}".`,
      }
    },
  },
  {
    id: 'verb-requires-gerund',
    category: 'grammar',
    pattern: /\b(keep|keeps|kept|keeping|enjoy|enjoys|enjoyed|enjoying|avoid|avoids|avoided|avoiding|finish|finishes|finished|finishing|practice|practices|practiced|practicing|practise|practises|practised|mind|minds|minded|consider|considers|considered|imagine|imagines|imagined|quit|quits|delay|delays|delayed|postpone|postpones|postponed|admit|admits|admitted|deny|denies|denied|risk|risks|risked|suggest|suggests|suggested|recommend|recommends|recommended)\s+(?:to\s+)?(learn|work|study|read|write|watch|play|make|take|do|go|come|try|use|speak|talk|walk|run|eat|drink|sleep|live|move|grow|think|ask|give|get|find|wait|sit|drive|buy|sell|pay|send|build|help|improve|smile|laugh|cry|sing|dance|swim|cook|travel|share|listen|believe|appreciate|become|explore|create)\b/gi,
    replace: (match) => {
      const gerund = toGerund(match[2])
      return {
        replacement: `${match[1]} ${gerund}`,
        reasonZh: `动词「${match[1]}」后接动词作宾语/补语时必须使用动名词形式「${gerund}」（${match[1]} doing），不能直接接动词原形或 to do。`,
        reasonEn: `"${match[1]}" must be followed by a gerund ("${match[1]} ${gerund}"), not a bare verb or infinitive.`,
      }
    },
  },
  {
    id: 'every-each-plural',
    category: 'grammar',
    pattern: /\b(every|each)\s+(experiences|challenges|moments|steps|things|students|days|years|times|persons|friends|books|questions|problems|ideas|ways|reasons|choices|decisions|mistakes)\b/gi,
    replace: (match) => {
      const plural = match[2]
      const singular = plural.toLowerCase() === 'persons' ? 'person' : plural.slice(0, -1)
      return {
        replacement: `${match[1]} ${preserveCase(plural, singular)}`,
        reasonZh: `「${match[1]}」后应接可数名词单数「${singular}」，而非复数「${plural}」。`,
        reasonEn: `"${match[1]}" takes a singular countable noun ("${singular}"), not "${plural}".`,
      }
    },
  },
  {
    id: 'one-of-the-singular',
    category: 'grammar',
    pattern: /\b(one of the(?:\s+(?:most|least)\s+[a-z]+|\s+(?:best|worst|biggest|greatest|main|key|largest))?)\s+(thing|way|reason|problem|question|challenge|moment|step|friend|book|student|person|country|city|movie|song|idea|choice|decision|mistake|experience|factor|method|tool|language|skill)\b/gi,
    replace: (match) => {
      const noun = match[2]
      const lower = noun.toLowerCase()
      const plural = lower === 'person'
        ? 'people'
        : lower === 'country'
          ? 'countries'
          : lower === 'city'
            ? 'cities'
            : `${noun}s`
      return {
        replacement: `${match[1]} ${preserveCase(noun, plural)}`,
        reasonZh: `「one of the + 复数名词」表示“……之一”，此处「${noun}」应使用复数形式「${plural}」。`,
        reasonEn: `"one of the" must be followed by a plural noun ("${plural}").`,
      }
    },
  },
  {
    id: 'be-bare-verb',
    category: 'grammar',
    pattern: /\b(am|is|are|was|were)\s+(go|come|eat|drink|sleep|walk|talk|write|speak|listen|wait|study|play|learn|try|think|sit|swim|drive|cook|travel|laugh|cry|smile)\b/gi,
    replace: (match) => {
      const gerund = toGerund(match[2])
      return {
        replacement: `${match[1]} ${gerund}`,
        reasonZh: `be 动词「${match[1]}」不能直接接动词原形「${match[2]}」，进行时态应改为「${match[1]} ${gerund}」。`,
        reasonEn: `Do not use base verb "${match[2]}" directly after "${match[1]}"; use "${match[1]} ${gerund}".`,
      }
    },
  },
  {
    id: 'to-inflected-verb',
    category: 'grammar',
    pattern: /\bto\s+(goes|went|came|saw|ate|took|made|did|had|got|wrote|spoke|ran|began|drank|drove|knew|gave|works|learns|stays|loses|tries|leads|believes|enjoys|becomes|teaches)\b/gi,
    replace: (match, fullText) => {
      const before = fullText.slice(Math.max(0, match.index - 24), match.index)
      if (/\b(?:forward|used|accustomed|dedicated|committed|devoted)\s+$/i.test(before)) {
        return null
      }
      const map: Record<string, string> = {
        ...PAST_TO_BASE,
        goes: 'go',
        works: 'work',
        learns: 'learn',
        stays: 'stay',
        loses: 'lose',
        tries: 'try',
        leads: 'lead',
        believes: 'believe',
        enjoys: 'enjoy',
        becomes: 'become',
        teaches: 'teach',
      }
      const base = map[match[1].toLowerCase()]
      if (!base) {
        return null
      }
      return {
        replacement: `to ${base}`,
        reasonZh: `不定式「to + 动词原形」后不能使用变形动词「${match[1]}」，应改为「to ${base}」。`,
        reasonEn: `Infinitive "to" requires the base verb "to ${base}" instead of "${match[1]}".`,
      }
    },
  },
  {
    id: 'many-uncountable',
    category: 'grammar',
    pattern: /\b(many)\s+(information|advice|homework|water|money|work|progress|knowledge|furniture|equipment|luggage|evidence|research)\b/gi,
    replace: match => ({
      replacement: `${preserveCase(match[1], 'much')} ${match[2]}`,
      reasonZh: `「${match[2]}」为不可数名词，应使用 much 或 a lot of 修饰，而非 many。`,
      reasonEn: `"${match[2]}" is uncountable; use "much" or "a lot of" instead of "many".`,
    }),
  },
  {
    id: 'much-plural-countable',
    category: 'grammar',
    pattern: /\b(much)\s+(people|friends|books|students|things|questions|problems|challenges|steps|changes|experiences|moments|ways|ideas)\b/gi,
    replace: match => ({
      replacement: `${preserveCase(match[1], 'many')} ${match[2]}`,
      reasonZh: `「${match[2]}」为复数可数名词，应使用 many 修饰，而非 much。`,
      reasonEn: `"${match[2]}" is a plural countable noun; use "many" instead of "much".`,
    }),
  },
  {
    id: 'can-able-to',
    category: 'grammar',
    pattern: /\b(can|could)\s+able\s+to\b/gi,
    replace: match => ({
      replacement: match[1],
      reasonZh: `「${match[1]}」与「be able to」语义重复且不可直接连用，保留「${match[1]}」即可。`,
      reasonEn: `Do not combine "${match[1]}" with "able to"; use "${match[1]}" alone or "be able to".`,
    }),
  },
  {
    id: 'confusable-your-youre',
    category: 'grammar',
    pattern: /\b(your)\s+(welcome|right|wrong|amazing|awesome|great|kind|doing|going|working|looking|ready|sure|late|early|here|there|not)\b/gi,
    replace: match => ({
      replacement: `${preserveCase(match[1], 'you\'re')} ${match[2]}`,
      reasonZh: `此处表示“你是/你正……”，应使用缩写「you're」（you are），而非物主代词「your」。`,
      reasonEn: `Use the contraction "you're" (you are) instead of possessive "your".`,
    }),
  },
  {
    id: 'confusable-their-there',
    category: 'grammar',
    pattern: /\b(their)\s+(is|are|was|were|will be|has been|have been)\b/gi,
    replace: match => ({
      replacement: `${preserveCase(match[1], 'there')} ${match[2]}`,
      reasonZh: `存在句应使用「there ${match[2]}」，而非物主代词「their」。`,
      reasonEn: `Use existential "there ${match[2]}" instead of possessive "their".`,
    }),
  },
  {
    id: 'confusable-there-their',
    category: 'grammar',
    pattern: /\b(there)\s+(own|best|abilities|lives|work|house|car|children|parents|friends|efforts|goals|dreams|mistakes)\b/gi,
    replace: match => ({
      replacement: `${preserveCase(match[1], 'their')} ${match[2]}`,
      reasonZh: `修饰名词「${match[2]}」表示“他们的”，应使用物主代词「their」而非「there」。`,
      reasonEn: `Use possessive "their ${match[2]}" instead of "there".`,
    }),
  },
  {
    id: 'confusable-its-contraction',
    category: 'grammar',
    pattern: /\b(its)\s+(a|an|very|really|so|too|not|been|going|time|important|hard|easy|good|great|true|clear|obvious|possible|impossible|necessary)\b/gi,
    replace: match => ({
      replacement: `${preserveCase(match[1], 'it\'s')} ${match[2]}`,
      reasonZh: `此处表示“它是/它已经”，应使用缩写「it's」（it is / it has），而非物主代词「its」。`,
      reasonEn: `Use the contraction "it's" (it is / it has) instead of possessive "its".`,
    }),
  },
  {
    id: 'confusable-its-possessive',
    category: 'grammar',
    pattern: /\b(it's)\s+(own|value|meaning|purpose|impact|effect|benefits|advantages|disadvantages|limitations|quality|size|color|colour|name|way)\b/gi,
    replace: match => ({
      replacement: `${preserveCase(match[1], 'its')} ${match[2]}`,
      reasonZh: `表示“它的……”时应使用物主代词「its」（不带撇号），而非「it's」。`,
      reasonEn: `Use possessive "its" (no apostrophe) instead of "it's".`,
    }),
  },
  {
    id: 'confusable-then-than',
    category: 'grammar',
    pattern: /\b(better|worse|more|less|bigger|smaller|faster|slower|higher|lower|easier|harder|older|younger|longer|shorter|stronger|weaker|greater|rather|other)\s+then\b/gi,
    replace: match => ({
      replacement: `${match[1]} than`,
      reasonZh: `比较结构「${match[1]} than」应使用连词「than」，而非表示时间的「then」。`,
      reasonEn: `Use comparative conjunction "than" after "${match[1]}", not "then".`,
    }),
  },
  {
    id: 'modal-of-to-have',
    category: 'grammar',
    pattern: /\b(should|could|would|must|might)\s+of\b/gi,
    replace: match => ({
      replacement: `${match[1]} have`,
      reasonZh: `情态动词完成式应写作「${match[1]} have」，「${match[1]} of」是口语听写误写。`,
      reasonEn: `Use "${match[1]} have" instead of "${match[1]} of".`,
    }),
  },
  {
    id: 'confusable-loose-lose',
    category: 'grammar',
    pattern: /\b(never|don't|do not|didn't|did not|won't|will not|can't|cannot|not to|to|might|may|will|could)\s+loose\b/gi,
    replace: match => ({
      replacement: `${match[1]} lose`,
      reasonZh: '表示“失去/输掉”的动词拼写为「lose」，「loose」是形容词“松散的”。',
      reasonEn: 'Use the verb "lose" (misplace/forfeit) instead of adjective "loose".',
    }),
  },
  {
    id: 'confusable-effect-affect',
    category: 'grammar',
    pattern: /\b(will|would|can|could|may|might|should|to|directly|negatively|positively|greatly)\s+effect\s+(the|our|your|my|their|his|her|us|me|them|people|life|health|work|results|performance)\b/gi,
    replace: match => ({
      replacement: `${match[1]} affect ${match[2]}`,
      reasonZh: '此处作动词表示“影响”，应使用「affect」而非名词「effect」。',
      reasonEn: 'Use the verb "affect" (to influence) instead of the noun "effect".',
    }),
  },
  {
    id: 'confusable-advise-advice',
    category: 'grammar',
    pattern: /\b(good|great|useful|helpful|some|my|your|his|her|their|piece of|give\s+(?:me|you|him|her|us|them))\s+advise\b/gi,
    replace: match => ({
      replacement: `${match[1]} advice`,
      reasonZh: '此处需要名词“建议”，应拼写为「advice」（c）；「advise」（s）是动词。',
      reasonEn: 'Use the noun "advice" (with a c) instead of the verb "advise".',
    }),
  },
  {
    id: 'verb-missing-to',
    category: 'grammar',
    pattern: /\b(want|wants|wanted|decide|decides|decided|hope|hopes|hoped|plan|plans|planned|promise|promises|promised|refuse|refuses|refused|expect|expects|expected|manage|manages|managed|fail|fails|failed|offer|offers|offered|agree|agrees|agreed|afford|pretend|pretends|pretended)\s+(go|come|stay|learn|study|eat|sleep|live|speak|write|read|buy|know|see|meet|find|make|take|do|get|give|become|achieve|improve|explore|appreciate|believe|try|travel|build|grow|leave|tell|ask|hear|say|feel|think|understand|remember|forget|keep|lose|win)\b/gi,
    replace: match => ({
      replacement: `${match[1]} to ${match[2]}`,
      reasonZh: `动词「${match[1]}」后接另一个动词作宾语时需加不定式标记 to（${match[1]} to ${match[2]}）。`,
      reasonEn: `"${match[1]}" requires "to" before the following verb ("${match[1]} to ${match[2]}").`,
    }),
  },
  {
    id: 'causative-extra-to',
    category: 'grammar',
    pattern: /\b(make|makes|made|let|lets)\s+(me|him|her|us|them|you|it)\s+to\s+([a-z]+)\b/gi,
    replace: match => ({
      replacement: `${match[1]} ${match[2]} ${match[3]}`,
      reasonZh: `使役动词「${match[1]} + 宾语」后接不带 to 的动词原形（${match[1]} ${match[2]} ${match[3]}）。`,
      reasonEn: `Causative "${match[1]}" takes a bare infinitive without "to" ("${match[1]} ${match[2]} ${match[3]}").`,
    }),
  },
  {
    id: 'preposition-requires-gerund',
    category: 'grammar',
    pattern: /\b(without|instead of|by|good at|bad at|interested in|tired of|afraid of|capable of|responsible for|thank you for|thanks for|apologize for|succeed in|insist on|give up|gave up|end up|ended up|keep on|kept on)\s+(say|tell|ask|think|know|learn|work|study|read|write|speak|listen|wait|come|go|try|make|take|do|give|get|use|eat|live|run|walk|play|watch|share|buy|find|stay|leave|look|check)\b/gi,
    replace: (match) => {
      const gerund = toGerund(match[2])
      return {
        replacement: `${match[1]} ${gerund}`,
        reasonZh: `介词短语「${match[1]}」后接动词时必须使用动名词形式「${gerund}」。`,
        reasonEn: `After preposition "${match[1]}", use the gerund "${gerund}" instead of "${match[2]}".`,
      }
    },
  },
  {
    id: 'passive-wrong-participle',
    category: 'grammar',
    pattern: /\b(is|are|was|were|been|being|get|gets|got)\s+(wrote|spoke|took|gave|saw|ate|broke|chose|drove|fell|flew|forgot|grew|hid|knew|rode|shook|stole|threw|woke|wore|did|began|drank|swam)\b/gi,
    replace: (match) => {
      const pp = PAST_TO_PARTICIPLE[match[2].toLowerCase()]
      if (!pp) {
        return null
      }
      return {
        replacement: `${match[1]} ${pp}`,
        reasonZh: `被动语态「${match[1]} + 过去分词」应使用「${pp}」，而非过去式「${match[2]}」。`,
        reasonEn: `Passive voice requires past participle "${pp}" after "${match[1]}", not "${match[2]}".`,
      }
    },
  },
  {
    id: 'used-to-gerund',
    category: 'grammar',
    pattern: /\b(used to)\s+(going|living|working|eating|playing|studying|reading|writing|watching|making|taking|doing|running|walking|speaking|sleeping)\b/gi,
    replace: (match, fullText) => {
      const before = fullText.slice(Math.max(0, match.index - 20), match.index)
      if (/\b(?:am|is|are|was|were|be|been|get|gets|got|getting|become|became)\s+$/i.test(before)) {
        return null
      }
      const gerund = match[2].toLowerCase()
      const baseEntry = Object.entries(GERUND_MAP).find(([, g]) => g === gerund)
      if (!baseEntry) {
        return null
      }
      return {
        replacement: `${match[1]} ${baseEntry[0]}`,
        reasonZh: `表示“过去常常做某事”用「used to + 动词原形」（used to ${baseEntry[0]}）；若表示“习惯于”，前面需加 be/get。`,
        reasonEn: `Use "used to ${baseEntry[0]}" for past habits (or add "be/get" before "used to ${match[2]}").`,
      }
    },
  },
  {
    id: 'double-negative',
    category: 'grammar',
    pattern: /\b(don't|doesn't|didn't|can't|couldn't|won't|haven't|hasn't|hadn't|never)\s+(know|have|do|see|find|say|hear|want|need|buy|get|eat)\s+(nothing|nobody|nowhere)\b/gi,
    replace: (match) => {
      const map: Record<string, string> = {
        nothing: 'anything',
        nobody: 'anybody',
        nowhere: 'anywhere',
      }
      const fixed = map[match[3].toLowerCase()]
      if (!fixed) {
        return null
      }
      return {
        replacement: `${match[1]} ${match[2]} ${fixed}`,
        reasonZh: `避免双重否定：「${match[1]}」后应使用「${fixed}」而非「${match[3]}」。`,
        reasonEn: `Avoid double negative; use "${fixed}" instead of "${match[3]}" after "${match[1]}".`,
      }
    },
  },
  {
    id: 'between-you-and-i',
    category: 'grammar',
    pattern: /\b(between|for|with|to|from)\s+you\s+and\s+I\b/gi,
    replace: match => ({
      replacement: `${match[1]} you and me`,
      reasonZh: `介词「${match[1]}」后的代词应使用宾格「me」（${match[1]} you and me），而非主格「I」。`,
      reasonEn: `Use object pronoun "me" after preposition "${match[1]}" ("${match[1]} you and me").`,
    }),
  },
  {
    id: 'a-an-plural-noun',
    category: 'grammar',
    pattern: /\b(a|an)\s+(books|students|friends|things|days|years|problems|questions|ideas|ways|steps|challenges|moments|changes|apples|cars|houses|children|men|women)\b/gi,
    replace: (match) => {
      const plural = match[2].toLowerCase()
      const irregular: Record<string, string> = { children: 'child', men: 'man', women: 'woman' }
      const singular = irregular[plural] || match[2].slice(0, -1)
      return {
        replacement: `${match[1]} ${preserveCase(match[2], singular)}`,
        reasonZh: `不定冠词「${match[1]}」后只能接可数名词单数「${singular}」，不能接复数「${match[2]}」。`,
        reasonEn: `Indefinite article "${match[1]}" takes a singular noun ("${singular}"), not "${match[2]}".`,
      }
    },
  },
  {
    id: 'number-singular-noun',
    category: 'grammar',
    pattern: /\b(two|three|four|five|six|seven|eight|nine|ten)\s+(day|year|month|week|hour|minute|second|book|friend|student|person|thing|problem|question|idea|way|step|challenge|moment|change|apple|car|house|child|man|woman)\b(?!\s+(?:trip|plan|course|event|meeting|period|old|long|ago))/gi,
    replace: (match) => {
      const noun = match[2]
      const lower = noun.toLowerCase()
      const irregular: Record<string, string> = { person: 'people', child: 'children', man: 'men', woman: 'women' }
      const plural = irregular[lower] || `${noun}s`
      return {
        replacement: `${match[1]} ${preserveCase(noun, plural)}`,
        reasonZh: `数词「${match[1]}」大于 1，后面可数名词应使用复数形式「${plural}」。`,
        reasonEn: `After "${match[1]}", use the plural noun "${plural}".`,
      }
    },
  },
  {
    id: 'too-much-adjective',
    category: 'grammar',
    pattern: /\b(too much)\s+(good|bad|big|small|fast|slow|hard|easy|tired|busy|happy|sad|hot|cold|expensive|cheap|difficult|important|long|short|late|early|high|low)\b/gi,
    replace: match => ({
      replacement: `${preserveCase(match[1], 'much too')} ${match[2]}`,
      reasonZh: `修饰形容词「${match[2]}」不能用「too much」（用于修饰不可数名词），应改为「much too ${match[2]}」或「far too ${match[2]}」。`,
      reasonEn: `Use "much too ${match[2]}" (or "far too ${match[2]}") before an adjective, not "too much".`,
    }),
  },
  {
    id: 'most-of-bare-plural',
    category: 'grammar',
    pattern: /\b(most)\s+of\s+(people|students|friends|things|children|users|developers|teachers)\b/gi,
    replace: match => ({
      replacement: `${match[1]} ${match[2]}`,
      reasonZh: `泛指“大多数……”直接说「most ${match[2]}」；仅在后面带 the/my/these 等限定词时才用 most of the ...。`,
      reasonEn: `Say "most ${match[2]}" directly (use "most of" only before a determiner like "the/my/these").`,
    }),
  },
  {
    id: 'had-better-why-not-to',
    category: 'grammar',
    pattern: /\b(had better|why not|let's)\s+to\s+([a-z]+)\b/gi,
    replace: match => ({
      replacement: `${match[1]} ${match[2]}`,
      reasonZh: `「${match[1]}」后直接接动词原形，不需要加 to。`,
      reasonEn: `"${match[1]}" is followed directly by the base verb without "to".`,
    }),
  },
  {
    id: 'missing-space-after-punct',
    category: 'grammar',
    pattern: /([,;!?])([a-z])/gi,
    replace: match => ({
      replacement: `${match[1]} ${match[2]}`,
      reasonZh: `英文标点「${match[1]}」之后应保留一个空格。`,
      reasonEn: `Add a space after punctuation "${match[1]}".`,
    }),
  },
  {
    id: 'lowercase-pronoun-i',
    category: 'grammar',
    pattern: /(^|[\s([{"'])i(?=[\s,.;:!?)\]}"']|$)/g,
    replace: match => ({
      replacement: `${match[1]}I`,
      reasonZh: '英语第一人称代词「I」无论位于句中何处均需大写。',
      reasonEn: 'The pronoun "I" must always be capitalized in English.',
    }),
  },
  {
    id: 'space-before-punct',
    category: 'grammar',
    pattern: /\s+([,.!?;:])/g,
    replace: match => ({
      replacement: match[1],
      reasonZh: `英文标点「${match[1]}」前不应留空格。`,
      reasonEn: `Remove the extra space before "${match[1]}".`,
    }),
  },
]

const ENGLISH_IDIOMATIC_RULES: LocalRule[] = [
  {
    id: 'very-like',
    category: 'idiomatic',
    pattern: /\b(very|so)\s+(like|love|enjoy|miss|appreciate|agree|want|need)\b/gi,
    replace: (match) => {
      const verb = match[2].toLowerCase()
      const adverb = verb === 'agree' ? 'strongly' : (verb === 'appreciate' ? 'truly' : 'really')
      const fixed = `${preserveCase(match[1], adverb)} ${match[2]}`
      return {
        replacement: fixed,
        reasonZh: `英文中通常不用「${match[1]}」直接修饰动词「${match[2]}」，改用「${fixed}」更地道自然。`,
        reasonEn: `Avoid modifying "${match[2]}" directly with "${match[1]}"; "${fixed}" sounds much more natural.`,
      }
    },
  },
  {
    id: 'open-close-appliance',
    category: 'idiomatic',
    pattern: /\b(open|opens|opened|opening|close|closes|closed|closing)\s+(the\s+)?(light|lights|tv|television|computer|laptop|air conditioner|ac|fan|radio|heater|faucet|tap)\b/gi,
    replace: (match) => {
      const verbLower = match[1].toLowerCase()
      const isOpen = verbLower.startsWith('open')
      let turnVerb = 'turn'
      if (verbLower.endsWith('s')) {
        turnVerb = 'turns'
      }
      else if (verbLower.endsWith('ed')) {
        turnVerb = 'turned'
      }
      else if (verbLower.endsWith('ing')) {
        turnVerb = 'turning'
      }
      const particle = isOpen ? 'on' : 'off'
      const fixed = `${preserveCase(match[1], turnVerb)} ${particle} ${match[2] || ''}${match[3]}`
      return {
        replacement: fixed,
        reasonZh: `开关电器/灯具在英语中习惯用 turn on / turn off，而非直译的 open / close。`,
        reasonEn: `Use "turn ${particle}" rather than "${match[1]}" for lights and appliances.`,
      }
    },
  },
  {
    id: 'eat-medicine',
    category: 'idiomatic',
    pattern: /\b(eat|eats|ate|eating)\s+((?:some|the|my|his|her|your)\s+)?(medicine|pills|tablets|vitamins)\b/gi,
    replace: (match) => {
      const map: Record<string, string> = { eat: 'take', eats: 'takes', ate: 'took', eating: 'taking' }
      const verb = preserveCase(match[1], map[match[1].toLowerCase()] || 'take')
      return {
        replacement: `${verb} ${match[2] || ''}${match[3]}`,
        reasonZh: '“吃药”的英语地道搭配是 take medicine / pills，而非 eat medicine。',
        reasonEn: 'The idiomatic collocation is "take medicine/pills", not "eat".',
      }
    },
  },
  {
    id: 'drink-soup',
    category: 'idiomatic',
    pattern: /\b(drink|drinks|drank|drinking)\s+((?:some|the|a bowl of)\s+)?soup\b/gi,
    replace: (match) => {
      const map: Record<string, string> = { drink: 'have', drinks: 'has', drank: 'had', drinking: 'having' }
      const verb = preserveCase(match[1], map[match[1].toLowerCase()] || 'have')
      return {
        replacement: `${verb} ${match[2] || ''}soup`,
        reasonZh: '英语母语者通常用 have soup 或 eat soup 表示“喝汤”，较少说 drink soup。',
        reasonEn: 'Native speakers typically say "have soup" or "eat soup" rather than "drink soup".',
      }
    },
  },
  {
    id: 'make-photo',
    category: 'idiomatic',
    pattern: /\b(make|makes|made|making)\s+(a\s+|some\s+|many\s+)?(photo|photos|picture|pictures)\b/gi,
    replace: (match) => {
      const map: Record<string, string> = { make: 'take', makes: 'takes', made: 'took', making: 'taking' }
      const verb = preserveCase(match[1], map[match[1].toLowerCase()] || 'take')
      return {
        replacement: `${verb} ${match[2] || ''}${match[3]}`,
        reasonZh: '“拍照”的地道搭配是 take a photo / take pictures，而非 make a photo。',
        reasonEn: 'Use "take a photo/picture" instead of "make a photo/picture".',
      }
    },
  },
  {
    id: 'learn-knowledge',
    category: 'idiomatic',
    pattern: /\b(learn|learns|learned|learning)\s+((?:more|new|a lot of|much|useful)\s+)?knowledge\b/gi,
    replace: (match) => {
      const map: Record<string, string> = { learn: 'gain', learns: 'gains', learned: 'gained', learning: 'gaining' }
      const verb = preserveCase(match[1], map[match[1].toLowerCase()] || 'gain')
      return {
        replacement: `${verb} ${match[2] || ''}knowledge`,
        reasonZh: '“学习知识”在英文中常用 gain knowledge 或 acquire knowledge，避免中式直译 learn knowledge。',
        reasonEn: '"gain knowledge" or "acquire knowledge" is much more idiomatic than "learn knowledge".',
      }
    },
  },
  {
    id: 'play-phone',
    category: 'idiomatic',
    pattern: /\b(play|plays|played|playing)\s+((?:with\s+)?(?:my|his|her|your|the|a)\s+)?(phone|cellphone|mobile phone|smartphone)\b/gi,
    replace: (match) => {
      const map: Record<string, string> = { play: 'use', plays: 'uses', played: 'used', playing: 'using' }
      const verb = preserveCase(match[1], map[match[1].toLowerCase()] || 'use')
      const possessive = (match[2] || '').replace(/^with\s+/i, '')
      return {
        replacement: `${verb} ${possessive}${match[3]}`,
        reasonZh: '“玩手机”地道表达是 use one\'s phone / be on one\'s phone，而非直译 play phone。',
        reasonEn: 'Use "use one\'s phone" or "be on one\'s phone" instead of "play phone".',
      }
    },
  },
  {
    id: 'see-book',
    category: 'idiomatic',
    pattern: /\b(see|sees|saw|seeing|look at)\s+(a\s+|the\s+|this\s+|that\s+)?(book|books|novel|newspaper|magazine)\b/gi,
    replace: (match) => {
      const lower = match[1].toLowerCase()
      const verb = lower === 'seeing' ? 'reading' : lower === 'sees' ? 'reads' : 'read'
      return {
        replacement: `${preserveCase(match[1], verb)} ${match[2] || ''}${match[3]}`,
        reasonZh: '“看书/看报”在英语中应使用 read，而非 see 或 look at。',
        reasonEn: 'Use "read" rather than "see/look at" for books, novels, and newspapers.',
      }
    },
  },
  {
    id: 'according-to-my-opinion',
    category: 'idiomatic',
    pattern: /\baccording to my (?:opinion|view|point of view)\b/gi,
    replace: match => ({
      replacement: preserveCase(match[0], 'in my opinion'),
      reasonZh: '表达“在我看来”应说 in my opinion，according to 通常用于引用他人或资料来源。',
      reasonEn: 'Use "in my opinion" for your own view; "according to" is used for external sources.',
    }),
  },
  {
    id: 'in-my-opinion-i-think',
    category: 'idiomatic',
    pattern: /\b(in my opinion|personally),?\s+I think\b/gi,
    replace: match => ({
      replacement: match[1],
      reasonZh: `「${match[1]}」与「I think」语义重叠，保留其一表达更简洁地道。`,
      reasonEn: `"${match[1]}" and "I think" are redundant together; keep just one.`,
    }),
  },
  {
    id: 'big-weather',
    category: 'idiomatic',
    pattern: /\b(big|large)\s+(rain|snow|wind|storm)\b/gi,
    replace: (match) => {
      const noun = match[2].toLowerCase()
      const adj = noun === 'wind' ? 'strong' : 'heavy'
      return {
        replacement: `${preserveCase(match[1], adj)} ${match[2]}`,
        reasonZh: `形容天气强度习惯用 heavy rain/snow 或 strong wind，而非直译 ${match[1]} ${match[2]}。`,
        reasonEn: `Use "${adj} ${noun}" instead of "${match[1]} ${match[2]}".`,
      }
    },
  },
  {
    id: 'price-expensive',
    category: 'idiomatic',
    pattern: /\b(price|prices)\s+(is|are|was|were)\s+(very\s+|too\s+|so\s+)?(expensive|cheap)\b/gi,
    replace: (match) => {
      const adj = match[4].toLowerCase() === 'expensive' ? 'high' : 'low'
      return {
        replacement: `${match[1]} ${match[2]} ${match[3] || ''}${adj}`,
        reasonZh: '英语中物品用 expensive/cheap，而价格本身应搭配 high/low（the price is high/low）。',
        reasonEn: 'Items are expensive/cheap, whereas prices are "high" or "low".',
      }
    },
  },
  {
    id: 'make-big-progress',
    category: 'idiomatic',
    pattern: /\b(have|has|had|make|makes|made)\s+a\s+(big|great|huge)\s+progress\b/gi,
    replace: (match) => {
      const verbMap: Record<string, string> = {
        have: 'make',
        has: 'makes',
        had: 'made',
        make: 'make',
        makes: 'makes',
        made: 'made',
      }
      const verb = preserveCase(match[1], verbMap[match[1].toLowerCase()] || 'make')
      const adj = match[2].toLowerCase() === 'big' ? 'great' : match[2]
      return {
        replacement: `${verb} ${adj} progress`,
        reasonZh: 'progress 为不可数名词不能加 a，地道搭配是 make great/significant progress。',
        reasonEn: '"progress" is uncountable (no "a"); use "make great progress".',
      }
    },
  },
  {
    id: 'person-is-convenient',
    category: 'idiomatic',
    pattern: /\b(I am|I'm|you are|you're|he is|she is)\s+convenient\b/gi,
    replace: match => ({
      replacement: preserveCase(match[1], 'it is convenient for me'),
      reasonZh: 'convenient 不能以人作主语，地道句式为 It is convenient for sb. 或 if it works for you。',
      reasonEn: '"convenient" describes things/times, not people; use "it is convenient for...".',
    }),
  },
  {
    id: 'welcome-you-to',
    category: 'idiomatic',
    pattern: /\bwelcome\s+you\s+to\b/gi,
    replace: match => ({
      replacement: preserveCase(match[0], 'welcome to'),
      reasonZh: '表达“欢迎来到某地”直接说 welcome to ...，不加多余的 you。',
      reasonEn: 'Say "welcome to..." directly without "you".',
    }),
  },
  {
    id: 'under-the-help-of',
    category: 'idiomatic',
    pattern: /\bunder\s+the\s+help\s+of\b/gi,
    replace: match => ({
      replacement: preserveCase(match[0], 'with the help of'),
      reasonZh: '“在……的帮助下”地道搭配为 with the help of，而非直译 under the help of。',
      reasonEn: 'Use "with the help of" instead of "under the help of".',
    }),
  },
  {
    id: 'more-and-more-written',
    category: 'idiomatic',
    pattern: /\bmore and more\s+(people|students|users|companies|developers|researchers)\b/gi,
    replace: match => ({
      replacement: `${preserveCase(match[0], 'an increasing number of')} ${match[1]}`,
      reasonZh: '在正式或书面语境中，用 an increasing number of 替代 more and more 更地道凝练。',
      reasonEn: 'In polished writing, "an increasing number of" reads more naturally than "more and more".',
    }),
  },
  {
    id: 'very-thank-you',
    category: 'idiomatic',
    pattern: /\bvery\s+thank\s+you\b/gi,
    replace: match => ({
      replacement: preserveCase(match[0], 'thank you very much'),
      reasonZh: '英语中不说 very thank you，应使用 thank you very much 或 thank you so much。',
      reasonEn: 'Use "thank you very much" or "thank you so much" instead of "very thank you".',
    }),
  },
  {
    id: 'hardly-work',
    category: 'idiomatic',
    pattern: /\b(I|we|they|you|he|she)\s+hardly\s+(work|works|worked|study|studies|studied)\b/gi,
    replace: match => ({
      replacement: `${match[1]} ${match[2]} hard`,
      reasonZh: `「hardly ${match[2]}」意为“几乎不工作/学习”，若想表达“努力”，应说「${match[2]} hard」。`,
      reasonEn: `"hardly ${match[2]}" means "barely ${match[2]}"; use "${match[2]} hard" to mean working diligently.`,
    }),
  },
  {
    id: 'cost-me-time',
    category: 'idiomatic',
    pattern: /\bcost\s+(me|him|her|us|them|you)\s+(\d+|a|an|one|two|three|four|five|several|many|much|a lot of|some)\s+(hours?|minutes?|days?|weeks?|months?|years?)\b/gi,
    replace: match => ({
      replacement: `took ${match[1]} ${match[2]} ${match[3]}`,
      reasonZh: '表示“花费某人多少时间”地道动词是 take（It took me...），cost 多用于金钱或代价。',
      reasonEn: 'Use "take" (took) for time spent; "cost" is primarily used for money or effort/consequences.',
    }),
  },
]

const CHINESE_GRAMMAR_RULES: LocalRule[] = [
  {
    id: 'zh-duplicate-particle',
    category: 'grammar',
    pattern: /([的了在是把被])\1/g,
    replace: match => ({
      replacement: match[1],
      reasonZh: `存在重复虚词「${match[0]}」，建议保留单个「${match[1]}」。`,
      reasonEn: `Duplicate Chinese particle "${match[0]}"; keep a single "${match[1]}".`,
    }),
  },
  {
    id: 'zh-common-typos',
    category: 'grammar',
    pattern: /(做为|既使|一如即往|迫不急待|再接再励|莫名奇妙|水乳交容|走头无路|按步就班|不记其数|穿流不息|谈笑风声|一愁莫展|名列前矛)/g,
    replace: (match) => {
      const map: Record<string, string> = {
        做为: '作为',
        既使: '即使',
        一如即往: '一如既往',
        迫不急待: '迫不及待',
        再接再励: '再接再厉',
        莫名奇妙: '莫名其妙',
        水乳交容: '水乳交融',
        走头无路: '走投无路',
        按步就班: '按部就班',
        不记其数: '不计其数',
        穿流不息: '川流不息',
        谈笑风声: '谈笑风生',
        一愁莫展: '一筹莫展',
        名列前矛: '名列前茅',
      }
      const fixed = map[match[1]]
      if (!fixed) {
        return null
      }
      return {
        replacement: fixed,
        reasonZh: `常见错别字/成语误写，规范写法应为「${fixed}」。`,
        reasonEn: `Common Chinese typo; the standard spelling is "${fixed}".`,
      }
    },
  },
  {
    id: 'zh-de-adverb',
    category: 'grammar',
    pattern: /(认真|仔细|迅速|快速|慢慢|静静|努力|积极|认真仔细|顺利|成功|清晰|准确|悄悄|轻轻)的(学习|工作|阅读|思考|完成|解决|发展|运行|执行|前进|成长|回答|表达|离开|[走说看写听])/g,
    replace: match => ({
      replacement: `${match[1]}地${match[2]}`,
      reasonZh: `副词/状语「${match[1]}」修饰动词「${match[2]}」时，结构助词应使用「地」而非「的」。`,
      reasonEn: `Use adverbial particle "地" before verb "${match[2]}" instead of "的".`,
    }),
  },
  {
    id: 'zh-de-complement',
    category: 'grammar',
    pattern: /([跑说写做唱跳看听学]|工作|表现|完成)的(很好|很棒|很快|很慢|很清楚|不错|太快|太慢|非常好|极其出色)/g,
    replace: match => ({
      replacement: `${match[1]}得${match[2]}`,
      reasonZh: `动词「${match[1]}」后接程度/状态补语「${match[2]}」时，应使用「得」而非「的」。`,
      reasonEn: `Use complement particle "得" after verb "${match[1]}" instead of "的".`,
    }),
  },
]

const CHINESE_IDIOMATIC_RULES: LocalRule[] = [
  {
    id: 'zh-redundant-cause-result',
    category: 'idiomatic',
    pattern: /导致了(.{1,20}?)的结果/g,
    replace: match => ({
      replacement: `导致了${match[1]}`,
      reasonZh: '“导致……的结果”存在语义重复，精简为“导致……”更干练地道。',
      reasonEn: 'Avoid redundant phrasing; remove the trailing "的结果".',
    }),
  },
  {
    id: 'zh-redundant-about-around',
    category: 'idiomatic',
    pattern: /大约(.{1,8}?)左右/g,
    replace: match => ({
      replacement: `大约${match[1]}`,
      reasonZh: '“大约”与“左右”表意重复，保留其一更简洁自然。',
      reasonEn: '"大约" and "左右" are redundant together; keep one.',
    }),
  },
  {
    id: 'zh-redundant-can-able',
    category: 'idiomatic',
    pattern: /可以能够/g,
    replace: () => ({
      replacement: '能够',
      reasonZh: '“可以”与“能够”语义重复，保留其一即可。',
      reasonEn: 'Redundant modal verbs; keep one.',
    }),
  },
]

/**
 * 词级分词器：保留空白、英文单词、中文单字与标点，便于高精度 LCS Diff
 */
function tokenizeForDiff(text: string): string[] {
  return text.match(/[a-z0-9'’-]+|[\u4E00-\u9FFF]|\s+|[^\s\w\u4E00-\u9FFF]/gi) || []
}

/**
 * 按句切分（保留句末标点与空白），用于超长段落的二级 JS Diff 对齐
 */
function splitIntoSentences(text: string): string[] {
  return text.match(/[^.!?。！？\n]+(?:[.!?。！？]+|\n+)?|\n+/g) || [text]
}

/**
 * 核心词元数组 LCS Diff（纯 JS 计算）
 */
function diffTokenArrays(a: string[], b: string[]): DiffSegment[] {
  const n = a.length
  const m = b.length
  if (n === 0 && m === 0) {
    return []
  }
  if (n === 0) {
    return [{ type: 'insert', text: b.join('') }]
  }
  if (m === 0) {
    return [{ type: 'delete', text: a.join('') }]
  }

  const dp: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1
      }
      else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1]
      }
    }
  }

  const segments: DiffSegment[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      segments.push({ type: 'equal', text: a[i] })
      i++
      j++
    }
    else if (dp[i + 1][j] >= dp[i][j + 1]) {
      segments.push({ type: 'delete', text: a[i] })
      i++
    }
    else {
      segments.push({ type: 'insert', text: b[j] })
      j++
    }
  }
  while (i < n) {
    segments.push({ type: 'delete', text: a[i] })
    i++
  }
  while (j < m) {
    segments.push({ type: 'insert', text: b[j] })
    j++
  }
  return segments
}

/**
 * 合并相邻同类型 Diff 片段
 */
function mergeDiffSegments(rawSegments: DiffSegment[]): DiffSegment[] {
  const merged: DiffSegment[] = []
  for (const seg of rawSegments) {
    if (!seg.text) {
      continue
    }
    const prev = merged[merged.length - 1]
    if (prev && prev.type === seg.type && prev.category === seg.category && prev.issueId === seg.issueId) {
      prev.text += seg.text
    }
    else {
      merged.push({ ...seg })
    }
  }
  return merged
}

/**
 * 基于两级（句级 + 词级）LCS 的纯本地 JS Diff 算法（零依赖，绝不把未变动原文整体划删除线）
 */
export function computeWordDiff(
  original: string,
  corrected: string,
  issues: GrammarIssue[] = [],
): DiffSegment[] {
  if (original === corrected) {
    return original ? [{ type: 'equal', text: original }] : []
  }

  const a = tokenizeForDiff(original)
  const b = tokenizeForDiff(corrected)
  let rawSegments: DiffSegment[] = []

  if (a.length * b.length <= 250_000) {
    rawSegments = diffTokenArrays(a, b)
  }
  else {
    // 超长文本先按句对齐，再对每个差异句做词级 LCS Diff，保证未改动词绝不画删除线
    const sentsA = splitIntoSentences(original)
    const sentsB = splitIntoSentences(corrected)
    const sentDiff = diffTokenArrays(sentsA, sentsB)

    let idx = 0
    while (idx < sentDiff.length) {
      const cur = sentDiff[idx]
      const next = sentDiff[idx + 1]
      if (cur.type === 'delete' && next?.type === 'insert') {
        const subA = tokenizeForDiff(cur.text)
        const subB = tokenizeForDiff(next.text)
        if (subA.length * subB.length <= 250_000) {
          rawSegments.push(...diffTokenArrays(subA, subB))
        }
        else {
          rawSegments.push(cur, next)
        }
        idx += 2
      }
      else {
        rawSegments.push(cur)
        idx++
      }
    }
  }

  const merged = mergeDiffSegments(rawSegments)

  // 根据 issues 为每个修改块标记语义类别与对应的 issueId（用于点击弹出便利贴解析）
  const defaultCategory: GrammarIssueCategory = issues.length > 0 && issues.every(it => it.category === 'idiomatic')
    ? 'idiomatic'
    : 'grammar'

  const extractWords = (str: string) =>
    tokenizeForDiff(str.toLowerCase()).filter(tok => tok.trim().length > 0)

  const matchesSpan = (segText: string, spanText: string) => {
    const segTokens = extractWords(segText)
    const spanTokens = extractWords(spanText)
    if (segTokens.length === 0 || spanTokens.length === 0) {
      return false
    }
    const spanSet = new Set(spanTokens)
    return segTokens.every(tok => spanSet.has(tok))
  }

  for (const seg of merged) {
    if (seg.type === 'equal') {
      continue
    }
    const matched = issues.find((issue) => {
      return (seg.type === 'delete' && matchesSpan(seg.text, issue.original))
        || (seg.type === 'insert' && matchesSpan(seg.text, issue.suggestion))
    })
    if (matched) {
      seg.category = matched.category
      seg.issueId = matched.id
    }
    else {
      seg.category = defaultCategory
    }
  }

  // 对相邻的 delete/insert 变更块互相补全 issueId（例如多词替换或句末标点补全）
  for (let idx = 0; idx < merged.length; idx++) {
    const seg = merged[idx]
    if (seg.type === 'equal' || seg.issueId) {
      continue
    }
    const prev = merged[idx - 1]
    const next = merged[idx + 1]
    const prev2 = merged[idx - 2]
    if (prev && prev.type !== 'equal' && prev.issueId) {
      seg.issueId = prev.issueId
      seg.category = prev.category
    }
    else if (next && next.type !== 'equal' && next.issueId) {
      seg.issueId = next.issueId
      seg.category = next.category
    }
    else if (prev && prev.type === 'equal' && /^\s+$/.test(prev.text) && prev2 && prev2.type !== 'equal' && prev2.issueId) {
      seg.issueId = prev2.issueId
      seg.category = prev2.category
    }
    else if (issues.length > 0) {
      // 兜底匹配包含该字符片段的 issue（如句末句号 `.` 匹配 `yourself.`）
      const trimmed = seg.text.trim().toLowerCase()
      const fallback = trimmed
        ? issues.find(it => (seg.type === 'delete' ? it.original : it.suggestion).toLowerCase().includes(trimmed))
        : undefined
      if (fallback) {
        seg.issueId = fallback.id
        seg.category = fallback.category
      }
    }
  }

  return mergeDiffSegments(merged)
}

/**
 * 纯 JS 差异块提取器：从原文与润色稿中仅提取真正发生变化的最小短语对（未改动部分绝不纳入删除线）
 */
export function extractDiffHunks(
  original: string,
  corrected: string,
): Array<{ original: string, suggestion: string }> {
  const segments = computeWordDiff(original, corrected)
  const hunks: Array<{ original: string, suggestion: string }> = []

  let curDel = ''
  let curIns = ''

  const flush = () => {
    const o = curDel.trim()
    const s = curIns.trim()
    if ((o || s) && o !== s) {
      hunks.push({ original: o, suggestion: s })
    }
    curDel = ''
    curIns = ''
  }

  for (const seg of segments) {
    if (seg.type === 'equal') {
      // 若两个改动块之间只隔一个纯空格，归并为一个连续短语块，避免碎片化
      if ((curDel || curIns) && /^\s+$/.test(seg.text)) {
        curDel += seg.text
        curIns += seg.text
      }
      else {
        flush()
      }
    }
    else if (seg.type === 'delete') {
      curDel += seg.text
    }
    else {
      curIns += seg.text
    }
  }
  flush()

  return hunks
}

/**
 * 运行本地规则库（英文 / 中文）
 */
function runLocalRules(
  text: string,
  options: Pick<GrammarAnalyzeOptions, 'checkGrammar' | 'checkIdiomatic' | 'uiLocale'>,
): { correctedText: string, issues: GrammarIssue[] } {
  const isZhUI = !options.uiLocale || options.uiLocale.toLowerCase().startsWith('zh')
  const hasCjk = /[\u4E00-\u9FFF]/.test(text)
  const hasLatin = /[a-z]/i.test(text)

  const activeRules: LocalRule[] = []
  if (hasLatin) {
    if (options.checkGrammar) {
      activeRules.push(...ENGLISH_GRAMMAR_RULES)
    }
    if (options.checkIdiomatic) {
      activeRules.push(...ENGLISH_IDIOMATIC_RULES)
    }
  }
  if (hasCjk) {
    if (options.checkGrammar) {
      activeRules.push(...CHINESE_GRAMMAR_RULES)
    }
    if (options.checkIdiomatic) {
      activeRules.push(...CHINESE_IDIOMATIC_RULES)
    }
  }

  let current = text
  const issues: GrammarIssue[] = []

  for (const rule of activeRules) {
    const regex = new RegExp(rule.pattern.source, rule.pattern.flags)
    let match: RegExpExecArray | null
    const replacements: Array<{ start: number, end: number, original: string, replacement: string, reason: string }> = []

    while ((match = regex.exec(current)) !== null) {
      const evaluated = rule.replace(match, current)
      if (!evaluated) {
        continue
      }
      const original = match[0]
      if (evaluated.replacement === original) {
        continue
      }
      replacements.push({
        start: match.index,
        end: match.index + original.length,
        original,
        replacement: evaluated.replacement,
        reason: isZhUI ? evaluated.reasonZh : evaluated.reasonEn,
      })
      if (match[0].length === 0) {
        regex.lastIndex++
      }
    }

    if (replacements.length > 0) {
      // 从后向前应用，避免偏移错位
      for (let idx = replacements.length - 1; idx >= 0; idx--) {
        const item = replacements[idx]
        current = current.slice(0, item.start) + item.replacement + current.slice(item.end)
      }
      for (const item of replacements) {
        issues.push({
          id: `${rule.id}_${issues.length + 1}`,
          category: rule.category,
          original: item.original.trim(),
          suggestion: item.replacement.trim(),
          reason: item.reason,
        })
      }
    }
  }

  // 英文整句首字母大写与多句段落句末标点检查
  if (options.checkGrammar && hasLatin && !hasCjk) {
    const words = current.trim().split(/\s+/)
    if (words.length >= 3 && /^[a-z]/.test(current.trimStart())) {
      const leadingSpaces = current.length - current.trimStart().length
      const firstWordMatch = current.slice(leadingSpaces).match(/^[a-z]+/)
      if (firstWordMatch) {
        const origWord = firstWordMatch[0]
        const capWord = origWord[0].toUpperCase() + origWord.slice(1)
        current = current.slice(0, leadingSpaces) + capWord + current.slice(leadingSpaces + origWord.length)
        issues.push({
          id: `sentence_cap_${issues.length + 1}`,
          category: 'grammar',
          original: origWord,
          suggestion: capWord,
          reason: isZhUI
            ? '英文句子首字母需要大写。'
            : 'Capitalize the first letter of an English sentence.',
        })
      }
    }

    // 多句段落末尾遗漏句号检测（包含至少一个完整句末标点且结尾为字母/数字）
    const trimmedEnd = current.trimEnd()
    if (/[.!?]\s+[A-Z]/.test(trimmedEnd) && /[a-z0-9]$/i.test(trimmedEnd)) {
      const lastWordMatch = trimmedEnd.match(/([a-z0-9'’-]+)$/i)
      const lastWord = lastWordMatch ? lastWordMatch[1] : trimmedEnd.slice(-1)
      current = `${trimmedEnd}.`
      issues.push({
        id: `missing_terminal_period_${issues.length + 1}`,
        category: 'grammar',
        original: lastWord,
        suggestion: `${lastWord}.`,
        reason: isZhUI
          ? '多句英文段落末尾缺少句末标点，建议补全句号「.」。'
          : 'Missing terminal punctuation at the end of the paragraph; add a period ".".',
      })
    }
  }

  return { correctedText: current, issues }
}

/**
 * 尝试使用浏览器原生 Proofreader API（仅在单开「语法纠错」且浏览器支持时启用）
 */
async function tryBrowserProofreader(
  text: string,
  options: GrammarAnalyzeOptions,
): Promise<GrammarAnalysisResult | null> {
  const proofreaderAPI = (globalThis as any).Proofreader || (globalThis as any).ai?.proofreader
  if (!proofreaderAPI || typeof proofreaderAPI.create !== 'function') {
    return null
  }
  try {
    if (typeof proofreaderAPI.availability === 'function') {
      const avail = await proofreaderAPI.availability()
      if (avail !== 'available' && avail !== 'readily') {
        return null
      }
    }
    const instance = await proofreaderAPI.create({ signal: options.signal })
    const res = await instance.proofread(text, { signal: options.signal })
    instance.destroy?.()
    if (!res || typeof res.correctedInput !== 'string') {
      return null
    }
    const isZhUI = !options.uiLocale || options.uiLocale.toLowerCase().startsWith('zh')
    const issues: GrammarIssue[] = Array.isArray(res.corrections)
      ? res.corrections.map((c: any, idx: number) => ({
          id: `proofreader_${idx + 1}`,
          category: 'grammar' as const,
          original: typeof c.startIndex === 'number' && typeof c.endIndex === 'number'
            ? text.slice(c.startIndex, c.endIndex)
            : '',
          suggestion: String(c.correction || ''),
          reason: String(
            c.explanation
            || (isZhUI ? '浏览器端校对引擎检测到语法或拼写错误。' : 'Grammar or spelling error detected by on-device Proofreader.'),
          ),
        })).filter((item: GrammarIssue) => item.original || item.suggestion)
      : []

    const correctedText = res.correctedInput
    return {
      originalText: text,
      correctedText,
      issues,
      diffSegments: computeWordDiff(text, correctedText, issues),
      engine: 'proofreader',
      noIssues: correctedText.trim() === text.trim() && issues.length === 0,
    }
  }
  catch {
    return null
  }
}

/**
 * 尝试使用浏览器原生端侧 AI (Prompt API / LanguageModel) 进行深度语法与地道分析
 */
async function tryBrowserLanguageModel(
  text: string,
  options: GrammarAnalyzeOptions,
): Promise<GrammarAnalysisResult | null> {
  const aiObj = (globalThis as any).ai
  const lm = (globalThis as any).LanguageModel || aiObj?.languageModel
  if (!lm || typeof lm.create !== 'function') {
    return null
  }

  try {
    if (typeof lm.availability === 'function') {
      const avail = await lm.availability()
      if (avail !== 'available' && avail !== 'readily') {
        return null
      }
    }
    else if (typeof lm.capabilities === 'function') {
      const caps = await lm.capabilities()
      if (caps?.available !== 'readily' && caps?.available !== 'available') {
        return null
      }
    }

    const isZhUI = !options.uiLocale || options.uiLocale.toLowerCase().startsWith('zh')
    const reasonLang = isZhUI ? '简体中文' : 'English'
    const scopeParts: string[] = []
    if (options.checkGrammar) {
      scopeParts.push('grammar/spelling/punctuation errors (category: "grammar")')
    }
    if (options.checkIdiomatic) {
      scopeParts.push('unidiomatic/unnatural/Chinglish expressions (category: "idiomatic")')
    }

    const systemPrompt = [
      'You are an expert bilingual writing coach and grammar proofreader.',
      `Only inspect: ${scopeParts.join(' AND ')}.`,
      'Return ONLY a valid JSON object (no markdown fences, no extra prose) with this exact shape:',
      '{"correctedText":"<full corrected text>","issues":[{"category":"grammar"|"idiomatic","original":"<original span>","suggestion":"<improved span>","reason":"<concise explanation>"}]}',
      `Write every "reason" field in ${reasonLang}.`,
      'If the text is already completely correct and natural for the requested scope, return the original text as "correctedText" and an empty "issues" array [].',
    ].join('\n')

    const session = await lm.create({
      systemPrompt,
      signal: options.signal,
    })

    const raw = await session.prompt(`Analyze and improve the following text:\n\n${text}`, {
      signal: options.signal,
    })
    session.destroy?.()

    if (!raw || typeof raw !== 'string') {
      return null
    }

    // 防御性提取 JSON 主体
    const jsonMatch = raw.match(/\{[\s\S]*\}/)
    if (!jsonMatch) {
      return null
    }

    const parsed = JSON.parse(jsonMatch[0])
    if (!parsed || typeof parsed.correctedText !== 'string') {
      return null
    }

    const rawIssues: GrammarIssue[] = Array.isArray(parsed.issues)
      ? parsed.issues
          .map((item: any, idx: number) => {
            const cat: GrammarIssueCategory = item?.category === 'idiomatic' ? 'idiomatic' : 'grammar'
            return {
              id: `ai_${idx + 1}`,
              category: cat,
              original: String(item?.original || '').trim(),
              suggestion: String(item?.suggestion || '').trim(),
              reason: String(item?.reason || '').trim(),
            }
          })
          .filter((item: GrammarIssue) => {
            if (!item.original && !item.suggestion) {
              return false
            }
            if (item.category === 'grammar' && !options.checkGrammar) {
              return false
            }
            if (item.category === 'idiomatic' && !options.checkIdiomatic) {
              return false
            }
            return true
          })
      : []

    const correctedText = parsed.correctedText.trim() || text.trim()
    const noIssues = correctedText === text.trim() && rawIssues.length === 0

    return {
      originalText: text,
      correctedText,
      issues: rawIssues,
      diffSegments: computeWordDiff(text, correctedText, rawIssues),
      engine: 'browser-ai',
      noIssues,
    }
  }
  catch {
    return null
  }
}

/**
 * 统一入口：纯本地离线语法改错与地道润色
 */
export async function analyzeGrammar(
  text: string,
  options: GrammarAnalyzeOptions,
): Promise<GrammarAnalysisResult> {
  const cleanText = text.trim()
  const checkGrammar = options.checkGrammar || !options.checkIdiomatic
  const checkIdiomatic = options.checkIdiomatic

  if (!cleanText) {
    return {
      originalText: '',
      correctedText: '',
      issues: [],
      diffSegments: [],
      engine: 'local-rules',
      noIssues: true,
    }
  }

  // 1a. 若仅开启语法纠错且浏览器支持原生 Proofreader API，优先尝试
  if (checkGrammar && !checkIdiomatic) {
    const proofreadRes = await tryBrowserProofreader(cleanText, { ...options, checkGrammar, checkIdiomatic })
    if (proofreadRes) {
      return proofreadRes
    }
  }

  // 1b. 若浏览器端侧 Prompt API (LanguageModel) 已就绪，优先使用端侧大模型分析
  const aiRes = await tryBrowserLanguageModel(cleanText, { ...options, checkGrammar, checkIdiomatic })
  if (aiRes) {
    return aiRes
  }

  // 2. 降级使用本地高精准语法规则库 + 中式英语地道表达规则库（瞬时、100% 离线）
  const localRes = runLocalRules(cleanText, {
    checkGrammar,
    checkIdiomatic,
    uiLocale: options.uiLocale,
  })

  let finalText = localRes.correctedText
  const finalIssues = [...localRes.issues]
  let engine: GrammarEngineType = 'local-rules'

  // 3. 若开启了「地道润色」且提供了本地 Translator 回译能力，针对英文句子尝试本地回译润色对比
  const isEnglishText = /[a-z]/i.test(cleanText) && !/[\u4E00-\u9FFF]/.test(cleanText)
  const wordCount = cleanText.split(/\s+/).length
  if (checkIdiomatic && isEnglishText && wordCount >= 3 && options.backTranslate && !options.signal?.aborted) {
    try {
      const polished = await options.backTranslate(finalText)
      if (polished && !options.signal?.aborted) {
        const trimmedPolished = polished.trim()
        const normCurrent = finalText.toLowerCase().replace(/[^a-z0-9]/g, '')
        const normPolished = trimmedPolished.toLowerCase().replace(/[^a-z0-9]/g, '')
        const lenRatio = trimmedPolished.length / Math.max(finalText.length, 1)

        if (trimmedPolished && normPolished !== normCurrent && lenRatio >= 0.65 && lenRatio <= 1.45) {
          const isZhUI = !options.uiLocale || options.uiLocale.toLowerCase().startsWith('zh')
          // 使用纯 JS Diff 仅提取真正发生变化的最小短语块，避免把整段原文全部标删除线
          const hunks = extractDiffHunks(finalText, trimmedPolished)
          if (hunks.length > 0) {
            for (const hunk of hunks.slice(0, 12)) {
              finalIssues.push({
                id: `backtranslate_${finalIssues.length + 1}`,
                category: 'idiomatic',
                original: hunk.original,
                suggestion: hunk.suggestion,
                reason: isZhUI
                  ? '本地神经翻译语义回译对比发现可更自然地道的表达，仅标出差异片段供参考。'
                  : 'More natural phrasing identified via local on-device back-translation diff.',
              })
            }
            finalText = trimmedPolished
            engine = 'local-rules+backtranslate'
          }
        }
      }
    }
    catch {
      // 本地回译不可用时静默保留规则库结果
    }
  }

  return {
    originalText: cleanText,
    correctedText: finalText,
    issues: finalIssues,
    diffSegments: computeWordDiff(cleanText, finalText, finalIssues),
    engine,
    noIssues: finalText === cleanText && finalIssues.length === 0,
  }
}
