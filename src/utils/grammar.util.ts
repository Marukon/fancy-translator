/**
 * 纯本地离线语法纠错与地道润色引擎 (Offline Browser Grammar & Idiomatic Polish Engine)
 * 100% 本地运行，零外部网络与第三方 CDN 请求：
 * 1. 浏览器原生 Proofreader API 优先（支持与地道润色叠加，不再被默认跳过）；
 * 2. 浏览器端侧 Prompt API (LanguageModel) 支持结构化 JSON Schema 约束与 Diff 兜底对齐；
 * 3. 本地高精准规则引擎（带 URL/代码/邮箱保护区、多轮偏移合并与严格防误报守卫）；
 * 4. 本地打包的 Harper WASM 引擎（离线词性级英语语法 + 开放词表拼写纠错，零 CDN）；
 * 5. 可选本地 Translator 回译润色（带数字/否定极性/实体保真校验）；
 * 6. 基于精确字符偏移与顺序消费的词级 LCS Diff 算法 + 支持单条采纳与本地持久化忽略。
 */

import type { ProtectedRange } from './harper.util'
import { buildGrammarIgnoreKey } from './grammar-ignore.util'
import { runHarperCheck } from './harper.util'

export type GrammarIssueCategory = 'grammar' | 'idiomatic'

export type GrammarIssueSource = 'rule' | 'harper' | 'proofreader' | 'browser-ai' | 'backtranslate'

export interface GrammarIssue {
  id: string
  category: GrammarIssueCategory
  original: string
  suggestion: string
  reason: string
  /** 该条建议在 originalText 中的精确字符起止偏移 */
  start?: number
  end?: number
  /** 用于本地持久化忽略的稳定指纹 */
  ignoreKey?: string
  /** 来源引擎标记 */
  source?: GrammarIssueSource
}

export interface DiffSegment {
  type: 'equal' | 'delete' | 'insert'
  text: string
  category?: GrammarIssueCategory
  issueId?: string
}

export type GrammarEngineType
  = | 'browser-ai'
    | 'proofreader'
    | 'proofreader+idiomatic'
    | 'local-rules'
    | 'local-rules+harper'
    | 'local-rules+backtranslate'
    | 'local-rules+harper+backtranslate'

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
  /** 是否启用本地离线 Harper WASM 英语引擎（默认 true） */
  enableHarper?: boolean
  /** 已忽略建议的本地持久化指纹集合 */
  ignoredKeys?: ReadonlySet<string>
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

interface TrackedEdit {
  origStart: number
  origEnd: number
  curStart: number
  curEnd: number
  replacement: string
  category: GrammarIssueCategory
  reason: string
  ruleId: string
  source: GrammarIssueSource
}

interface CompiledLocalRule extends LocalRule {
  globalPattern: RegExp
}

interface TrackedEditCandidate {
  curStart: number
  curEnd: number
  replacement: string
  category: GrammarIssueCategory
  reason: string
  ruleId: string
  source: GrammarIssueSource
}

// 助动词 / 情态动词 / 使役动词 / 感官动词（包含缩略否定形式，避免误伤疑问句与否定句）
const PRECEDING_MODAL_OR_AUX = /\b(?:does|doesn't|did|didn't|do|don't|will|won't|would|wouldn't|can|can't|cannot|could|couldn't|should|shouldn't|must|mustn't|may|might|shall|shan't|let|lets|let's|make|makes|made|help|helps|helped|have|has|had|watch|watched|see|saw|hear|heard|feel|felt|to)\s+(?:not\s+)?$/i

// 虚拟语气前缀（如 if he were / wish it were / as if she were）
const PRECEDING_SUBJUNCTIVE_WERE = /\b(?:if|wish|wishes|wished|as if|as though|suppose|supposing|would rather|even if|only if)\b[^.!?;,\n]{0,36}$/i

// 要求/建议虚拟语气（如 suggest that he go / important that she study）
const PRECEDING_MANDATIVE_THAT = /\b(?:suggest|suggests|suggested|recommend|recommends|recommended|insist|insists|insisted|demand|demands|demanded|require|requires|required|request|requests|requested|propose|proposes|proposed|ask|asks|asked|urge|urges|urged|advise|advises|advised|important|essential|necessary|vital|crucial|imperative)\s+that\s+$/i

// 并列主语前缀（如 Both the music and the food are ...）
const PRECEDING_COMPOUND_CONJ = /\b(?:and|both|or|nor)\s+$/i

// 伪裂句前缀（如 All you have to do is wait / What I did was go）
const PRECEDING_PSEUDO_CLEFT = /\b(?:all|what|thing|step|way|goal|solution)\b[^.!?\n]{1,36}\b(?:do|did|does|need|needed|want|wanted)\s+$/i

// 名词化限定词前缀（如 the plan / a practice / in mind）
const PRECEDING_NOUN_DETERMINER = /\b(?:a|an|the|my|your|his|her|our|their|this|that|these|those|some|any|no|in|good|best|common|daily|without)\s+$/i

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
  'finish': 'finishes',
  'reach': 'reaches',
  'apply': 'applies',
  'reply': 'replies',
  'worry': 'worries',
  'deny': 'denies',
  'copy': 'copies',
}

const THIRD_PERSON_TO_BASE: Record<string, string> = {
  'is': 'are',
  'was': 'were',
  'has': 'have',
  'does': 'do',
  'doesn\'t': 'don\'t',
  'does not': 'do not',
  'goes': 'go',
  'comes': 'come',
  'makes': 'make',
  'takes': 'take',
  'gives': 'give',
  'gets': 'get',
  'wants': 'want',
  'needs': 'need',
  'likes': 'like',
  'loves': 'love',
  'knows': 'know',
  'thinks': 'think',
  'works': 'work',
  'lives': 'live',
  'says': 'say',
  'sees': 'see',
  'uses': 'use',
  'finds': 'find',
  'tells': 'tell',
  'feels': 'feel',
  'tries': 'try',
  'leaves': 'leave',
  'calls': 'call',
  'studies': 'study',
  'watches': 'watch',
  'teaches': 'teach',
  'speaks': 'speak',
  'writes': 'write',
  'reads': 'read',
  'runs': 'run',
  'plays': 'play',
  'helps': 'help',
  'keeps': 'keep',
  'starts': 'start',
  'stops': 'stop',
  'seems': 'seem',
  'shows': 'show',
  'happens': 'happen',
  'becomes': 'become',
  'includes': 'include',
  'contains': 'contain',
  'requires': 'require',
  'depends': 'depend',
  'means': 'mean',
  'allows': 'allow',
  'provides': 'provide',
  'believes': 'believe',
  'remembers': 'remember',
  'understands': 'understand',
  'agrees': 'agree',
  'appears': 'appear',
  'exists': 'exist',
  'follows': 'follow',
  'brings': 'bring',
  'builds': 'build',
  'buys': 'buy',
  'begins': 'begin',
  'eats': 'eat',
  'drinks': 'drink',
  'sleeps': 'sleep',
  'spends': 'spend',
  'sends': 'send',
  'pays': 'pay',
  'meets': 'meet',
  'hears': 'hear',
  'grows': 'grow',
  'wins': 'win',
  'loses': 'lose',
  'creates': 'create',
  'improves': 'improve',
  'continues': 'continue',
  'receives': 'receive',
  'decides': 'decide',
  'explains': 'explain',
  'suggests': 'suggest',
  'expects': 'expect',
  'prefers': 'prefer',
  'enjoys': 'enjoy',
  'avoids': 'avoid',
  'finishes': 'finish',
  'learns': 'learn',
  'opens': 'open',
  'closes': 'close',
  'moves': 'move',
  'changes': 'change',
  'asks': 'ask',
  'walks': 'walk',
  'talks': 'talk',
  'waits': 'wait',
  'stays': 'stay',
  'looks': 'look',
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
  broke: 'break',
  chose: 'choose',
  fell: 'fall',
  flew: 'fly',
  forgot: 'forget',
  grew: 'grow',
  hid: 'hide',
  rode: 'ride',
  rose: 'rise',
  shook: 'shake',
  stole: 'steal',
  swam: 'swim',
  threw: 'throw',
  woke: 'wake',
  wore: 'wear',
  caught: 'catch',
  taught: 'teach',
  sold: 'sell',
  stood: 'stand',
  sat: 'sit',
  heard: 'hear',
  held: 'hold',
  understood: 'understand',
}

// 规则动词常见过去式 → 原形（用于助动词/情态动词后的形态修正）
const REGULAR_PAST_TO_BASE: Record<string, string> = {
  liked: 'like',
  loved: 'love',
  worked: 'work',
  wanted: 'want',
  needed: 'need',
  played: 'play',
  studied: 'study',
  finished: 'finish',
  started: 'start',
  stopped: 'stop',
  tried: 'try',
  used: 'use',
  lived: 'live',
  helped: 'help',
  asked: 'ask',
  called: 'call',
  walked: 'walk',
  talked: 'talk',
  looked: 'look',
  watched: 'watch',
  listened: 'listen',
  waited: 'wait',
  learned: 'learn',
  visited: 'visit',
  opened: 'open',
  closed: 'close',
  changed: 'change',
  moved: 'move',
  created: 'create',
  improved: 'improve',
  decided: 'decide',
  happened: 'happen',
  arrived: 'arrive',
  received: 'receive',
  explained: 'explain',
  suggested: 'suggest',
  recommended: 'recommend',
  expected: 'expect',
  enjoyed: 'enjoy',
  avoided: 'avoid',
  believed: 'believe',
  remembered: 'remember',
  agreed: 'agree',
  appeared: 'appear',
  followed: 'follow',
  continued: 'continue',
  completed: 'complete',
  prepared: 'prepare',
  checked: 'check',
  planned: 'plan',
  shared: 'share',
  stayed: 'stay',
  passed: 'pass',
  missed: 'miss',
  fixed: 'fix',
  washed: 'wash',
  carried: 'carry',
  offered: 'offer',
  refused: 'refuse',
  failed: 'fail',
  managed: 'manage',
  preferred: 'prefer',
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

// 完成时态（have/has/had）后误接明确动词原形 → 过去分词（仅收录无常见名词歧义的动词）
const BASE_TO_PARTICIPLE_SAFE: Record<string, string> = {
  finish: 'finished',
  arrive: 'arrived',
  happen: 'happened',
  achieve: 'achieved',
  complete: 'completed',
  prepare: 'prepared',
  decide: 'decided',
  improve: 'improved',
  create: 'created',
  receive: 'received',
  explain: 'explained',
  suggest: 'suggested',
  recommend: 'recommended',
  forget: 'forgotten',
  understand: 'understood',
  choose: 'chosen',
  speak: 'spoken',
  write: 'written',
  eat: 'eaten',
  go: 'gone',
  know: 'known',
  give: 'given',
  take: 'taken',
  see: 'seen',
  make: 'made',
  do: 'done',
  begin: 'begun',
  break: 'broken',
  grow: 'grown',
  send: 'sent',
  spend: 'spent',
  teach: 'taught',
  tell: 'told',
  think: 'thought',
  throw: 'thrown',
  wake: 'woken',
  wear: 'worn',
  bring: 'brought',
  build: 'built',
  buy: 'bought',
  catch: 'caught',
  sell: 'sold',
  learn: 'learned',
  accept: 'accepted',
  agree: 'agreed',
  believe: 'believed',
  remember: 'remembered',
  discover: 'discovered',
  develop: 'developed',
  solve: 'solved',
  realize: 'realized',
  notice: 'noticed',
  manage: 'managed',
  refuse: 'refused',
  fail: 'failed',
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
  join: 'joining',
  stay: 'staying',
  leave: 'leaving',
  check: 'checking',
  tell: 'telling',
  say: 'saying',
  know: 'knowing',
}

const COMMON_SPELLING_MAP: Record<string, string> = {
  alot: 'a lot',
  aswell: 'as well',
  infact: 'in fact',
  atleast: 'at least',
  eachother: 'each other',
  everytime: 'every time',
  highschool: 'high school',
  thankyou: 'thank you',
  noone: 'no one',
  nevermind: 'never mind',
  infront: 'in front',
  definately: 'definitely',
  definitly: 'definitely',
  recieve: 'receive',
  recieved: 'received',
  seperate: 'separate',
  seperately: 'separately',
  occured: 'occurred',
  occuring: 'occurring',
  untill: 'until',
  wich: 'which',
  becuase: 'because',
  becasue: 'because',
  becouse: 'because',
  teh: 'the',
  thier: 'their',
  freind: 'friend',
  freinds: 'friends',
  goverment: 'government',
  enviroment: 'environment',
  accomodate: 'accommodate',
  occurence: 'occurrence',
  neccessary: 'necessary',
  nessecary: 'necessary',
  tommorow: 'tomorrow',
  tomorow: 'tomorrow',
  beleive: 'believe',
  acheive: 'achieve',
  writting: 'writing',
  runing: 'running',
  stoped: 'stopped',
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
  hadnt: 'hadn\'t',
  shouldnt: 'shouldn\'t',
  wouldnt: 'wouldn\'t',
  couldnt: 'couldn\'t',
  youre: 'you\'re',
  theyre: 'they\'re',
  youve: 'you\'ve',
  weve: 'we\'ve',
  theyve: 'they\'ve',
  wouldve: 'would\'ve',
  couldve: 'could\'ve',
  shouldve: 'should\'ve',
  thats: 'that\'s',
  theres: 'there\'s',
  whats: 'what\'s',
  whos: 'who\'s',
  shes: 'she\'s',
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
  imporant: 'important',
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
  beutiful: 'beautiful',
  studnet: 'student',
  probelm: 'problem',
  exampel: 'example',
  tecnology: 'technology',
  buisness: 'business',
  busines: 'business',
  compnay: 'company',
  projcet: 'project',
  programing: 'programming',
  artifical: 'artificial',
  inteligence: 'intelligence',
  throught: 'through',
  toogether: 'together',
  togehter: 'together',
  happend: 'happened',
  remeber: 'remember',
  mispell: 'misspell',
  succesful: 'successful',
  disapoint: 'disappoint',
  disapointed: 'disappointed',
  immediatly: 'immediately',
  completly: 'completely',
  absense: 'absence',
  appearence: 'appearance',
  attendence: 'attendance',
  performence: 'performance',
  prefered: 'preferred',
  transfered: 'transferred',
  benifit: 'benefit',
  colleage: 'colleague',
  critisize: 'criticize',
  explaination: 'explanation',
  pronounciation: 'pronunciation',
  questionaire: 'questionnaire',
  rythm: 'rhythm',
  schedual: 'schedule',
  similiar: 'similar',
  strenght: 'strength',
  tounge: 'tongue',
  vaccum: 'vacuum',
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
  peoples: 'people',
  stuffs: 'stuff',
  progresses: 'progress',
  evidences: 'evidence',
  softwares: 'software',
  hardwares: 'hardware',
  feedbacks: 'feedback',
}

// 明确发 /juː/ 或 /w/ 辅音音素的元音开头词（需用 a 而非 an）
const CONSONANT_SOUND_VOWEL_WORDS = /^(?:union|unit(?:s|ed|y|ing)?|unite[ds]?|unif(?:y|ied|ies|ying|orm|orms|ication)|unique(?:ly|ness)?|unicorn|univers(?:e|al|ally|ity|ities)|unisex|unilateral|unanim|unicycl|unison|use[dr]?s?|using|usab|usag|useful|useless|usual|usurp|utensil|uter|util|utop|ukulele|ubiquit|uranium|urine|urolog|euro|euph|eul|euth|eucal|eugen|one(?:s|-)?$|once)\b/i

// 明确发元音音素的 h 开头词（需用 an 而非 a）
const SILENT_H_WORDS = /^(?:hour|hours|hourly|honest|honestly|honesty|honor|honors|honored|honorable|honour|honours|honoured|honourable|heir|heirs|heiress|heirloom)\b/i

// 美英发音存在分歧的词（a/an 皆可接受，不误报）
const AMBIGUOUS_ARTICLE_WORDS = /^(?:herb|herbs|herbal|historic|historical|historian|hotel|humble)\b/i

// 明确按字母逐个读且首音为辅音 /juː/ 的缩写（a URL, a USB, a US, a UK, a UI）
const CONSONANT_SOUND_ACRONYMS = /^(?:URL|USB|US|UK|UI|UX|UFO|UN|UTC|UUID|UTF|UNIX|UPS|URLs|USBs)$/

// 明确按字母逐个读且首音为元音的缩写（an MBA, an HTML, an FBI, an LED）
const VOWEL_SOUND_ACRONYMS = /^(?:MBA|HTML|HTTP|HTTPS|NBA|NGO|FBI|FPS|LED|LCD|MP3|MP4|NFL|NFT|RGB|RSS|SDK|SEO|SMS|SSH|SSD|SSL|XML|XSS|XHTML|MFA|MHz|MD5|NLP|NPU|LLM|LLMs|SQL|FAQ|HR|HD|HQ|FM|AM|FX|LX|MX|RX|SX|XL|XS)$/

// 常见缩写结尾（避免将缩写后的单词误判为新句首）
const ABBREVIATION_ENDING = /\b(?:e\.g|i\.e|etc|vs|mr|mrs|ms|dr|prof|jr|sr|st|no|fig|vol|approx|dept|inc|ltd|corp|u\.s|u\.k)\.$/i

/**
 * 判断英文单词/缩写是否以元音音素开头
 * 返回 true（应用 an）、false（应用 a）或 null（跳过不判断）
 */
function startsWithVowelSound(word: string): boolean | null {
  if (!word || !/^[a-z]/i.test(word)) {
    return null
  }
  const lower = word.toLowerCase()
  if (AMBIGUOUS_ARTICLE_WORDS.test(lower)) {
    return null
  }

  // 全大写（或带数字/复数 s）的缩写优先判断
  if (/^[A-Z]{2,}\d*s?$/.test(word)) {
    if (CONSONANT_SOUND_ACRONYMS.test(word)) {
      return false
    }
    if (VOWEL_SOUND_ACRONYMS.test(word)) {
      return true
    }
    // 其他未知全大写缩写（可能是按单词读的 NASA/NATO/RAM，也可能是逐字母读的），谨慎跳过避免误报
    return null
  }

  if (SILENT_H_WORDS.test(lower)) {
    return true
  }
  if (CONSONANT_SOUND_VOWEL_WORDS.test(lower)) {
    return false
  }
  if (/^[aeiou]/.test(lower)) {
    return true
  }
  return false
}

const PROTECTED_RANGE_PATTERNS: readonly RegExp[] = [
  /```[\s\S]*?```/g,
  /`[^`\n]+`/g,
  /https?:\/\/[^\s<>()[\]"']+/gi,
  /\bwww\.[^\s<>()[\]"']+/gi,
  /\b[\w.%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/gi,
  /(?:^|[\s(])(?:\/[\w.-]+){2,}/g,
]

/**
 * 查找文本中的保护区间（URL、邮箱、代码块、行内代码、路径），语法与标点规则绝不改动这些区域
 */
export function findProtectedRanges(text: string): ProtectedRange[] {
  const ranges: ProtectedRange[] = []

  for (const regex of PROTECTED_RANGE_PATTERNS) {
    regex.lastIndex = 0
    for (let match = regex.exec(text); match !== null; match = regex.exec(text)) {
      if (match[0].length === 0) {
        regex.lastIndex++
        continue
      }
      ranges.push({
        start: match.index,
        end: match.index + match[0].length,
      })
    }
  }

  if (ranges.length <= 1) {
    return ranges
  }
  ranges.sort((a, b) => a.start - b.start)
  const merged: ProtectedRange[] = [ranges[0]]
  for (let i = 1; i < ranges.length; i++) {
    const prev = merged[merged.length - 1]
    const cur = ranges[i]
    if (cur.start <= prev.end) {
      prev.end = Math.max(prev.end, cur.end)
    }
    else {
      merged.push({ ...cur })
    }
  }
  return merged
}

function overlapsProtected(start: number, end: number, ranges: ProtectedRange[]): boolean {
  let lo = 0
  let hi = ranges.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1
    const r = ranges[mid]
    if (r.end <= start) {
      lo = mid + 1
    }
    else if (r.start >= end) {
      hi = mid - 1
    }
    else {
      return true
    }
  }
  return false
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
const THIRD_PERSON_VERBS_PATTERN = 'don\'t|do not|have|go|are|were|want|need|like|love|make|know|think|work|live|say|come|take|give|get|look|use|find|tell|feel|try|leave|call|study|watch|teach|seem|show|write|happen|become|include|speak|read|contain|require|depend|mean|help|allow|provide|believe|remember|understand|agree|appear|exist|remain|follow|bring|build|buy|keep|begin|eat|drink|sleep|spend|send|pay|meet|hear|run|sit|stand|grow|win|lose|create|improve|continue|receive|decide|explain|suggest|expect|prefer|consider|enjoy|avoid|finish|offer|refuse|fail|manage|learn|move|change|open|close|start|stop|play|stay|wait|walk|talk|ask|carry|fly|fix|miss|pass|wash'
const THIRD_PERSON_SINGULAR_VERBS_FOR_PLURAL = Object.keys(THIRD_PERSON_TO_BASE).filter(k => k !== 'is' && k !== 'was' && k !== 'has' && k !== 'doesn\'t' && k !== 'does not' && k !== 'does').join('|')
const ALL_INFLECTED_AFTER_AUX = [
  ...Object.keys(PAST_TO_BASE),
  ...Object.keys(REGULAR_PAST_TO_BASE),
  ...Object.keys(THIRD_PERSON_TO_BASE).filter(k => k !== 'is' && k !== 'was' && k !== 'has' && k !== 'doesn\'t' && k !== 'does not' && k !== 'does'),
].join('|')
const SAFE_BASE_FOR_PERFECT = Object.keys(BASE_TO_PARTICIPLE_SAFE).join('|')

const ENGLISH_GRAMMAR_RULES: LocalRule[] = [
  // 1. 优先修正独立小写 i（确保后续主谓一致规则能命中 "i is" / "i likes"）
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
  // 2. 常见拼写错误与缩写缺撇号（跳过全大写缩写如 IM）
  {
    id: 'common-spelling',
    category: 'grammar',
    pattern: COMMON_SPELLING_REGEX,
    replace: (match) => {
      const raw = match[1]
      const fixed = COMMON_SPELLING_MAP[raw.toLowerCase()]
      if (!fixed) {
        return null
      }
      return {
        replacement: fixed.startsWith('I\'') ? fixed : preserveCase(raw, fixed),
        reasonZh: `拼写或缩写缺失撇号，建议修正为「${fixed}」。`,
        reasonEn: `Spelling or missing apostrophe; replace with "${fixed}".`,
      }
    },
  },
  // 单独处理小写 "im" → "I'm"（不误伤全大写 "IM" 即时通讯）
  {
    id: 'contraction-im',
    category: 'grammar',
    pattern: /\b(im|Im)\b/g,
    replace: () => ({
      replacement: 'I\'m',
      reasonZh: '缩写「I\'m」需大写 I 并补充撇号。',
      reasonEn: 'Use the contraction "I\'m" with a capital I and apostrophe.',
    }),
  },
  // 3. 重复单词
  {
    id: 'duplicate-word',
    category: 'grammar',
    pattern: /\b(the|a|an|is|are|was|were|to|in|on|at|for|of|and|or|that|this|with|very|really|have|has|had|it|we|they|you|my|your|our|their)\s+\1\b/gi,
    replace: match => ({
      replacement: match[1],
      reasonZh: `重复单词「${match[1]}」，建议删除多余重复项。`,
      reasonEn: `Duplicate word "${match[1]}"; remove the repeated word.`,
    }),
  },
  // 4. 不定冠词 a / an（基于音素判断，完整支持缩略词与 uni- 例外词）
  {
    id: 'article-a-an',
    category: 'grammar',
    pattern: /\b(a|an)\s+([a-z][a-z0-9'-]*)\b/gi,
    replace: (match) => {
      const articleRaw = match[1]
      const articleLower = articleRaw.toLowerCase()
      const nextWord = match[2]
      const vowelSound = startsWithVowelSound(nextWord)
      if (vowelSound === null) {
        return null
      }
      if (articleLower === 'a' && vowelSound) {
        const fixed = preserveCase(articleRaw, 'an')
        return {
          replacement: `${fixed} ${nextWord}`,
          reasonZh: `「${nextWord}」以元音音素开头，不定冠词应使用 an 而非 a。`,
          reasonEn: `"${nextWord}" starts with a vowel sound; use "an" instead of "a".`,
        }
      }
      if (articleLower === 'an' && !vowelSound) {
        const fixed = preserveCase(articleRaw, 'a')
        return {
          replacement: `${fixed} ${nextWord}`,
          reasonZh: `「${nextWord}」以辅音音素开头，不定冠词应使用 a 而非 an。`,
          reasonEn: `"${nextWord}" starts with a consonant sound; use "a" instead of "an".`,
        }
      }
      return null
    },
  },
  // 5. 主谓一致：第三人称单数（支持中间插频度/程度副词，并保护助动词、疑问句与虚拟语气）
  {
    id: 'sva-third-person',
    category: 'grammar',
    pattern: new RegExp(`\\b(he|she|it)\\s+((?:always|often|usually|sometimes|never|rarely|seldom|really|still|just|also|actually)\\s+)?(${THIRD_PERSON_VERBS_PATTERN})\\b`, 'gi'),
    replace: (match, fullText) => {
      const before = fullText.slice(Math.max(0, match.index - 42), match.index)
      const subject = match[1]
      const adverb = match[2] || ''
      const verb = match[3]
      const lowerVerb = verb.toLowerCase()

      if (PRECEDING_MODAL_OR_AUX.test(before)) {
        return null
      }
      if (lowerVerb === 'were' && PRECEDING_SUBJUNCTIVE_WERE.test(before)) {
        return null
      }
      if (lowerVerb !== 'are' && lowerVerb !== 'were' && lowerVerb !== 'don\'t' && lowerVerb !== 'do not' && PRECEDING_MANDATIVE_THAT.test(before)) {
        return null
      }
      // 跳过 "it work" 等处于感官/使役动词长结构中的情况（如 "make it work" 已由 before 拦截）
      const fixedVerb = toThirdPersonVerb(verb)
      return {
        replacement: `${subject} ${adverb}${fixedVerb}`,
        reasonZh: `第三人称单数主语「${subject}」后的谓语动词应使用单数形式「${fixedVerb}」。`,
        reasonEn: `Third-person singular subject "${subject}" requires "${fixedVerb}".`,
      }
    },
  },
  // 6. 主谓一致：第一人称 I（覆盖 be/have/do 及误用三单实义动词如 "I likes" / "I goes"）
  {
    id: 'sva-i-verb',
    category: 'grammar',
    pattern: new RegExp(`\\b(I)\\s+(is|are|has|doesn't|does not|${THIRD_PERSON_SINGULAR_VERBS_FOR_PLURAL})\\b`, 'g'),
    replace: (match) => {
      const rawVerb = match[2]
      const lower = rawVerb.toLowerCase()
      const fixed = lower === 'is' || lower === 'are'
        ? 'am'
        : THIRD_PERSON_TO_BASE[lower]
      if (!fixed) {
        return null
      }
      return {
        replacement: `I ${fixed}`,
        reasonZh: `第一人称主语「I」应与动词「${fixed}」搭配，而非「${rawVerb}」。`,
        reasonEn: `Subject "I" should be paired with "${fixed}" instead of "${rawVerb}".`,
      }
    },
  },
  // 7. 主谓一致：复数与第二人称 we / they / you（覆盖 be/have/do 及误用三单实义动词如 "They goes" / "We wants"）
  {
    id: 'sva-plural-verb',
    category: 'grammar',
    pattern: new RegExp(`\\b(we|they|you)\\s+(is|was|has|doesn't|does not|${THIRD_PERSON_SINGULAR_VERBS_FOR_PLURAL})\\b`, 'gi'),
    replace: (match) => {
      const rawVerb = match[2]
      const fixed = THIRD_PERSON_TO_BASE[rawVerb.toLowerCase()]
      if (!fixed) {
        return null
      }
      return {
        replacement: `${match[1]} ${fixed}`,
        reasonZh: `主语「${match[1]}」应搭配动词原形/复数形式「${fixed}」，而非「${rawVerb}」。`,
        reasonEn: `Subject "${match[1]}" takes "${fixed}" instead of "${rawVerb}".`,
      }
    },
  },
  // 8. 存在句误用 there have / there has（中式英语最高频错误之一，跳过 there have/has been）
  {
    id: 'there-have-has',
    category: 'grammar',
    pattern: /\b(there)\s+(have|has)\s+(?!been\b|to\b|not\s+been\b)(a|an|many|some|several|few|lots of|a lot of|two|three|four|five|six|seven|eight|nine|ten|no|much|little|various|multiple|numerous|different|different kinds of|too many|too much)\b/gi,
    replace: (match) => {
      const quant = match[3].toLowerCase()
      const isSingular = quant === 'a' || quant === 'an' || quant === 'much' || quant === 'little' || quant === 'too much'
      const beVerb = isSingular ? 'is' : 'are'
      return {
        replacement: `${match[1]} ${beVerb} ${match[3]}`,
        reasonZh: `英语存在句用「there is / there are」表示“有……”，不能用「there ${match[2]}」。`,
        reasonEn: `Use existential "there ${beVerb}" instead of "there ${match[2]}".`,
      }
    },
  },
  // 9. there is + 复数限定词
  {
    id: 'there-is-plural',
    category: 'grammar',
    pattern: /\b(there)\s+is\s+(many|several|few|two|three|four|five|six|seven|eight|nine|ten|lots of|various|multiple|numerous|too many)\b/gi,
    replace: match => ({
      replacement: `${match[1]} are ${match[2]}`,
      reasonZh: `后接复数限定词「${match[2]}」，there be 句型应使用 there are。`,
      reasonEn: `Use "there are" before plural quantifier "${match[2]}".`,
    }),
  },
  // 10. 助动词否定/疑问句后误用过去式或三单（涵盖规则动词 -ed / -s 与不规则动词，含 "Did you went?" / "Does he likes?"）
  {
    id: 'aux-inflected-verb',
    category: 'grammar',
    pattern: new RegExp(`\\b(didn't|did not|doesn't|does not|don't|do not|did|does|do)\\s+((?:I|you|he|she|it|we|they)\\s+)?(${ALL_INFLECTED_AFTER_AUX})\\b`, 'gi'),
    replace: (match, fullText) => {
      const aux = match[1]
      const auxLower = aux.toLowerCase()
      const midSubject = match[2] || ''
      const verb = match[3]
      const verbLower = verb.toLowerCase()

      // 肯定形式 did/does/do 且没有主语隔开时（如 "do works" / "did well" / "what I did was"），仅在明确误变形或否定式时触发
      if (!midSubject && (auxLower === 'did' || auxLower === 'does' || auxLower === 'do')) {
        // 避免误伤伪裂句 "What I did was..." / "All she did was..."
        if (verbLower === 'was' || verbLower === 'were') {
          return null
        }
        // 避免误伤 "do homework" 之类，这里 verb 只能是过去式/三单，但 "did" + 动名词/分词不在此列
        const before = fullText.slice(Math.max(0, match.index - 20), match.index)
        if (/\b(?:what|all|everything|anything|nothing|something)\s+(?:I|you|he|she|it|we|they)\s+$/i.test(before)) {
          return null
        }
      }

      // 疑问句 "Did you ..."：如果动词是过去式/三单，说明助动词后多变形了
      const base = PAST_TO_BASE[verbLower] || REGULAR_PAST_TO_BASE[verbLower] || THIRD_PERSON_TO_BASE[verbLower]
      if (!base || base === verbLower) {
        return null
      }
      // 跳过 "did it works" -> "did it work" 等，但避免误伤 "Do you like"（like 不在表里）和 "Do you have"
      return {
        replacement: `${aux} ${midSubject}${base}`,
        reasonZh: `助动词「${aux}」之后必须接动词原形「${base}」，不能使用变形形式「${verb}」。`,
        reasonEn: `After auxiliary "${aux}", use the base verb "${base}" instead of "${verb}".`,
      }
    },
  },
  // 11. 情态动词后误加 to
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
  // 12. 情态动词后误用过去式 / 三单 / 进行式（涵盖规则与不规则动词）
  {
    id: 'modal-inflected-verb',
    category: 'grammar',
    pattern: new RegExp(`\\b(will|would|can|could|should|must|may|might)\\s+(${ALL_INFLECTED_AFTER_AUX}|going|having|being)\\b`, 'gi'),
    replace: (match) => {
      const raw = match[2].toLowerCase()
      const base = PAST_TO_BASE[raw]
        || REGULAR_PAST_TO_BASE[raw]
        || THIRD_PERSON_TO_BASE[raw]
        || (raw === 'going' ? 'go' : raw === 'having' ? 'have' : raw === 'being' ? 'be' : null)
      if (!base || base === raw) {
        return null
      }
      return {
        replacement: `${match[1]} ${base}`,
        reasonZh: `情态动词「${match[1]}」后必须接动词原形「${base}」，而非「${match[2]}」。`,
        reasonEn: `Modal verb "${match[1]}" must be followed by base verb "${base}".`,
      }
    },
  },
  // 13. 完成时 have/has/had 后误用过去式而非过去分词
  {
    id: 'perfect-tense-participle',
    category: 'grammar',
    pattern: /\b(have|has|had)\s+((?:just|already|never|ever|always|often|recently)\s+)?(went|saw|ate|took|did|wrote|spoke|drank|drove|began|knew|gave|broke|chose|fell|flew|forgot|grew|hid|rode|rose|shook|stole|swam|threw|woke|wore)\b/gi,
    replace: (match) => {
      const pp = PAST_TO_PARTICIPLE[match[3].toLowerCase()]
      if (!pp) {
        return null
      }
      const adv = match[2] || ''
      return {
        replacement: `${match[1]} ${adv}${pp}`,
        reasonZh: `完成时「${match[1]} + 过去分词」应使用「${pp}」，而非过去式「${match[3]}」。`,
        reasonEn: `Perfect tense "${match[1]}" requires the past participle "${pp}" instead of "${match[3]}".`,
      }
    },
  },
  // 14. 完成时 have/has/had 后误接明确动词原形（如 "I have finish" / "She has decide"）
  {
    id: 'perfect-tense-base-verb',
    category: 'grammar',
    pattern: new RegExp(`\\b(have|has|had)\\s+((?:just|already|never|ever|recently)\\s+)?(${SAFE_BASE_FOR_PERFECT})\\b`, 'gi'),
    replace: (match) => {
      const pp = BASE_TO_PARTICIPLE_SAFE[match[3].toLowerCase()]
      if (!pp) {
        return null
      }
      const adv = match[2] || ''
      return {
        replacement: `${match[1]} ${adv}${pp}`,
        reasonZh: `完成时态「${match[1]} + 过去分词」不能接动词原形「${match[3]}」，应改为「${pp}」。`,
        reasonEn: `After "${match[1]}", use the past participle "${pp}" instead of base verb "${match[3]}".`,
      }
    },
  },
  // 15. 中式高频错：I am agree / He is agree
  {
    id: 'be-agree',
    category: 'grammar',
    pattern: /\b(I|you|we|they|he|she)\s+(am|is|are|was|were)\s+(not\s+)?agree\b/gi,
    replace: (match) => {
      const subj = match[1]
      const be = match[2].toLowerCase()
      const isNeg = Boolean(match[3])
      const isPast = be === 'was' || be === 'were'
      const isThirdSing = /^(?:he|she)$/i.test(subj)
      let replacement: string
      if (isNeg) {
        const aux = isPast ? 'did not' : (isThirdSing ? 'does not' : 'do not')
        replacement = `${subj} ${aux} agree`
      }
      else {
        const verb = isPast ? 'agreed' : (isThirdSing ? 'agrees' : 'agree')
        replacement = `${subj} ${verb}`
      }
      return {
        replacement,
        reasonZh: `agree 本身就是动词，不能在前面加 be 动词（应改为「${replacement}」）。`,
        reasonEn: `"agree" is a verb, not an adjective; use "${replacement}" without "${match[2]}".`,
      }
    },
  },
  // 16. 中式高频错：is/are/was belong to
  {
    id: 'be-belong-to',
    category: 'grammar',
    pattern: /\b(is|are|was|were)\s+belong\s+to\b/gi,
    replace: (match) => {
      const be = match[1].toLowerCase()
      const fixed = be === 'is' ? 'belongs to' : (be === 'are' ? 'belong to' : 'belonged to')
      return {
        replacement: fixed,
        reasonZh: `belong to 是不及物动词短语，不与 be 动词连用，应直接改为「${fixed}」。`,
        reasonEn: `"belong to" is an active verb phrase and does not take "${match[1]}"; use "${fixed}".`,
      }
    },
  },
  // 17. 不及物动词误用被动语态（was happened / was occurred / was appeared / was died）
  {
    id: 'passive-intransitive',
    category: 'grammar',
    pattern: /\b(is|are|was|were)\s+(happened|occurred|appeared|disappeared|arrived|died|existed|consisted|remained|belonged)\b/gi,
    replace: match => ({
      replacement: match[2],
      reasonZh: `「${match[2]}」为不及物动词，没有被动语态，删除多余的 be 动词「${match[1]}」。`,
      reasonEn: `"${match[2]}" is intransitive and cannot be used in the passive voice; omit "${match[1]}".`,
    }),
  },
  // 18. suggest / hope sb. to do（中式英语高频句型错）
  {
    id: 'suggest-hope-sb-to',
    category: 'grammar',
    pattern: /\b(suggest|suggests|suggested|hope|hopes|hoped)\s+(me|you|him|her|us|them)\s+to\s+([a-z]+)\b/gi,
    replace: (match) => {
      const verb = match[1]
      const pronMap: Record<string, string> = { me: 'I', you: 'you', him: 'he', her: 'she', us: 'we', them: 'they' }
      const subjPron = pronMap[match[2].toLowerCase()] || match[2]
      const isHope = verb.toLowerCase().startsWith('hope')
      const replacement = isHope
        ? `${verb} ${subjPron} can ${match[3]}`
        : `${verb} that ${subjPron} ${match[3]}`
      return {
        replacement,
        reasonZh: `英语中「${verb}」不能接「sb. to do」结构，应改用从句「${replacement}」。`,
        reasonEn: `"${verb}" cannot take "someone to do"; use a clause such as "${replacement}".`,
      }
    },
  },
  // 19. despite of → despite
  {
    id: 'despite-of',
    category: 'grammar',
    pattern: /\b(despite)\s+of\b/gi,
    replace: match => ({
      replacement: match[1],
      reasonZh: 'despite 后直接接名词或动名词，不能加 of（加 of 时应写 in spite of）。',
      reasonEn: 'Use "despite" without "of" (or use "in spite of").',
    }),
  },
  // 20. be suppose to / be use to doing / be base on
  {
    id: 'be-missing-participle-d',
    category: 'grammar',
    pattern: /\b(am|is|are|was|were|be|been)\s+(suppose\s+to|base\s+on|interest\s+in|relate\s+to|locate\s+in|compose\s+of)\b/gi,
    replace: (match) => {
      const map: Record<string, string> = {
        'suppose to': 'supposed to',
        'base on': 'based on',
        'interest in': 'interested in',
        'relate to': 'related to',
        'locate in': 'located in',
        'compose of': 'composed of',
      }
      const norm = match[2].toLowerCase().replace(/\s+/g, ' ')
      const fixed = map[norm]
      if (!fixed) {
        return null
      }
      return {
        replacement: `${match[1]} ${fixed}`,
        reasonZh: `此处需要过去分词/形容词形式，应写作「${match[1]} ${fixed}」。`,
        reasonEn: `Use the past participle form "${match[1]} ${fixed}".`,
      }
    },
  },
  // 21. I am interesting in → interested in
  {
    id: 'person-interesting-in',
    category: 'grammar',
    pattern: /\b(I am|I'm|he is|he's|she is|she's|we are|we're|they are|they're|you are|you're)\s+((?:very|really|so|quite|extremely|not)\s+)?interesting\s+in\b/gi,
    replace: match => ({
      replacement: `${match[1]} ${match[2] || ''}interested in`,
      reasonZh: '表示人“对……感兴趣”应用 interested in，interesting 用于形容事物“令人有趣”。',
      reasonEn: 'Use "interested in" for a person\'s interest; "interesting" describes things.',
    }),
  },
  // 22. although...but / because...so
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
  // 23. 双重比较级与最高级
  {
    id: 'double-comparative',
    category: 'grammar',
    pattern: /\b(more)\s+(better|worse|bigger|smaller|faster|slower|easier|harder|cheaper|higher|lower|longer|shorter|older|younger|stronger|weaker|smarter|happier|nicer|larger|closer|earlier|later|simpler|taller|richer|poorer|louder|quieter|brighter|darker|heavier|lighter|wider|deeper|safer|busier)\b/gi,
    replace: match => ({
      replacement: preserveCase(match[1], match[2]),
      reasonZh: `「${match[2]}」本身已是比较级，不能再加 more（避免双重比较级）。`,
      reasonEn: `"${match[2]}" is already a comparative; avoid double comparative with "more".`,
    }),
  },
  {
    id: 'double-superlative',
    category: 'grammar',
    pattern: /\b(most)\s+(best|worst|biggest|smallest|fastest|easiest|hardest|highest|lowest|largest|oldest|tallest|smartest|happiest|strongest|cheapest)\b/gi,
    replace: match => ({
      replacement: preserveCase(match[1], match[2]),
      reasonZh: `「${match[2]}」本身已是最高级，不能再加 most。`,
      reasonEn: `"${match[2]}" is already a superlative; avoid double superlative with "most".`,
    }),
  },
  // 24. 及物动词多余介词与常见错误介词搭配
  {
    id: 'discuss-about',
    category: 'grammar',
    pattern: /\b(discuss(?:es|ed|ing)?|emphasize[ds]?|emphasizing|stress(?:es|ed|ing)?|mention(?:s|ed|ing)?|describe[ds]?|describing)\s+(about|on)\b/gi,
    replace: (match) => {
      const verb = match[1]
      const prep = match[2].toLowerCase()
      const lowerVerb = verb.toLowerCase()
      if ((lowerVerb.startsWith('discuss') || lowerVerb.startsWith('mention') || lowerVerb.startsWith('describ')) && prep !== 'about') {
        return null
      }
      if ((lowerVerb.startsWith('emphasiz') || lowerVerb.startsWith('stress')) && prep !== 'on') {
        return null
      }
      return {
        replacement: verb,
        reasonZh: `「${verb}」是及物动词，直接接宾语，不需要加多余介词「${match[2]}」。`,
        reasonEn: `"${verb}" is transitive and takes a direct object without "${match[2]}".`,
      }
    },
  },
  {
    id: 'wrong-preposition-collocation',
    category: 'grammar',
    pattern: /\b(different\s+with|same\s+with|similar\s+with|pay\s+attention\s+on|consist(?:s|ed|ing)?\s+with|capable\s+to|proud\s+for|full\s+with|angry\s+to|in\s+the\s+other\s+hand|in\s+the\s+same\s+time|on\s+my\s+opinion|by\s+my\s+opinion|depend(?:s|ed|ing)?\s+of|interested\s+on|arrive(?:s|ed|ing)?\s+to)\b/gi,
    replace: (match) => {
      const raw = match[1]
      const lower = raw.toLowerCase().replace(/\s+/g, ' ')
      const rules: Array<[RegExp, (s: string) => string, string, string]> = [
        [/^different with$/, () => 'different from', '固定搭配为 different from（美式亦可用 different than），而非 different with。', 'Use "different from" instead of "different with".'],
        [/^same with$/, () => 'same as', '固定搭配为 the same as，而非 same with。', 'Use "same as" instead of "same with".'],
        [/^similar with$/, () => 'similar to', '固定搭配为 similar to，而非 similar with。', 'Use "similar to" instead of "similar with".'],
        [/^pay attention on$/, () => 'pay attention to', '固定搭配为 pay attention to，而非 pay attention on。', 'Use "pay attention to" instead of "pay attention on".'],
        [/^consist(s|ed|ing)? with$/, s => s.replace(/\s+with$/i, ' of'), '表示“由……组成”固定搭配为 consist of，而非 consist with。', 'Use "consist of" instead of "consist with".'],
        [/^capable to$/, () => 'capable of', '固定搭配为 capable of（后接动名词），而非 capable to。', 'Use "capable of" instead of "capable to".'],
        [/^proud for$/, () => 'proud of', '固定搭配为 proud of，而非 proud for。', 'Use "proud of" instead of "proud for".'],
        [/^full with$/, () => 'full of', '固定搭配为 full of（或 filled with），而非 full with。', 'Use "full of" (or "filled with") instead of "full with".'],
        [/^angry to$/, () => 'angry with', '表示“对某人生气”常用 angry with 或 angry at，而非 angry to。', 'Use "angry with" or "angry at" instead of "angry to".'],
        [/^in the other hand$/, () => 'on the other hand', '固定过渡短语为 on the other hand，而非 in the other hand。', 'Use "on the other hand" instead of "in the other hand".'],
        [/^in the same time$/, () => 'at the same time', '表示“同时”固定搭配为 at the same time，而非 in the same time。', 'Use "at the same time" instead of "in the same time".'],
        [/^(?:on|by) my opinion$/, () => 'in my opinion', '表达“在我看来”固定搭配为 in my opinion。', 'Use "in my opinion".'],
        [/^depend(s|ed|ing)? of$/, s => s.replace(/\s+of$/i, ' on'), '固定搭配为 depend on，而非 depend of。', 'The correct preposition is "depend on", not "depend of".'],
        [/^interested on$/, () => 'interested in', '固定搭配为 interested in，而非 interested on。', 'The correct collocation is "interested in".'],
        [/^arrive(s|ed|ing)? to$/, s => s.replace(/\s+to$/i, ' at'), 'arrive 不与 to 搭配，接具体地点用 arrive at，接城市/国家用 arrive in。', 'Use "arrive at" or "arrive in" instead of "arrive to".'],
      ]
      for (const [re, transform, reasonZh, reasonEn] of rules) {
        if (re.test(lower)) {
          return {
            replacement: preserveCase(raw, transform(raw)),
            reasonZh,
            reasonEn,
          }
        }
      }
      return null
    },
  },
  // 25. 时间介词错用（in Monday → on Monday, in 8 o'clock → at 8 o'clock, on the morning → in the morning）
  {
    id: 'time-preposition',
    category: 'grammar',
    pattern: /\b(in)\s+(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|\d{1,2}\s*o'clock|\d{1,2}:\d{2})\b|\b(on)\s+(the\s+(?:morning|afternoon|evening))\b/gi,
    replace: (match) => {
      if (match[1] && match[2]) {
        const target = match[2]
        const isClock = /^\d/.test(target)
        const prep = preserveCase(match[1], isClock ? 'at' : 'on')
        return {
          replacement: `${prep} ${target}`,
          reasonZh: isClock
            ? `具体钟点「${target}」前应使用介词 at，而非 in。`
            : `星期「${target}」前应使用介词 on，而非 in。`,
          reasonEn: isClock
            ? `Use "at ${target}" for specific clock times instead of "in".`
            : `Use "on ${target}" for days of the week instead of "in".`,
        }
      }
      if (match[3] && match[4]) {
        const prep = preserveCase(match[3], 'in')
        return {
          replacement: `${prep} ${match[4]}`,
          reasonZh: `泛指上午/下午/晚上应用「in ${match[4]}」（仅在带具体日期如 on Monday morning 时用 on）。`,
          reasonEn: `Use "in ${match[4]}" instead of "on ${match[4]}".`,
        }
      }
      return null
    },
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
    pattern: new RegExp(`\\b(${Object.keys(UNCOUNTABLE_PLURAL_MAP).join('|')})\\b`, 'gi'),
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
  // 26. 主谓一致：单数名词短语（增加并列主语与虚拟语气守卫）
  {
    id: 'sva-singular-noun-phrase',
    category: 'grammar',
    pattern: /\b(the\s+(?:(?:most|least)\s+[a-z]+\s+|(?:best|worst|main|key|only|first|last|biggest|greatest|next|whole|single|primary|major|central|ultimate|real|true|core|essential|important)\s+)?(?:thing|way|reason|point|part|problem|issue|question|answer|goal|step|idea|fact|truth|rule|plan|result|difference|challenge|secret|solution|benefit|advantage|disadvantage|purpose|meaning|value|choice|decision|mistake|experience|moment|journey|life|world|time|money|work|news|information|advice|progress|knowledge|research|evidence|equipment|furniture|weather|music|water|air|food))\s+(are|were|have|don't|do not)\b/gi,
    replace: (match, fullText) => {
      const before = fullText.slice(Math.max(0, match.index - 40), match.index)
      if (PRECEDING_COMPOUND_CONJ.test(before)) {
        return null
      }
      if (match[2].toLowerCase() === 'were' && PRECEDING_SUBJUNCTIVE_WERE.test(before)) {
        return null
      }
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
  // 27. 主谓一致：不定代词（增加助动词前置守卫，避免误伤 "Does anybody know?"）
  {
    id: 'sva-indefinite-pronoun',
    category: 'grammar',
    pattern: /\b(everyone|everybody|everything|someone|somebody|something|anyone|anybody|anything|no one|nobody|nothing)\s+(are|were|have|don't|do not|go|need|want|like|know|make|think)\b/gi,
    replace: (match, fullText) => {
      const before = fullText.slice(Math.max(0, match.index - 32), match.index)
      if (PRECEDING_MODAL_OR_AUX.test(before)) {
        return null
      }
      if (match[2].toLowerCase() === 'were' && PRECEDING_SUBJUNCTIVE_WERE.test(before)) {
        return null
      }
      const fixedVerb = toThirdPersonVerb(match[2])
      return {
        replacement: `${match[1]} ${fixedVerb}`,
        reasonZh: `不定代词「${match[1]}」作主语时视为第三人称单数，谓语动词应使用「${fixedVerb}」。`,
        reasonEn: `Indefinite pronoun "${match[1]}" is singular and takes "${fixedVerb}".`,
      }
    },
  },
  // 28. 主谓一致：one of the ...（排除定语从句 "one of the students who are..."）
  {
    id: 'sva-one-of-the',
    category: 'grammar',
    pattern: /\b(one of the\s+(?:(?!who\b|that\b|which\b)[a-z]+\s+){0,2}(?!who\b|that\b|which\b)[a-z]+(?:\s+to\s+[a-z]+)?)\s+(are|were|have|don't|do not)\b/gi,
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
  // 29. 主谓一致：this/that + 单数名词（增加并列主语守卫）
  {
    id: 'sva-this-that-singular',
    category: 'grammar',
    pattern: /\b((?:this|that)\s+(?:thing|way|reason|problem|issue|question|goal|idea|plan|result|challenge|solution|decision|experience|moment|journey|method|approach|book|person|student|project|system|feature|change|step))\s+(are|were|have|don't|do not)\b/gi,
    replace: (match, fullText) => {
      const before = fullText.slice(Math.max(0, match.index - 32), match.index)
      if (PRECEDING_COMPOUND_CONJ.test(before)) {
        return null
      }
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
  // 30. 主谓一致：these/those + 复数名词（排除 "one of these days is..."）
  {
    id: 'sva-these-those-plural',
    category: 'grammar',
    pattern: /\b((?:these|those)\s+[a-z]+s)\s+(is|was|has|doesn't|does not)\b/gi,
    replace: (match, fullText) => {
      const before = fullText.slice(Math.max(0, match.index - 16), match.index)
      if (/\b(?:one|each|either|neither)\s+of\s+$/i.test(before)) {
        return null
      }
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
  // 31. 动词后接动名词：拆分为 "接 to do（必错）" 与 "接无名词歧义的动词原形"，彻底消除 "finish work" / "practice run" / "keep in mind work" 误报
  {
    id: 'verb-requires-gerund-with-to',
    category: 'grammar',
    pattern: /\b(keep|keeps|kept|keeping|enjoy|enjoys|enjoyed|enjoying|avoid|avoids|avoided|avoiding|finish|finishes|finished|finishing|practice|practices|practiced|practicing|practise|practises|practised|mind|minds|minded|consider|considers|considered|imagine|imagines|imagined|quit|quits|delay|delays|delayed|postpone|postpones|postponed|admit|admits|admitted|deny|denies|denied|risk|risks|risked|suggest|suggests|suggested|recommend|recommends|recommended)\s+to\s+(learn|work|study|read|write|watch|play|make|take|do|go|come|try|use|speak|talk|walk|run|eat|drink|sleep|live|move|grow|think|ask|give|get|find|wait|sit|drive|buy|sell|pay|send|build|help|improve|smile|laugh|cry|sing|dance|swim|cook|travel|share|listen|believe|appreciate|become|explore|create)\b/gi,
    replace: (match, fullText) => {
      const verbLower = match[1].toLowerCase()
      const before = fullText.slice(Math.max(0, match.index - 24), match.index)
      if ((verbLower === 'mind' || verbLower === 'practice' || verbLower === 'practise') && PRECEDING_NOUN_DETERMINER.test(before)) {
        return null
      }
      const gerund = toGerund(match[2])
      return {
        replacement: `${match[1]} ${gerund}`,
        reasonZh: `动词「${match[1]}」后不能接不定式 to ${match[2]}，应使用动名词「${gerund}」（${match[1]} ${gerund}）。`,
        reasonEn: `"${match[1]}" takes a gerund ("${match[1]} ${gerund}"), not "to ${match[2]}".`,
      }
    },
  },
  {
    id: 'verb-requires-gerund-bare',
    category: 'grammar',
    pattern: /\b(keep|keeps|kept|keeping|enjoy|enjoys|enjoyed|enjoying|avoid|avoids|avoided|avoiding|finish|finishes|finished|finishing|practice|practices|practiced|practicing|practise|practises|practised|mind|minds|minded|consider|considers|considered|imagine|imagines|imagined|quit|quits|delay|delays|delayed|postpone|postpones|postponed|admit|admits|admitted|deny|denies|denied|risk|risks|risked|suggest|suggests|suggested|recommend|recommends|recommended)\s+(learn|read|write|make|take|do|go|come|speak|eat|live|grow|think|ask|give|get|sit|buy|sell|send|build|improve|sing|dance|swim|listen|believe|appreciate|become|explore|create)\b/gi,
    replace: (match, fullText) => {
      const verbLower = match[1].toLowerCase()
      const before = fullText.slice(Math.max(0, match.index - 24), match.index)
      if ((verbLower === 'mind' || verbLower === 'practice' || verbLower === 'practise') && PRECEDING_NOUN_DETERMINER.test(before)) {
        return null
      }
      if (verbLower === 'mind' && /\bnever\s+$/i.test(before)) {
        return null
      }
      const gerund = toGerund(match[2])
      return {
        replacement: `${match[1]} ${gerund}`,
        reasonZh: `动词「${match[1]}」后接动词作宾语时必须使用动名词「${gerund}」，不能直接接动词原形。`,
        reasonEn: `"${match[1]}" must be followed by a gerund ("${match[1]} ${gerund}"), not a bare verb.`,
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
  // 32. be + 动词原形（排除伪裂句 "All you have to do is wait"，移除名动同形词）
  {
    id: 'be-bare-verb',
    category: 'grammar',
    pattern: /\b(am|is|are|was|were)\s+(go|come|eat|write|speak|listen|learn|think|sit|swim|sing|read|buy|sell|send|build)\b/gi,
    replace: (match, fullText) => {
      const before = fullText.slice(Math.max(0, match.index - 45), match.index)
      if (PRECEDING_PSEUDO_CLEFT.test(before)) {
        return null
      }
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
  // 33. 易混词：your vs you're（严格守卫，绝不误伤 "your great work" / "your kind help" / "your right hand"）
  {
    id: 'confusable-your-youre',
    category: 'grammar',
    pattern: /\b(your)\s+(welcome(?=\s*[.!?,;:\n]|$)|going\s+to\b|not\s+(?:alone|going|allowed|supposed|sure|ready|wrong|right|here|there|a|an|the)\b|(?:so|very|really|too)\s+(?:welcome|right|wrong|kind|amazing|awesome|great|late|early|sure|ready)(?=\s*[.!?,;:\n]|\s+(?:to|for|about|that)\b|$)|(right|wrong|late|early|here|there|ready|sure)(?=\s*[.!?,;:\n]|\s+(?:to|about|that)\b|$))/gi,
    replace: (match, fullText) => {
      const before = fullText.slice(Math.max(0, match.index - 24), match.index)
      // 跳过 "it is your right" / "have your right" / "on your right" / "to your right"
      if (match[2].toLowerCase() === 'right' && /\b(?:is|was|on|to|at|by|for|have|has|had|keep|protect|exercise)\s+$/i.test(before)) {
        return null
      }
      return {
        replacement: `${preserveCase(match[1], 'you\'re')} ${match[2]}`,
        reasonZh: '此处表示“你是/你正……”，应使用缩写「you\'re」（you are），而非物主代词「your」。',
        reasonEn: 'Use the contraction "you\'re" (you are) instead of possessive "your".',
      }
    },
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
    id: 'confusable-there-their-going',
    category: 'grammar',
    pattern: /\b(their|there)\s+(going\s+to|not\s+(?:going|ready|here|there|allowed|sure)|working\s+on|coming\s+to|trying\s+to)\b/gi,
    replace: match => ({
      replacement: `${preserveCase(match[1], 'they\'re')} ${match[2]}`,
      reasonZh: `此处表示“他们正在/将要……”，应使用缩写「they're」（they are），而非「${match[1]}」。`,
      reasonEn: `Use "they're" (they are) instead of "${match[1]}".`,
    }),
  },
  // 34. 易混词：there vs their（排除存在句 "Is there work to do?"）
  {
    id: 'confusable-there-their',
    category: 'grammar',
    pattern: /\b(there)\s+(own|best|abilities|lives|house|car|children|parents|friends|efforts|goals|dreams|mistakes)\b/gi,
    replace: (match, fullText) => {
      const before = fullText.slice(Math.max(0, match.index - 20), match.index)
      if (/\b(?:is|are|was|were|be|been)\s+$/i.test(before)) {
        return null
      }
      return {
        replacement: `${preserveCase(match[1], 'their')} ${match[2]}`,
        reasonZh: `修饰名词「${match[2]}」表示“他们的”，应使用物主代词「their」而非「there」。`,
        reasonEn: `Use possessive "their ${match[2]}" instead of "there".`,
      }
    },
  },
  // 35. 易混词：its vs it's（严格守卫：绝不误伤 "ahead of its time" / "its true meaning" / "its very nature"）
  {
    id: 'confusable-its-contraction',
    category: 'grammar',
    pattern: /\b(its)\s+(a\b|an\b|been\b|not\b|going\s+to\b|time\s+to\b|(?:very|really|so|too)\s+(?:important|hard|easy|good|great|true|clear|obvious|possible|impossible|necessary|nice|late|early)(?=\s*[.!?,;:\n]|\s+(?:to|that|for)\b|$)|(important|hard|easy|good|great|true|clear|obvious|possible|impossible|necessary)(?=\s*[.!?,;:\n]|\s+(?:to|that|for)\b|$))/gi,
    replace: (match, fullText) => {
      const before = fullText.slice(Math.max(0, match.index - 20), match.index)
      // 跳过 "of its ..." / "in its ..." / "with its ..." / "for its ..."（介词后通常接物主代词 its）
      if (/\b(?:of|in|on|at|with|for|by|from|into|about|beyond|ahead of)\s+$/i.test(before)) {
        return null
      }
      return {
        replacement: `${preserveCase(match[1], 'it\'s')} ${match[2]}`,
        reasonZh: '此处表示“它是/它已经”，应使用缩写「it\'s」（it is / it has），而非物主代词「its」。',
        reasonEn: 'Use the contraction "it\'s" (it is / it has) instead of possessive "its".',
      }
    },
  },
  {
    id: 'confusable-its-possessive',
    category: 'grammar',
    pattern: /\b(it's)\s+(own|value|meaning|purpose|impact|effect|benefits|advantages|disadvantages|limitations|quality|size|color|colour|name|way)\b/gi,
    replace: match => ({
      replacement: `${preserveCase(match[1], 'its')} ${match[2]}`,
      reasonZh: '表示“它的……”时应使用物主代词「its」（不带撇号），而非「it\'s」。',
      reasonEn: 'Use possessive "its" (no apostrophe) instead of "it\'s".',
    }),
  },
  {
    id: 'confusable-maybe-may-be',
    category: 'grammar',
    pattern: /\b(it|this|that|there|he|she|we|they|you)\s+maybe\b/gi,
    replace: match => ({
      replacement: `${match[1]} may be`,
      reasonZh: '主语后作谓语应使用情态动词短语「may be」（分开写），maybe 是副词“也许”。',
      reasonEn: 'Use the verb phrase "may be" (two words) after a subject, not the adverb "maybe".',
    }),
  },
  {
    id: 'confusable-quiet-quite',
    category: 'grammar',
    pattern: /\b(quiet)\s+(good|well|a|an|different|clear|easy|hard|interesting|important|useful|nice|busy|sure|right|true)\b/gi,
    replace: match => ({
      replacement: `${preserveCase(match[1], 'quite')} ${match[2]}`,
      reasonZh: '表示程度“相当/非常”应拼写为「quite」，「quiet」是形容词“安静的”。',
      reasonEn: 'Use the adverb "quite" instead of the adjective "quiet".',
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
  // 36. 动词后缺少不定式 to（增加名词用法守卫，移除名动同形词）
  {
    id: 'verb-missing-to',
    category: 'grammar',
    pattern: /\b(want|wants|wanted|decide|decides|decided|hope|hopes|hoped|plan|plans|planned|promise|promises|promised|refuse|refuses|refused|expect|expects|expected|manage|manages|managed|fail|fails|failed|offer|offers|offered|agree|agrees|agreed|afford|pretend|pretends|pretended)\s+(go|come|learn|eat|live|speak|write|read|buy|know|see|meet|find|make|take|do|get|give|become|achieve|improve|explore|appreciate|believe|build|grow|tell|ask|hear|say|feel|think|understand|remember|forget|keep|lose)\b/gi,
    replace: (match, fullText) => {
      const verbLower = match[1].toLowerCase()
      const before = fullText.slice(Math.max(0, match.index - 24), match.index)
      if ((verbLower === 'plan' || verbLower === 'offer' || verbLower === 'promise' || verbLower === 'fail') && PRECEDING_NOUN_DETERMINER.test(before)) {
        return null
      }
      return {
        replacement: `${match[1]} to ${match[2]}`,
        reasonZh: `动词「${match[1]}」后接另一个动词作宾语时需加不定式标记 to（${match[1]} to ${match[2]}）。`,
        reasonEn: `"${match[1]}" requires "to" before the following verb ("${match[1]} to ${match[2]}").`,
      }
    },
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
  // 37. 介词短语后接动名词（移除 work/check/use/play/study/leave/stay/run/walk/look/share/watch 等名动同形词，零误报）
  {
    id: 'preposition-requires-gerund',
    category: 'grammar',
    pattern: /\b(without|instead of|by|good at|bad at|interested in|tired of|afraid of|capable of|responsible for|thank you for|thanks for|apologize for|succeed in|insist on|give up|gave up|end up|ended up|keep on|kept on)\s+(say|tell|ask|think|know|learn|read|write|speak|listen|come|go|make|take|do|give|get|eat|live|buy|become|create|improve|explore)\b/gi,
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
  // 38. 逗号拼接副词连词（comma splice: ", however," → "; however,"）
  {
    id: 'comma-splice-conjunctive-adverb',
    category: 'grammar',
    pattern: /([a-z0-9])\s*,\s*(however|therefore|moreover|furthermore|nevertheless|consequently)\s*,\s*(?=[a-z])/gi,
    replace: (match, fullText) => {
      // 仅当前面已有主谓短语（>= 3 个词）时触发，避免误伤句中插入语 "This, however, is..."
      const beforeClause = fullText.slice(Math.max(0, match.index - 80), match.index + 1).split(/[.!?;\n]/).pop() || ''
      const beforeWords = beforeClause.trim().split(/\s+/).filter(Boolean)
      if (beforeWords.length < 3) {
        return null
      }
      return {
        replacement: `${match[1]}; ${match[2].toLowerCase()}, `,
        reasonZh: `「${match[2]}」是连接副词而非并列连词，连接两个完整分句时前面应用分号「;」或句号，避免逗号拼接（comma splice）。`,
        reasonEn: `"${match[2]}" is a conjunctive adverb; use a semicolon before it to avoid a comma splice.`,
      }
    },
  },
  // 39. 标点空格规范（保护区已拦截 URL/代码/邮箱）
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
    id: 'space-before-punct',
    category: 'grammar',
    pattern: /[ \t]+([,.!?;:])/g,
    replace: match => ({
      replacement: match[1],
      reasonZh: `英文标点「${match[1]}」前不应留空格。`,
      reasonEn: `Remove the extra space before "${match[1]}".`,
    }),
  },
  {
    id: 'duplicate-punctuation',
    category: 'grammar',
    pattern: /([,;:])\1+/g,
    replace: match => ({
      replacement: match[1],
      reasonZh: `存在多余重复标点「${match[0]}」，保留单个「${match[1]}」即可。`,
      reasonEn: `Remove duplicate punctuation "${match[0]}".`,
    }),
  },
  {
    id: 'multiple-spaces',
    category: 'grammar',
    pattern: /([a-z0-9,.;:!?]) {2,}([a-z0-9])/gi,
    replace: match => ({
      replacement: `${match[1]} ${match[2]}`,
      reasonZh: '英文单词之间存在多余空格，保留单个空格即可。',
      reasonEn: 'Collapse multiple consecutive spaces into a single space.',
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
  // 修复：根据主语人称正确映射 me / you / him / her / us / them
  {
    id: 'person-is-convenient',
    category: 'idiomatic',
    pattern: /\b(I am|I'm|you are|you're|he is|he's|she is|she's|we are|we're|they are|they're)\s+convenient\b/gi,
    replace: (match) => {
      const subj = match[1].toLowerCase()
      const obj = subj.startsWith('i')
        ? 'me'
        : subj.startsWith('you')
          ? 'you'
          : subj.startsWith('he')
            ? 'him'
            : subj.startsWith('she')
              ? 'her'
              : subj.startsWith('we')
                ? 'us'
                : 'them'
      return {
        replacement: preserveCase(match[1], `it is convenient for ${obj}`),
        reasonZh: `convenient 不能以人作主语，地道句式为 It is convenient for ${obj}。`,
        reasonEn: `"convenient" describes things/times, not people; use "it is convenient for ${obj}".`,
      }
    },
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
  {
    id: 'do-make-collocation',
    category: 'idiomatic',
    pattern: /\b(do|does|did|doing)\s+(a|an|the|this|that|my|your|his|her|our|their)\s+(decision|mistake|choice|promise|effort|plan|difference|suggestion|complaint|excuse|attempt)\b/gi,
    replace: (match) => {
      const map: Record<string, string> = { do: 'make', does: 'makes', did: 'made', doing: 'making' }
      const verb = preserveCase(match[1], map[match[1].toLowerCase()] || 'make')
      const fixed = `${verb} ${match[2]} ${match[3]}`
      return {
        replacement: fixed,
        reasonZh: `「${match[3]}」在英语中固定与 make 搭配（${fixed}），而非用 do。`,
        reasonEn: `"${match[3]}" collocates idiomatically with "make" ("${fixed}"), not "do".`,
      }
    },
  },
  {
    id: 'make-do-collocation',
    category: 'idiomatic',
    pattern: /\b(make|makes|made|making)\s+((?:some|a lot of|the|my|your|his|her|our|their)\s+)?(homework|housework|research|exercise|chores|business)\b/gi,
    replace: (match) => {
      const map: Record<string, string> = { make: 'do', makes: 'does', made: 'did', making: 'doing' }
      const verb = preserveCase(match[1], map[match[1].toLowerCase()] || 'do')
      const fixed = `${verb} ${match[2] || ''}${match[3]}`
      return {
        replacement: fixed,
        reasonZh: `「${match[3]}」在英语中固定与 do 搭配（${fixed}），而非用 make。`,
        reasonEn: `"${match[3]}" collocates idiomatically with "do" ("${fixed}"), not "make".`,
      }
    },
  },
  {
    id: 'write-homework',
    category: 'idiomatic',
    pattern: /\b(write|writes|wrote|writing)\s+((?:the|my|your|his|her|our|their)\s+)?homework\b/gi,
    replace: (match) => {
      const map: Record<string, string> = { write: 'do', writes: 'does', wrote: 'did', writing: 'doing' }
      const verb = preserveCase(match[1], map[match[1].toLowerCase()] || 'do')
      const fixed = `${verb} ${match[2] || ''}homework`
      return {
        replacement: fixed,
        reasonZh: '“写作业”英语地道搭配是 do homework，而非中式直译 write homework。',
        reasonEn: 'The natural English collocation is "do homework", rather than "write homework".',
      }
    },
  },
  {
    id: 'say-language',
    category: 'idiomatic',
    pattern: /\b(say|says|said|saying)\s+(English|Chinese|Japanese|French|Spanish|German|Korean|Italian|Russian)\b/gi,
    replace: (match) => {
      const map: Record<string, string> = { say: 'speak', says: 'speaks', said: 'spoke', saying: 'speaking' }
      const verb = preserveCase(match[1], map[match[1].toLowerCase()] || 'speak')
      const fixed = `${verb} ${match[2]}`
      return {
        replacement: fixed,
        reasonZh: `表达“说某种语言”地道动词为 speak（${fixed}），say 多用于引述具体话语内容。`,
        reasonEn: `Use "speak ${match[2]}" for languages; "say" introduces specific words or statements.`,
      }
    },
  },
  {
    id: 'see-tv-video',
    category: 'idiomatic',
    pattern: /\b(see|sees|saw|seeing)\s+((?:the|a|this|that)\s+)?(TV|television|video|videos|livestream|match)\b/gi,
    replace: (match) => {
      const map: Record<string, string> = { see: 'watch', sees: 'watches', saw: 'watched', seeing: 'watching' }
      const verb = preserveCase(match[1], map[match[1].toLowerCase()] || 'watch')
      const fixed = `${verb} ${match[2] || ''}${match[3]}`
      return {
        replacement: fixed,
        reasonZh: `“看电视/视频/比赛”强调专注观看动态画面，英语地道搭配用 watch（${fixed}），而非 see。`,
        reasonEn: `Use "watch" ("${fixed}") for moving screens, videos, or matches rather than "see".`,
      }
    },
  },
  {
    id: 'open-meeting',
    category: 'idiomatic',
    pattern: /\b(open|opens|opened|opening)\s+(a|the|this)\s+(meeting|conference|workshop|seminar|party)\b/gi,
    replace: (match) => {
      const map: Record<string, string> = { open: 'hold', opens: 'holds', opened: 'held', opening: 'holding' }
      const verb = preserveCase(match[1], map[match[1].toLowerCase()] || 'hold')
      const fixed = `${verb} ${match[2]} ${match[3]}`
      return {
        replacement: fixed,
        reasonZh: `“开会/举办活动”地道搭配是 hold 或 have（${fixed}），而非直译 open。`,
        reasonEn: `Use "hold" or "have" ("${fixed}") instead of literal "open" for meetings and events.`,
      }
    },
  },
  {
    id: 'give-favor',
    category: 'idiomatic',
    pattern: /\b(give|gives|gave|giving)\s+(me|him|her|us|them|you)\s+a\s+favor\b/gi,
    replace: (match) => {
      const map: Record<string, string> = { give: 'do', gives: 'does', gave: 'did', giving: 'doing' }
      const verb = preserveCase(match[1], map[match[1].toLowerCase()] || 'do')
      const fixed = `${verb} ${match[2]} a favor`
      return {
        replacement: fixed,
        reasonZh: `“帮某人一个忙”固定搭配是 do sb. a favor（${fixed}），而非 give sb. a favor。`,
        reasonEn: `The idiomatic phrase is "do someone a favor" ("${fixed}"), not "give".`,
      }
    },
  },
  {
    id: 'join-activity',
    category: 'idiomatic',
    pattern: /\b(join|joins|joined|joining)\s+((?:the|this|that|a|an)\s+)?(activity|activities|event|events|competition|contest|discussion)\b/gi,
    replace: (match) => {
      const map: Record<string, string> = {
        join: 'take part in',
        joins: 'takes part in',
        joined: 'took part in',
        joining: 'taking part in',
      }
      const verb = preserveCase(match[1], map[match[1].toLowerCase()] || 'take part in')
      const fixed = `${verb} ${match[2] || ''}${match[3]}`
      return {
        replacement: fixed,
        reasonZh: `join 多指加入组织/团队，表达“参加活动/比赛/讨论”用 take part in 或 participate in（${fixed}）更地道。`,
        reasonEn: `"join" usually applies to groups/clubs; use "take part in" or "participate in" for activities and competitions.`,
      }
    },
  },
  {
    id: 'heavy-traffic',
    category: 'idiomatic',
    pattern: /\b(big|large|crowded)\s+traffic\b/gi,
    replace: (match) => {
      const fixed = `${preserveCase(match[1], 'heavy')} traffic`
      return {
        replacement: fixed,
        reasonZh: `形容“交通拥堵/车流量大”英语习惯用 heavy traffic，而非直译 ${match[0]}。`,
        reasonEn: `Use the natural collocation "heavy traffic" instead of "${match[0]}".`,
      }
    },
  },
  {
    id: 'strong-tea-coffee',
    category: 'idiomatic',
    pattern: /\b(thick|heavy|big)\s+(tea|coffee)\b/gi,
    replace: (match) => {
      const fixed = `${preserveCase(match[1], 'strong')} ${match[2]}`
      return {
        replacement: fixed,
        reasonZh: `形容茶或咖啡“浓”，英语地道搭配是 strong ${match[2]}，而非 ${match[1]} ${match[2]}。`,
        reasonEn: `Use "strong ${match[2]}" rather than "${match[0]}" to describe concentrated tea or coffee.`,
      }
    },
  },
  {
    id: 'high-salary-fever',
    category: 'idiomatic',
    pattern: /\b(big|large|expensive)\s+(salary|wages|income|fever|temperature)\b/gi,
    replace: (match) => {
      const fixed = `${preserveCase(match[1], 'high')} ${match[2]}`
      return {
        replacement: fixed,
        reasonZh: `形容薪水或体温“高”，英语习惯搭配 high（${fixed}），而非 ${match[1]}。`,
        reasonEn: `Use "high ${match[2]}" instead of "${match[0]}".`,
      }
    },
  },
  {
    id: 'pay-big-attention',
    category: 'idiomatic',
    pattern: /\b(pay|pays|paid|paying)\s+(?:a\s+)?(big|large|high)\s+attention\b/gi,
    replace: (match) => {
      const fixed = `${match[1]} close attention`
      return {
        replacement: fixed,
        reasonZh: `attention 为不可数名词，表示“高度重视/密切关注”地道搭配是 ${fixed}。`,
        reasonEn: `"attention" is uncountable; use "${fixed}" instead of "${match[0]}".`,
      }
    },
  },
  {
    id: 'by-this-way',
    category: 'idiomatic',
    pattern: /\bby\s+this\s+way\b/gi,
    replace: (match) => {
      const fixed = preserveCase(match[0], 'in this way')
      return {
        replacement: fixed,
        reasonZh: '表达“通过这种方式”地道介词搭配为 in this way（或直接用 this way），英语中不说 by this way。',
        reasonEn: 'Use "in this way" (or simply "this way") instead of "by this way".',
      }
    },
  },
  {
    id: 'reason-is-because',
    category: 'idiomatic',
    pattern: /\b(the reason (?:why [^.!?]{1,45} )?(?:is|was))\s+because\b/gi,
    replace: match => ({
      replacement: `${match[1]} that`,
      reasonZh: '「the reason ... is because」存在“原因”与“因为”的语义重复，书面地道句式为 the reason ... is that。',
      reasonEn: '"the reason ... is because" is redundant; use "the reason ... is that".',
    }),
  },
  {
    id: 'due-to-the-fact-that',
    category: 'idiomatic',
    pattern: /\bdue\s+to\s+the\s+fact\s+that\b/gi,
    replace: match => ({
      replacement: preserveCase(match[0], 'because'),
      reasonZh: '「due to the fact that」过于冗长啰嗦，精简为 because 表达更直接有力。',
      reasonEn: '"due to the fact that" is wordy; replace it with "because" for clearer, tighter prose.',
    }),
  },
  {
    id: 'at-this-point-in-time',
    category: 'idiomatic',
    pattern: /\bat\s+this\s+point\s+in\s+time\b/gi,
    replace: match => ({
      replacement: preserveCase(match[0], 'currently'),
      reasonZh: '「at this point in time」属于冗长套话，直接用 currently 或 now 更简洁地道。',
      reasonEn: '"at this point in time" is wordy filler; "currently" or "now" is much more concise.',
    }),
  },
  {
    id: 'each-and-every',
    category: 'idiomatic',
    pattern: /\beach\s+and\s+every\b/gi,
    replace: match => ({
      replacement: preserveCase(match[0], 'every'),
      reasonZh: '「each and every」语气偏冗长重复，大多数语境下直接用 every 更干练自然。',
      reasonEn: '"each and every" is redundant in most contexts; "every" is cleaner and more direct.',
    }),
  },
  {
    id: 'in-the-future-days',
    category: 'idiomatic',
    pattern: /\bin\s+the\s+future\s+days\b/gi,
    replace: match => ({
      replacement: preserveCase(match[0], 'in the coming days'),
      reasonZh: '“在未来的日子里”地道表达是 in the coming days 或 in the days ahead，而非直译 in the future days。',
      reasonEn: 'Use "in the coming days" or "in the days ahead" instead of "in the future days".',
    }),
  },
  {
    id: 'a-large-amount-of-countable',
    category: 'idiomatic',
    pattern: /\b(a\s+(?:large|great|huge))\s+amount\s+of\s+(people|students|friends|books|questions|problems|mistakes|things|users|customers|items)\b/gi,
    replace: match => ({
      replacement: `${match[1]} number of ${match[2]}`,
      reasonZh: `amount of 通常修饰不可数名词，修饰可数复数「${match[2]}」应用 ${match[1]} number of 更地道规范。`,
      reasonEn: `"amount of" pairs with uncountable nouns; use "${match[1]} number of ${match[2]}" for countable plurals.`,
    }),
  },
  {
    id: 'contact-with-someone',
    category: 'idiomatic',
    pattern: /\b(contact|contacts|contacted|contacting)\s+with\s+(me|him|her|us|them|you|our team|customer support)\b/gi,
    replace: match => ({
      replacement: `${match[1]} ${match[2]}`,
      reasonZh: 'contact 作动词时为及物动词，直接接联系对象（contact sb.），不加多余介词 with。',
      reasonEn: 'As a verb, "contact" takes a direct object ("contact someone") without "with".',
    }),
  },
]

const CHINESE_TYPO_MAP: Record<string, string> = {
  做为: '作为',
  工做: '工作',
  合做: '合作',
  制做: '制作',
  操做: '操作',
  既使: '即使',
  即然: '既然',
  即往: '既往',
  一如即往: '一如既往',
  迫不急待: '迫不及待',
  再接再励: '再接再厉',
  变本加励: '变本加厉',
  严历: '严厉',
  莫名奇妙: '莫名其妙',
  水乳交容: '水乳交融',
  其乐容容: '其乐融融',
  走头无路: '走投无路',
  按步就班: '按部就班',
  不记其数: '不计其数',
  穿流不息: '川流不息',
  谈笑风声: '谈笑风生',
  一愁莫展: '一筹莫展',
  名列前矛: '名列前茅',
  再一起: '在一起',
  在见: '再见',
  在次: '再次',
  在三: '再三',
  在也不: '再也不',
  不存再: '不存在',
  正再: '正在',
  以经: '已经',
  早以: '早已',
  可已: '可以',
  必需要: '必须要',
  好象: '好像',
  请座: '请坐',
  坐位: '座位',
  代领: '带领',
  带表: '代表',
  渡假: '度假',
  欢渡: '欢度',
  与日具增: '与日俱增',
  一应具全: '一应俱全',
  备感荣幸: '倍感荣幸',
  事半功备: '事半功倍',
  专心至志: '专心致志',
  竞然: '竟然',
  毕竞: '毕竟',
  究竞: '究竟',
  蓝球: '篮球',
  摇蓝: '摇篮',
  世外桃原: '世外桃源',
  左右逢原: '左右逢源',
  默守成规: '墨守成规',
  金榜提名: '金榜题名',
  苍海一粟: '沧海一粟',
  振撼: '震撼',
  振惊: '震惊',
  一泄千里: '一泻千里',
}

const CHINESE_TYPO_REGEX = new RegExp(`(${Object.keys(CHINESE_TYPO_MAP).join('|')})`, 'g')

const CHINESE_GRAMMAR_RULES: LocalRule[] = [
  // 修复：排除 "目的的"、"不了了之"、"是是非非"、"在在皆是"、"把把都" 等合法词组
  {
    id: 'zh-duplicate-particle',
    category: 'grammar',
    pattern: /([的了在是把被])\1/g,
    replace: (match, fullText) => {
      const idx = match.index
      const prevChar = idx > 0 ? fullText[idx - 1] : ''
      const nextChar = fullText[idx + 2] || ''
      const nextTwo = fullText.slice(idx, idx + 4)
      const prevTwo = fullText.slice(Math.max(0, idx - 2), idx + 2)

      // 目的的 / 标的的 / 的的喀喀
      if (match[1] === '的' && (prevChar === '目' || prevChar === '标' || nextTwo === '的的喀喀')) {
        return null
      }
      // 不了了之 / 草草了了 / 一目了了 / 小时了了
      if (match[1] === '了' && (nextChar === '之' || prevChar === '草' || prevChar === '目' || prevChar === '时' || prevTwo.includes('草草') || prevTwo.includes('一目'))) {
        return null
      }
      // 是是非非（含前接“总是”等情况：总是是是非非）/ 在在皆是 / 把把都
      const surrounding = fullText.slice(Math.max(0, idx - 1), idx + 5)
      if (match[1] === '是' && surrounding.includes('是是非非')) {
        return null
      }
      if (match[1] === '在' && nextChar === '皆') {
        return null
      }
      if (match[1] === '把' && nextChar === '都') {
        return null
      }
      return {
        replacement: match[1],
        reasonZh: `存在重复虚词「${match[0]}」，建议保留单个「${match[1]}」。`,
        reasonEn: `Duplicate Chinese particle "${match[0]}"; keep a single "${match[1]}".`,
      }
    },
  },
  {
    id: 'zh-common-typos',
    category: 'grammar',
    pattern: CHINESE_TYPO_REGEX,
    replace: (match) => {
      const fixed = CHINESE_TYPO_MAP[match[1]]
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
  // 否定不当（双重否定导致语意相反）
  {
    id: 'zh-double-negative',
    category: 'grammar',
    pattern: /(避免|防止)不再|切忌不要|禁止不要|免不了不/g,
    replace: (match) => {
      const raw = match[0]
      const fixed = raw === '切忌不要'
        ? '切忌'
        : raw === '禁止不要'
          ? '禁止'
          : raw === '免不了不'
            ? '免不了'
            : `${match[1]}再`
      return {
        replacement: fixed,
        reasonZh: `「${raw}」属于否定不当/双重否定，语意与原意相反，建议改为「${fixed}」。`,
        reasonEn: `Improper double negation in "${raw}"; replace with "${fixed}".`,
      }
    },
  },
  // 关联词错配（只有...就 → 只有...才；只要...才 → 只要...就）
  {
    id: 'zh-correlative-mismatch',
    category: 'grammar',
    pattern: /(只有)([^，。！？\n]{2,28}，\s*)就|(只要)([^，。！？\n]{2,28}，\s*)才/g,
    replace: (match) => {
      if (match[1]) {
        return {
          replacement: `${match[1]}${match[2]}才`,
          reasonZh: '关联词搭配不当：「只有……」表示必要条件，应与「才」搭配，而非「就」。',
          reasonEn: 'Correlative conjunction mismatch: pair "只有..." with "才" rather than "就".',
        }
      }
      return {
        replacement: `${match[3]}${match[4]}就`,
        reasonZh: '关联词搭配不当：「只要……」表示充分条件，应与「就」搭配，而非「才」。',
        reasonEn: 'Correlative conjunction mismatch: pair "只要..." with "就" rather than "才".',
      }
    },
  },
  // 介词淹没主语（通过...，使我...）
  {
    id: 'zh-missing-subject-by-preposition',
    category: 'grammar',
    pattern: /(通过|经过)([^，。！？\n]{2,24}，\s*)([使让令])(我们|大家|人们|学生|团队|[我他她])/g,
    replace: match => ({
      replacement: `${match[1]}${match[2]}${match[4]}`,
      reasonZh: `「${match[1]}……，${match[3]}……」介词与使令动词连用会导致主语残缺，删去「${match[3]}」后句子主语更清晰。`,
      reasonEn: `Combining "${match[1]}..." with "${match[3]}" omits the grammatical subject; remove "${match[3]}".`,
    }),
  },
  // 修复：排除 "给出了准确的回答" / "获得了迅速的发展" 等明显作名词宾语的定语结构
  {
    id: 'zh-de-adverb',
    category: 'grammar',
    pattern: /(认真|仔细|迅速|快速|慢慢|静静|努力|积极|认真仔细|顺利|成功|清晰|准确|悄悄|轻轻)的(学习|工作|阅读|思考|完成|解决|发展|运行|执行|前进|成长|回答|表达|离开|[走说看写听])/g,
    replace: (match, fullText) => {
      const before = fullText.slice(Math.max(0, match.index - 8), match.index)
      const after = fullText.slice(match.index + match[0].length, match.index + match[0].length + 2)
      const targetWord = match[2]
      // 若目标词是常见名动两用词（发展/回答/表达/工作/学习/思考/成长/执行），且处于名词性定语语境中，跳过不误报
      const nounLikeVerbs = new Set(['发展', '回答', '表达', '工作', '学习', '思考', '成长', '完成', '解决', '运行', '执行'])
      if (nounLikeVerbs.has(targetWord)) {
        if (/(?:一个|一种|一份|一次|一项|带来|给出|取得|获得|保持|提供|形成|呈现|做出|作出|实现|追求|[有是])$/.test(before)) {
          return null
        }
        if (/^(?:[的和与、，。！？；]|$)/.test(after)) {
          return null
        }
      }
      return {
        replacement: `${match[1]}地${match[2]}`,
        reasonZh: `副词/状语「${match[1]}」修饰动词「${match[2]}」时，结构助词应使用「地」而非「的」。`,
        reasonEn: `Use adverbial particle "地" before verb "${match[2]}" instead of "的".`,
      }
    },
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
  {
    id: 'zh-redundant-currently-ing',
    category: 'idiomatic',
    pattern: /目前正在/g,
    replace: () => ({
      replacement: '正在',
      reasonZh: '“目前”与“正在”时间义重叠，直接保留“正在”更凝练自然。',
      reasonEn: '"目前" and "正在" overlap in time reference; "正在" alone is more concise.',
    }),
  },
  {
    id: 'zh-redundant-increasingly',
    category: 'idiomatic',
    pattern: /更加越来越|越来越更/g,
    replace: () => ({
      replacement: '越来越',
      reasonZh: '程度递增副词叠用显得累赘，保留“越来越”表达更顺畅。',
      reasonEn: 'Redundant degree adverbs; keep "越来越".',
    }),
  },
  {
    id: 'zh-redundant-triumph-return',
    category: 'idiomatic',
    pattern: /凯旋归来/g,
    replace: () => ({
      replacement: '凯旋',
      reasonZh: '“凯旋”本身已含“胜利归来”之意，与“归来”语意重复，精简为“凯旋”更规范。',
      reasonEn: '"凯旋" already means returning victoriously; remove the redundant "归来".',
    }),
  },
  {
    id: 'zh-redundant-laugh',
    category: 'idiomatic',
    pattern: /忍俊不禁地笑(?:了起来|了)?/g,
    replace: () => ({
      replacement: '忍俊不禁',
      reasonZh: '“忍俊不禁”已包含“忍不住发笑”之意，无需再加“地笑”，精简后更地道。',
      reasonEn: '"忍俊不禁" already means unable to hold back a laugh; omit the redundant "地笑".',
    }),
  },
  {
    id: 'zh-redundant-gap',
    category: 'idiomatic',
    pattern: /悬殊很大/g,
    replace: () => ({
      replacement: '悬殊',
      reasonZh: '“悬殊”已表示“相差很大”，无需再叠加“很大”。',
      reasonEn: '"悬殊" already means a huge disparity; omit the redundant "很大".',
    }),
  },
]

/**
 * 将单条修改应用到指定原文上（优先使用精确偏移，无偏移时执行局部替换）
 */
export function applySingleGrammarIssue(originalText: string, issue: GrammarIssue): string {
  if (!originalText) {
    return originalText
  }
  if (
    typeof issue.start === 'number'
    && typeof issue.end === 'number'
    && issue.start >= 0
    && issue.end <= originalText.length
    && issue.start <= issue.end
  ) {
    const rawSlice = originalText.slice(issue.start, issue.end)
    // 保留 slice 首尾未被 trim 的空白
    const leadingWs = rawSlice.match(/^\s*/)?.[0] || ''
    const trailingWs = rawSlice.match(/\s*$/)?.[0] || ''
    const isTrimmedMatch = rawSlice.trim() === issue.original.trim()
    const replacement = isTrimmedMatch
      ? (issue.suggestion ? `${leadingWs}${issue.suggestion}${trailingWs}` : (leadingWs && trailingWs ? ' ' : ''))
      : issue.suggestion
    return originalText.slice(0, issue.start) + replacement + originalText.slice(issue.end)
  }

  if (issue.original) {
    const idx = originalText.indexOf(issue.original)
    if (idx >= 0) {
      return originalText.slice(0, idx) + issue.suggestion + originalText.slice(idx + issue.original.length)
    }
  }
  return originalText
}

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
 * 基于两级（句级 + 词级）LCS 的纯本地 JS Diff 算法
 * 支持精确偏移绑定 + 顺序消费匹配，彻底解决段落中重复同类错误全部指向第一条 issueId 的问题。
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

  // 记录每个片段在 original 中的位置，优先做精确偏移匹配；无偏移时按顺序消费匹配
  let origCursor = 0
  let activeGroupIssueIndex = -1
  const consumedIssueIndices = new Set<number>()

  for (const seg of merged) {
    if (seg.type === 'equal') {
      origCursor += seg.text.length
      // 遇到包含非空白词的未改动片段，结束当前变更块分组
      if (seg.text.trim().length > 0) {
        if (activeGroupIssueIndex >= 0) {
          consumedIssueIndices.add(activeGroupIssueIndex)
          activeGroupIssueIndex = -1
        }
      }
      continue
    }

    const segOrigStart = origCursor
    const segOrigEnd = seg.type === 'delete' ? origCursor + seg.text.length : origCursor
    if (seg.type === 'delete') {
      origCursor = segOrigEnd
    }

    // 1. 优先精确偏移匹配（local rules / Harper / Proofreader 均携带精确 start/end）
    let matchedIdx = -1
    for (let i = 0; i < issues.length; i++) {
      const issue = issues[i]
      if (typeof issue.start !== 'number' || typeof issue.end !== 'number') {
        continue
      }
      const overlaps = seg.type === 'delete'
        ? segOrigStart < issue.end && segOrigEnd > issue.start
        : segOrigStart >= issue.start && segOrigStart <= issue.end
      if (overlaps) {
        // 如果多个相邻 issue 恰好在边界接触（例如 insert 落在 [prev.end == next.start]），优先选词面吻合的
        if (matchedIdx < 0) {
          matchedIdx = i
        }
        else {
          const curHit = seg.type === 'delete'
            ? matchesSpan(seg.text, issue.original)
            : matchesSpan(seg.text, issue.suggestion)
          if (curHit) {
            matchedIdx = i
          }
        }
      }
    }

    // 2. 若无精确偏移（例如浏览器 Prompt API / 回译），优先复用同一变更组的 active issue，其次按顺序查找尚未消费的 issue
    if (matchedIdx < 0 && activeGroupIssueIndex >= 0) {
      const curIssue = issues[activeGroupIssueIndex]
      const ok = seg.type === 'delete'
        ? matchesSpan(seg.text, curIssue.original)
        : matchesSpan(seg.text, curIssue.suggestion)
      if (ok) {
        matchedIdx = activeGroupIssueIndex
      }
    }

    if (matchedIdx < 0) {
      for (let i = 0; i < issues.length; i++) {
        if (consumedIssueIndices.has(i)) {
          continue
        }
        const issue = issues[i]
        if (
          (seg.type === 'delete' && matchesSpan(seg.text, issue.original))
          || (seg.type === 'insert' && matchesSpan(seg.text, issue.suggestion))
        ) {
          matchedIdx = i
          break
        }
      }
    }

    // 3. 兜底匹配（允许跨已消费集合查找）
    if (matchedIdx < 0) {
      matchedIdx = issues.findIndex((issue) => {
        return (seg.type === 'delete' && matchesSpan(seg.text, issue.original))
          || (seg.type === 'insert' && matchesSpan(seg.text, issue.suggestion))
      })
    }

    if (matchedIdx >= 0) {
      const matched = issues[matchedIdx]
      seg.category = matched.category
      seg.issueId = matched.id
      activeGroupIssueIndex = matchedIdx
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

const ARTICLES_SET = new Set(['a', 'an', 'the'])
const DETERMINERS_SET = new Set([
  'a',
  'an',
  'the',
  'this',
  'that',
  'these',
  'those',
  'some',
  'any',
  'each',
  'every',
  'my',
  'your',
  'his',
  'her',
  'its',
  'our',
  'their',
])
const PREPOSITIONS_SET = new Set([
  'in',
  'on',
  'at',
  'to',
  'for',
  'with',
  'of',
  'by',
  'from',
  'about',
  'into',
  'onto',
  'over',
  'under',
  'through',
  'across',
  'between',
  'among',
  'during',
  'after',
  'before',
  'as',
  'upon',
  'within',
  'without',
  'toward',
  'towards',
  'against',
  'around',
])
const CONJUNCTIONS_SET = new Set([
  'and',
  'but',
  'or',
  'so',
  'yet',
  'because',
  'although',
  'though',
  'while',
  'whereas',
  'however',
  'therefore',
  'that',
  'which',
  'who',
  'if',
  'when',
  'since',
  'unless',
  'as',
])
const MODALS_SET = new Set([
  'can',
  'could',
  'will',
  'would',
  'shall',
  'should',
  'may',
  'might',
  'must',
])
const INTENSIFIERS_SET = new Set([
  'very',
  'really',
  'so',
  'quite',
  'rather',
  'pretty',
  'extremely',
  'super',
  'just',
  'actually',
  'basically',
  'literally',
])
const LIGHT_VERBS_SET = new Set([
  'make',
  'makes',
  'made',
  'making',
  'do',
  'does',
  'did',
  'doing',
  'have',
  'has',
  'had',
  'having',
  'take',
  'takes',
  'took',
  'taking',
  'get',
  'gets',
  'got',
  'getting',
  'give',
  'gives',
  'gave',
  'giving',
  'put',
  'puts',
  'putting',
  'keep',
  'keeps',
  'kept',
  'keeping',
  'hold',
  'holds',
  'held',
  'holding',
  'turn',
  'turns',
  'turned',
  'turning',
  'bring',
  'brings',
  'brought',
  'bringing',
  'set',
  'sets',
  'setting',
  'go',
  'goes',
  'went',
  'going',
  'come',
  'comes',
  'came',
  'coming',
])

const CONTRACTION_EXPANSION_MAP: Record<string, string> = {
  'don\'t': 'do not',
  'doesn\'t': 'does not',
  'didn\'t': 'did not',
  'can\'t': 'cannot',
  'cannot': 'can not',
  'won\'t': 'will not',
  'wouldn\'t': 'would not',
  'shouldn\'t': 'should not',
  'couldn\'t': 'could not',
  'isn\'t': 'is not',
  'aren\'t': 'are not',
  'wasn\'t': 'was not',
  'weren\'t': 'were not',
  'haven\'t': 'have not',
  'hasn\'t': 'has not',
  'hadn\'t': 'had not',
  'i\'m': 'i am',
  'you\'re': 'you are',
  'we\'re': 'we are',
  'they\'re': 'they are',
  'he\'s': 'he is',
  'she\'s': 'she is',
  'it\'s': 'it is',
  'that\'s': 'that is',
  'there\'s': 'there is',
  'i\'ve': 'i have',
  'you\'ve': 'you have',
  'we\'ve': 'we have',
  'they\'ve': 'they have',
  'i\'ll': 'i will',
  'you\'ll': 'you will',
  'we\'ll': 'we will',
  'they\'ll': 'they will',
  'let\'s': 'let us',
}

const IRREGULAR_FAMILY_GROUPS: string[][] = [
  ['be', 'am', 'is', 'are', 'was', 'were', 'been', 'being'],
  ['have', 'has', 'had', 'having'],
  ['do', 'does', 'did', 'done', 'doing'],
  ['go', 'goes', 'went', 'gone', 'going'],
  ['make', 'makes', 'made', 'making'],
  ['take', 'takes', 'took', 'taken', 'taking'],
  ['get', 'gets', 'got', 'gotten', 'getting'],
  ['give', 'gives', 'gave', 'given', 'giving'],
  ['come', 'comes', 'came', 'coming'],
  ['see', 'sees', 'saw', 'seen', 'seeing'],
  ['know', 'knows', 'knew', 'known', 'knowing'],
  ['think', 'thinks', 'thought', 'thinking'],
  ['find', 'finds', 'found', 'finding'],
  ['tell', 'tells', 'told', 'telling'],
  ['say', 'says', 'said', 'saying'],
  ['write', 'writes', 'wrote', 'written', 'writing'],
  ['speak', 'speaks', 'spoke', 'spoken', 'speaking'],
  ['keep', 'keeps', 'kept', 'keeping'],
  ['begin', 'begins', 'began', 'begun', 'beginning'],
  ['grow', 'grows', 'grew', 'grown', 'growing'],
  ['bring', 'brings', 'brought', 'bringing'],
  ['build', 'builds', 'built', 'building'],
  ['choose', 'chooses', 'chose', 'chosen', 'choosing'],
  ['feel', 'feels', 'felt', 'feeling'],
  ['leave', 'leaves', 'left', 'leaving'],
  ['meet', 'meets', 'met', 'meeting'],
  ['run', 'runs', 'ran', 'running'],
  ['send', 'sends', 'sent', 'sending'],
  ['spend', 'spends', 'spent', 'spending'],
  ['understand', 'understands', 'understood', 'understanding'],
]

const WORD_TO_FAMILY = new Map<string, number>()
IRREGULAR_FAMILY_GROUPS.forEach((group, idx) => {
  for (const w of group) {
    WORD_TO_FAMILY.set(w, idx)
  }
})

function extractLowerWords(text: string): string[] {
  return (text.toLowerCase().replace(/’/g, '\'').match(/[a-z0-9']+/g) || [])
}

function areInflectionVariants(a: string, b: string): boolean {
  if (!a || !b || a === b) {
    return false
  }
  const famA = WORD_TO_FAMILY.get(a)
  if (famA !== undefined && famA === WORD_TO_FAMILY.get(b)) {
    return true
  }
  const stripSuffix = (w: string) => w
    .replace(/ies$/, 'y')
    .replace(/ied$/, 'y')
    .replace(/(?:ing|ed|es|er|est|ly|s)$/, '')
  const rootA = stripSuffix(a)
  const rootB = stripSuffix(b)
  if (rootA.length >= 3 && (rootA === rootB || a.startsWith(rootB) || b.startsWith(rootA))) {
    return true
  }
  return false
}

function looksPassivePhrase(words: string[]): boolean {
  const beSet = new Set(['be', 'am', 'is', 'are', 'was', 'were', 'been', 'being'])
  for (let i = 0; i < words.length - 1; i++) {
    if (beSet.has(words[i])) {
      const next = words[i + 1]
      if (next.endsWith('ed') || next.endsWith('en') || ['made', 'done', 'built', 'sent', 'kept', 'held', 'found', 'told', 'said', 'seen', 'known', 'shown'].includes(next)) {
        return true
      }
    }
  }
  return false
}

/**
 * 语言学差异归因解释器：针对本地回译或 AI 漏写解析的最小短语差异块，自动生成具体原因解析
 */
export function explainIdiomaticDiffHunk(
  original: string,
  suggestion: string,
  isZhUI: boolean,
): string {
  const origTrim = original.trim()
  const suggTrim = suggestion.trim()
  const origWords = extractLowerWords(origTrim)
  const suggWords = extractLowerWords(suggTrim)

  const origJoined = origWords.join(' ')
  const suggJoined = suggWords.join(' ')

  if (origWords.length > 0 && origJoined === suggJoined) {
    return isZhUI
      ? `调整了「${origTrim}」的标点或大小写为「${suggTrim}」，使英文断句与书面格式更规范自然。`
      : `Adjusted punctuation or capitalization ("${origTrim}" → "${suggTrim}") for cleaner standard formatting.`
  }

  if (origWords.length === 0 && suggWords.length > 0) {
    if (suggWords.every(w => ARTICLES_SET.has(w))) {
      return isZhUI
        ? `补充冠词「${suggTrim}」，更符合英语名词的泛指/特指限定习惯。`
        : `Added the article "${suggTrim}" to match standard English noun determination.`
    }
    if (suggWords.every(w => PREPOSITIONS_SET.has(w))) {
      return isZhUI
        ? `补充介词「${suggTrim}」，使动宾或修饰搭配更完整地道。`
        : `Added the preposition "${suggTrim}" for a more natural collocation.`
    }
    if (suggWords.every(w => CONJUNCTIONS_SET.has(w))) {
      return isZhUI
        ? `补充衔接词「${suggTrim}」，让分句之间的语义过渡更顺畅自然。`
        : `Added the connector "${suggTrim}" to make the clause transition smoother.`
    }
    return isZhUI
      ? `补充「${suggTrim}」，使句子语义更完整、更贴合英语母语表达习惯。`
      : `Added "${suggTrim}" for a more complete and natural-sounding phrasing.`
  }

  if (suggWords.length === 0 && origWords.length > 0) {
    if (origWords.every(w => ARTICLES_SET.has(w))) {
      return isZhUI
        ? `省略多余冠词「${origTrim}」，泛指、抽象或固定搭配中通常不加该冠词。`
        : `Omitted the unnecessary article "${origTrim}" for more natural usage.`
    }
    if (origWords.every(w => PREPOSITIONS_SET.has(w))) {
      return isZhUI
        ? `省略多余介词「${origTrim}」，直接衔接后续成分更简洁地道。`
        : `Removed the unnecessary preposition "${origTrim}" for cleaner phrasing.`
    }
    if (origWords.every(w => INTENSIFIERS_SET.has(w))) {
      return isZhUI
        ? `精简冗余修饰词「${origTrim}」，英文表达更干练克制。`
        : `Trimmed the filler modifier "${origTrim}" for tighter, more natural prose.`
    }
    return isZhUI
      ? `删去冗余成分「${origTrim}」，让句式更简洁利落、贴近母语习惯。`
      : `Removed redundant "${origTrim}" to make the sentence more concise.`
  }

  if (CONTRACTION_EXPANSION_MAP[origJoined] === suggJoined) {
    return isZhUI
      ? `将缩略形式「${origTrim}」展开为「${suggTrim}」，书面语境下表达更清晰正式。`
      : `Expanded "${origTrim}" to "${suggTrim}" for a clearer, more formal written tone.`
  }
  if (CONTRACTION_EXPANSION_MAP[suggJoined] === origJoined) {
    return isZhUI
      ? `将「${origTrim}」合并为缩略形式「${suggTrim}」，语气更自然贴近日常母语表达。`
      : `Contracted "${origTrim}" to "${suggTrim}" for a more natural conversational flow.`
  }

  if (
    origWords.length >= 2
    && origWords.length === suggWords.length
    && [...origWords].sort().join(' ') === [...suggWords].sort().join(' ')
  ) {
    return isZhUI
      ? `将词序由「${origTrim}」调整为「${suggTrim}」，更符合英语母语的修饰语序与信息重心习惯。`
      : `Reordered "${origTrim}" to "${suggTrim}" for more natural English word order and emphasis.`
  }

  if (origWords.every(w => DETERMINERS_SET.has(w)) && suggWords.every(w => DETERMINERS_SET.has(w))) {
    return isZhUI
      ? `将限定词/冠词「${origTrim}」调整为「${suggTrim}」，在特指、泛指或指代关系上更贴合语境。`
      : `Changed determiner "${origTrim}" to "${suggTrim}" for more accurate specificity and reference.`
  }

  if (origWords.every(w => PREPOSITIONS_SET.has(w)) && suggWords.every(w => PREPOSITIONS_SET.has(w))) {
    return isZhUI
      ? `将介词「${origTrim}」替换为「${suggTrim}」，更符合英语固定介词搭配与空间/逻辑用法。`
      : `Replaced preposition "${origTrim}" with "${suggTrim}" to match idiomatic English collocation.`
  }

  if (
    (origWords.every(w => MODALS_SET.has(w)) || origJoined === 'have to' || origJoined === 'need to')
    && (suggWords.every(w => MODALS_SET.has(w)) || suggJoined === 'have to' || suggJoined === 'need to')
  ) {
    return isZhUI
      ? `将情态表达「${origTrim}」调整为「${suggTrim}」，语气的委婉度或确定感更贴合母语表达习惯。`
      : `Adjusted modal phrasing from "${origTrim}" to "${suggTrim}" for a more natural tone and nuance.`
  }

  if (origWords.every(w => CONJUNCTIONS_SET.has(w)) && suggWords.every(w => CONJUNCTIONS_SET.has(w))) {
    return isZhUI
      ? `将衔接词「${origTrim}」改为「${suggTrim}」，分句间的逻辑关系表达更准确自然。`
      : `Changed connector "${origTrim}" to "${suggTrim}" for clearer logical flow between clauses.`
  }

  const origPassive = looksPassivePhrase(origWords)
  const suggPassive = looksPassivePhrase(suggWords)
  if (origPassive !== suggPassive) {
    return isZhUI
      ? suggPassive
        ? `改为被动表达「${suggTrim}」替代「${origTrim}」，突出动作承受对象，语境更客观地道。`
        : `将较迂回的被动表达「${origTrim}」改为主动形式「${suggTrim}」，表达更直接有力。`
      : suggPassive
        ? `Used passive phrasing "${suggTrim}" instead of "${origTrim}" for a more natural focus.`
        : `Shifted from passive "${origTrim}" to active "${suggTrim}" for more direct phrasing.`
  }

  if (origWords.length === 1 && suggWords.length === 1 && areInflectionVariants(origWords[0], suggWords[0])) {
    return isZhUI
      ? `调整词形/时态（「${origTrim}」→「${suggTrim}」），使时态呼应或单复数搭配更自然贴切。`
      : `Adjusted word form/tense ("${origTrim}" → "${suggTrim}") for smoother grammatical flow.`
  }

  if (origWords.length === 2 && INTENSIFIERS_SET.has(origWords[0]) && suggWords.length === 1) {
    return isZhUI
      ? `用更具表现力的精准词汇「${suggTrim}」替代「${origTrim}」，避免泛用程度副词「${origWords[0]}」，表达更地道。`
      : `Replaced "${origTrim}" with the stronger, more precise word "${suggTrim}" instead of a generic intensifier.`
  }

  const sharesTailWord = origWords.length >= 2
    && suggWords.length >= 2
    && origWords[origWords.length - 1] === suggWords[suggWords.length - 1]
  if (
    origWords[0] !== suggWords[0]
    && (
      (origWords.some(w => LIGHT_VERBS_SET.has(w)) && suggWords.some(w => LIGHT_VERBS_SET.has(w)))
      || (LIGHT_VERBS_SET.has(origWords[0]) && sharesTailWord)
    )
  ) {
    return isZhUI
      ? `优化动词固定搭配，用更精准的「${suggTrim}」替代泛用表达「${origTrim}」，更符合英语母语习惯。`
      : `Improved verb collocation from "${origTrim}" to the more precise "${suggTrim}".`
  }

  if (origWords.length >= suggWords.length + 2) {
    return isZhUI
      ? `将较冗长的「${origTrim}」精简为「${suggTrim}」，句式更紧凑凝练、信息传达更直接。`
      : `Condensed wordy "${origTrim}" into "${suggTrim}" for cleaner, more concise phrasing.`
  }

  if (suggWords.length >= origWords.length + 2) {
    return isZhUI
      ? `将「${origTrim}」展开为英语常用地道短语「${suggTrim}」，语义衔接更自然饱满。`
      : `Expanded "${origTrim}" into the more idiomatic English phrasing "${suggTrim}".`
  }

  if (origWords.length === 1 && suggWords.length === 1) {
    return isZhUI
      ? `将「${origTrim}」替换为更贴合语境的「${suggTrim}」，选词更精准地道、减少中式直译感。`
      : `Replaced "${origTrim}" with "${suggTrim}" for a more precise and natural word choice.`
  }

  return isZhUI
    ? `将「${origTrim}」润色为「${suggTrim}」，在短语搭配与语感节奏上更贴近英语母语表达习惯。`
    : `Refined "${origTrim}" to "${suggTrim}" for more natural idiomatic phrasing and flow.`
}

const HAS_CJK_REGEX = /[\u4E00-\u9FFF]/
const HAS_LATIN_REGEX = /[a-z]/i
const FULL_WIDTH_PUNCT_REGEX = /([a-z0-9])\s*([，。！？；：])(?:\s*([a-z0-9]))?/gi
const FULL_WIDTH_PUNCT_MAP: Record<string, string> = { '，': ',', '。': '.', '！': '!', '？': '?', '；': ';', '：': ':' }
const HALF_WIDTH_IN_ZH_REGEX = /([\u4E00-\u9FFF])([,!?;])([\u4E00-\u9FFF])|([\u4E00-\u9FFF])([!?])(?=\s|$)/g
const HALF_WIDTH_IN_ZH_MAP: Record<string, string> = { ',': '，', '!': '！', '?': '？', ';': '；' }
const MID_SENTENCE_CAP_REGEX = /([.!?]\s+)([a-z][a-z'-]*)/g
const LEADING_LOWERCASE_REGEX = /^[a-z]/
const FIRST_WORD_LOWERCASE_REGEX = /^[a-z]+/
const MULTI_SENTENCE_REGEX = /[.!?]\s+[A-Z]/
const ENDS_WITH_ALNUM_REGEX = /[a-z0-9]$/i
const LAST_WORD_REGEX = /([a-z0-9'’-]+)$/i

function compileLocalRules(rules: LocalRule[]): CompiledLocalRule[] {
  return rules.map((rule) => {
    const flags = rule.pattern.flags.includes('g') ? rule.pattern.flags : `${rule.pattern.flags}g`
    return {
      ...rule,
      globalPattern: new RegExp(rule.pattern.source, flags),
    }
  })
}

const COMPILED_ENGLISH_GRAMMAR_RULES = compileLocalRules(ENGLISH_GRAMMAR_RULES)
const COMPILED_ENGLISH_IDIOMATIC_RULES = compileLocalRules(ENGLISH_IDIOMATIC_RULES)
const COMPILED_CHINESE_GRAMMAR_RULES = compileLocalRules(CHINESE_GRAMMAR_RULES)
const COMPILED_CHINESE_IDIOMATIC_RULES = compileLocalRules(CHINESE_IDIOMATIC_RULES)

/**
 * 处理同一轮匹配中多个候选落入同一既有编辑连通簇的局部合并（按逆序保持与逐条 applyTrackedEdit 完全等价）
 */
function applyTrackedEditClusterLocal(
  originalText: string,
  localCurrent: string,
  localEdits: TrackedEdit[],
  clusterCands: TrackedEditCandidate[],
  baseOffset: number,
  baseOrigDelta: number,
  protectedRanges: ProtectedRange[],
  ignoredKeys?: ReadonlySet<string>,
): { current: string, edits: TrackedEdit[], changed: boolean } {
  let cur = localCurrent
  let edits = localEdits
  let changed = false

  for (let cIdx = clusterCands.length - 1; cIdx >= 0; cIdx--) {
    const candidate = clusterCands[cIdx]
    const curStart = candidate.curStart - baseOffset
    const curEnd = candidate.curEnd - baseOffset
    const { replacement } = candidate

    if (cur.slice(curStart, curEnd) === replacement) {
      continue
    }

    let firstOverlapIdx = -1
    let lastOverlapIdx = -1
    for (let i = 0; i < edits.length; i++) {
      const e = edits[i]
      if (e.curStart < curEnd && e.curEnd > curStart) {
        if (firstOverlapIdx < 0) {
          firstOverlapIdx = i
        }
        lastOverlapIdx = i
      }
    }

    const hasOverlap = firstOverlapIdx >= 0
    const unionCurStart = hasOverlap ? Math.min(curStart, edits[firstOverlapIdx].curStart) : curStart
    const unionCurEnd = hasOverlap ? Math.max(curEnd, edits[lastOverlapIdx].curEnd) : curEnd

    const prefix = cur.slice(unionCurStart, curStart)
    const suffix = cur.slice(curEnd, unionCurEnd)
    const unionReplacement = prefix + replacement + suffix

    const deltaBefore = (pos: number): number => {
      let delta = baseOrigDelta
      for (const e of edits) {
        if (e.curEnd <= pos) {
          delta += e.replacement.length - (e.origEnd - e.origStart)
        }
        else {
          break
        }
      }
      return delta
    }

    const unionOrigStart = hasOverlap && unionCurStart === edits[firstOverlapIdx].curStart
      ? edits[firstOverlapIdx].origStart
      : (unionCurStart + baseOffset) - deltaBefore(unionCurStart)

    const unionOrigEnd = hasOverlap && unionCurEnd === edits[lastOverlapIdx].curEnd
      ? edits[lastOverlapIdx].origEnd
      : (unionCurEnd + baseOffset) - deltaBefore(unionCurEnd)

    if (overlapsProtected(unionOrigStart, unionOrigEnd, protectedRanges)) {
      continue
    }

    const origSlice = originalText.slice(unionOrigStart, unionOrigEnd)
    if (origSlice === unionReplacement) {
      continue
    }

    if (ignoredKeys && ignoredKeys.size > 0) {
      const candOrig = cur.slice(curStart, curEnd)
      const directKey = buildGrammarIgnoreKey({
        category: candidate.category,
        original: candOrig,
        suggestion: replacement,
      })
      const mergedKey = buildGrammarIgnoreKey({
        category: candidate.category,
        original: origSlice,
        suggestion: unionReplacement,
      })
      if (ignoredKeys.has(directKey) || ignoredKeys.has(mergedKey)) {
        continue
      }
    }

    const delta = unionReplacement.length - (unionCurEnd - unionCurStart)
    cur = cur.slice(0, unionCurStart) + unionReplacement + cur.slice(unionCurEnd)

    let mergedCategory: GrammarIssueCategory = candidate.category
    if (mergedCategory !== 'grammar' && hasOverlap) {
      for (let i = firstOverlapIdx; i <= lastOverlapIdx; i++) {
        if (edits[i].category === 'grammar') {
          mergedCategory = 'grammar'
          break
        }
      }
    }

    const mergedEdit: TrackedEdit = {
      origStart: unionOrigStart,
      origEnd: unionOrigEnd,
      curStart: unionCurStart,
      curEnd: unionCurStart + unionReplacement.length,
      replacement: unionReplacement,
      category: mergedCategory,
      reason: candidate.reason,
      ruleId: candidate.ruleId,
      source: candidate.source,
    }

    const nextEdits: TrackedEdit[] = []
    let inserted = false
    for (let i = 0; i < edits.length; i++) {
      if (hasOverlap && i >= firstOverlapIdx && i <= lastOverlapIdx) {
        if (!inserted) {
          nextEdits.push(mergedEdit)
          inserted = true
        }
        continue
      }
      const e = edits[i]
      if (!inserted && e.curStart >= unionCurEnd) {
        nextEdits.push(mergedEdit)
        inserted = true
      }
      if (e.curStart >= unionCurEnd) {
        nextEdits.push({
          ...e,
          curStart: e.curStart + delta,
          curEnd: e.curEnd + delta,
        })
      }
      else {
        nextEdits.push(e)
      }
    }
    if (!inserted) {
      nextEdits.push(mergedEdit)
    }

    edits = nextEdits
    changed = true
  }

  return { current: cur, edits, changed }
}

/**
 * 单遍线性批量偏移合并工具：向有序非重叠的 TrackedEdit 列表中合入一组有序非重叠候选改动
 * 在 O(E + K) 扫描内完成重叠合并与原文偏移反推，且每条规则至多重建一次 current 字符串（O(N)）。
 */
function applyTrackedEditsBatch(
  originalText: string,
  current: string,
  edits: TrackedEdit[],
  candidates: TrackedEditCandidate[],
  protectedRanges: ProtectedRange[],
  ignoredKeys?: ReadonlySet<string>,
): { current: string, edits: TrackedEdit[] } {
  if (candidates.length === 0) {
    return { current, edits }
  }

  const hasIgnored = Boolean(ignoredKeys && ignoredKeys.size > 0)
  let nextEdits: TrackedEdit[] | null = null
  let textChunks: string[] = []
  let lastCopiedCurPos = 0
  let editIdx = 0
  let origDelta = 0
  let curShift = 0

  for (let candIdx = 0; candIdx < candidates.length; candIdx++) {
    const candidate = candidates[candIdx]
    const { curStart, curEnd, replacement } = candidate

    // 推进并输出所有严格位于当前候选之前的既有编辑
    while (editIdx < edits.length && edits[editIdx].curEnd <= curStart) {
      const e = edits[editIdx]
      if (nextEdits !== null) {
        if (curShift === 0) {
          nextEdits.push(e)
        }
        else {
          nextEdits.push({
            ...e,
            curStart: e.curStart + curShift,
            curEnd: e.curEnd + curShift,
          })
        }
      }
      origDelta += e.replacement.length - (e.origEnd - e.origStart)
      editIdx++
    }

    // 找出所有与 [curStart, curEnd] 相交的既有编辑（edits[editIdx].curEnd > curStart 已保证）
    const overlapStart = editIdx
    let overlapEnd = editIdx
    while (overlapEnd < edits.length && edits[overlapEnd].curStart < curEnd) {
      overlapEnd++
    }

    const hasOverlap = overlapEnd > overlapStart
    const unionCurStart = hasOverlap ? Math.min(curStart, edits[overlapStart].curStart) : curStart
    const unionCurEnd = hasOverlap ? Math.max(curEnd, edits[overlapEnd - 1].curEnd) : curEnd

    // 若后续候选也与当前合并区间相交，收集连通簇并在局部子串上按精确语义合并
    if (candIdx + 1 < candidates.length && candidates[candIdx + 1].curStart < unionCurEnd) {
      let clusterEndCand = candIdx + 1
      let clusterOverlapEnd = overlapEnd
      let clusterCurEnd = unionCurEnd
      while (clusterEndCand < candidates.length && candidates[clusterEndCand].curStart < clusterCurEnd) {
        const nextCand = candidates[clusterEndCand]
        while (clusterOverlapEnd < edits.length && edits[clusterOverlapEnd].curStart < nextCand.curEnd) {
          clusterOverlapEnd++
        }
        clusterCurEnd = Math.max(
          clusterCurEnd,
          nextCand.curEnd,
          clusterOverlapEnd > overlapStart ? edits[clusterOverlapEnd - 1].curEnd : nextCand.curEnd,
        )
        clusterEndCand++
      }

      const clusterCurStart = unionCurStart
      const localEdits: TrackedEdit[] = []
      for (let i = overlapStart; i < clusterOverlapEnd; i++) {
        const e = edits[i]
        localEdits.push({
          ...e,
          curStart: e.curStart - clusterCurStart,
          curEnd: e.curEnd - clusterCurStart,
        })
      }

      const localRes = applyTrackedEditClusterLocal(
        originalText,
        current.slice(clusterCurStart, clusterCurEnd),
        localEdits,
        candidates.slice(candIdx, clusterEndCand),
        clusterCurStart,
        origDelta,
        protectedRanges,
        ignoredKeys,
      )

      if (localRes.changed) {
        if (nextEdits === null) {
          nextEdits = overlapStart > 0 ? edits.slice(0, overlapStart) : []
          textChunks = []
        }
        textChunks.push(current.slice(lastCopiedCurPos, clusterCurStart), localRes.current)
        lastCopiedCurPos = clusterCurEnd

        for (const le of localRes.edits) {
          nextEdits.push({
            ...le,
            curStart: le.curStart + clusterCurStart + curShift,
            curEnd: le.curEnd + clusterCurStart + curShift,
          })
        }

        curShift += localRes.current.length - (clusterCurEnd - clusterCurStart)
        for (let i = overlapStart; i < clusterOverlapEnd; i++) {
          const e = edits[i]
          origDelta += e.replacement.length - (e.origEnd - e.origStart)
        }
        editIdx = clusterOverlapEnd
      }

      candIdx = clusterEndCand - 1
      continue
    }

    const candOrig = current.slice(curStart, curEnd)
    if (candOrig === replacement) {
      continue
    }

    const prefix = unionCurStart < curStart ? current.slice(unionCurStart, curStart) : ''
    const suffix = curEnd < unionCurEnd ? current.slice(curEnd, unionCurEnd) : ''
    const unionReplacement = prefix + replacement + suffix

    const unionOrigStart = hasOverlap && unionCurStart === edits[overlapStart].curStart
      ? edits[overlapStart].origStart
      : unionCurStart - origDelta

    let unionOrigEnd: number
    if (hasOverlap && unionCurEnd === edits[overlapEnd - 1].curEnd) {
      unionOrigEnd = edits[overlapEnd - 1].origEnd
    }
    else {
      let deltaAtEnd = origDelta
      for (let j = overlapStart; j < overlapEnd; j++) {
        const e = edits[j]
        deltaAtEnd += e.replacement.length - (e.origEnd - e.origStart)
      }
      // 兼容恰好位于 unionCurEnd 处的零长度删除编辑，与 deltaBefore(unionCurEnd) 保持一致
      for (let j = overlapEnd; j < edits.length && edits[j].curEnd <= unionCurEnd; j++) {
        const e = edits[j]
        deltaAtEnd += e.replacement.length - (e.origEnd - e.origStart)
      }
      unionOrigEnd = unionCurEnd - deltaAtEnd
    }

    if (overlapsProtected(unionOrigStart, unionOrigEnd, protectedRanges)) {
      continue
    }

    const origSlice = originalText.slice(unionOrigStart, unionOrigEnd)
    if (origSlice === unionReplacement) {
      continue
    }

    // 若单条候选本身或合并后的最终改动被用户忽略，跳过不应用
    if (hasIgnored) {
      const directKey = buildGrammarIgnoreKey({
        category: candidate.category,
        original: candOrig,
        suggestion: replacement,
      })
      const mergedKey = buildGrammarIgnoreKey({
        category: candidate.category,
        original: origSlice,
        suggestion: unionReplacement,
      })
      if (ignoredKeys!.has(directKey) || ignoredKeys!.has(mergedKey)) {
        continue
      }
    }

    // 合并原因说明：以语法错误优先，并保留清晰表述
    let mergedCategory: GrammarIssueCategory = candidate.category
    if (mergedCategory !== 'grammar' && hasOverlap) {
      for (let j = overlapStart; j < overlapEnd; j++) {
        if (edits[j].category === 'grammar') {
          mergedCategory = 'grammar'
          break
        }
      }
    }

    if (nextEdits === null) {
      nextEdits = overlapStart > 0 ? edits.slice(0, overlapStart) : []
      textChunks = []
    }
    textChunks.push(current.slice(lastCopiedCurPos, unionCurStart), unionReplacement)
    lastCopiedCurPos = unionCurEnd

    const shiftedStart = unionCurStart + curShift
    nextEdits.push({
      origStart: unionOrigStart,
      origEnd: unionOrigEnd,
      curStart: shiftedStart,
      curEnd: shiftedStart + unionReplacement.length,
      replacement: unionReplacement,
      category: mergedCategory,
      reason: candidate.reason,
      ruleId: candidate.ruleId,
      source: candidate.source,
    })

    curShift += unionReplacement.length - (unionCurEnd - unionCurStart)
    for (let j = overlapStart; j < overlapEnd; j++) {
      const e = edits[j]
      origDelta += e.replacement.length - (e.origEnd - e.origStart)
    }
    editIdx = overlapEnd
  }

  if (nextEdits === null) {
    return { current, edits }
  }

  for (let i = editIdx; i < edits.length; i++) {
    const e = edits[i]
    if (curShift === 0) {
      nextEdits.push(e)
    }
    else {
      nextEdits.push({
        ...e,
        curStart: e.curStart + curShift,
        curEnd: e.curEnd + curShift,
      })
    }
  }

  textChunks.push(current.slice(lastCopiedCurPos))
  return {
    current: textChunks.join(''),
    edits: nextEdits,
  }
}

function buildResultFromTrackedEdits(
  originalText: string,
  edits: TrackedEdit[],
  ignoredKeys?: ReadonlySet<string>,
): { correctedText: string, issues: GrammarIssue[] } {
  const sorted = [...edits].sort((a, b) => a.origStart - b.origStart)
  const kept: TrackedEdit[] = []
  const issues: GrammarIssue[] = []

  for (const edit of sorted) {
    const orig = originalText.slice(edit.origStart, edit.origEnd)
    const ignoreKey = buildGrammarIgnoreKey({
      category: edit.category,
      original: orig,
      suggestion: edit.replacement,
    })
    if (ignoredKeys?.has(ignoreKey)) {
      continue
    }
    kept.push(edit)
    issues.push({
      id: `${edit.ruleId}_${issues.length + 1}`,
      category: edit.category,
      original: orig.trim() || orig,
      suggestion: edit.replacement.trim(),
      reason: edit.reason,
      start: edit.origStart,
      end: edit.origEnd,
      ignoreKey,
      source: edit.source,
    })
  }

  if (kept.length === 0) {
    return { correctedText: originalText, issues }
  }

  const chunks: string[] = []
  let cursor = 0
  for (const e of kept) {
    chunks.push(originalText.slice(cursor, e.origStart), e.replacement)
    cursor = e.origEnd
  }
  chunks.push(originalText.slice(cursor))

  return { correctedText: chunks.join(''), issues }
}

/**
 * 运行本地规则库（英文 / 中文），返回基于原文偏移的有序非重叠编辑集合
 */
function runLocalRulesTracked(
  text: string,
  options: Pick<GrammarAnalyzeOptions, 'checkGrammar' | 'checkIdiomatic' | 'uiLocale' | 'ignoredKeys'>,
  protectedRanges: ProtectedRange[],
): { current: string, edits: TrackedEdit[] } {
  const isZhUI = !options.uiLocale || options.uiLocale.toLowerCase().startsWith('zh')
  const hasCjk = HAS_CJK_REGEX.test(text)
  const hasLatin = HAS_LATIN_REGEX.test(text)

  const activeRules: CompiledLocalRule[] = []
  if (hasLatin) {
    if (options.checkGrammar) {
      activeRules.push(...COMPILED_ENGLISH_GRAMMAR_RULES)
    }
    if (options.checkIdiomatic) {
      activeRules.push(...COMPILED_ENGLISH_IDIOMATIC_RULES)
    }
  }
  if (hasCjk) {
    if (options.checkGrammar) {
      activeRules.push(...COMPILED_CHINESE_GRAMMAR_RULES)
    }
    if (options.checkIdiomatic) {
      activeRules.push(...COMPILED_CHINESE_IDIOMATIC_RULES)
    }
  }

  let current = text
  let edits: TrackedEdit[] = []

  // 纯英文文本中混入中文全角标点时自动提示改为英文半角标点
  if (options.checkGrammar && hasLatin && !hasCjk) {
    FULL_WIDTH_PUNCT_REGEX.lastIndex = 0
    let fwCandidates: TrackedEditCandidate[] | null = null
    for (let m = FULL_WIDTH_PUNCT_REGEX.exec(current); m !== null; m = FULL_WIDTH_PUNCT_REGEX.exec(current)) {
      if (m[0].length === 0) {
        FULL_WIDTH_PUNCT_REGEX.lastIndex++
        continue
      }
      const ascii = FULL_WIDTH_PUNCT_MAP[m[2]]
      const replacement = m[3] ? `${m[1]}${ascii} ${m[3]}` : `${m[1]}${ascii}`
      if (fwCandidates === null) {
        fwCandidates = []
      }
      fwCandidates.push({
        curStart: m.index,
        curEnd: m.index + m[0].length,
        replacement,
        category: 'grammar',
        reason: isZhUI
          ? `英文句子中混入了中文全角标点「${m[2]}」，建议替换为英文半角标点「${ascii}」。`
          : `Replace full-width punctuation "${m[2]}" with standard ASCII "${ascii}".`,
        ruleId: 'en-fullwidth-punct',
        source: 'rule',
      })
    }
    if (fwCandidates !== null) {
      const res = applyTrackedEditsBatch(text, current, edits, fwCandidates, protectedRanges, options.ignoredKeys)
      current = res.current
      edits = res.edits
    }
  }

  // 纯中文文本中汉字间混入英文半角逗号/问号/叹号/分号
  if (options.checkGrammar && hasCjk && !hasLatin) {
    HALF_WIDTH_IN_ZH_REGEX.lastIndex = 0
    let hwCandidates: TrackedEditCandidate[] | null = null
    for (let m = HALF_WIDTH_IN_ZH_REGEX.exec(current); m !== null; m = HALF_WIDTH_IN_ZH_REGEX.exec(current)) {
      if (m[0].length === 0) {
        HALF_WIDTH_IN_ZH_REGEX.lastIndex++
        continue
      }
      if (m[1] && m[2] && m[3]) {
        const full = HALF_WIDTH_IN_ZH_MAP[m[2]]
        if (hwCandidates === null) {
          hwCandidates = []
        }
        hwCandidates.push({
          curStart: m.index,
          curEnd: m.index + m[0].length,
          replacement: `${m[1]}${full}${m[3]}`,
          category: 'grammar',
          reason: isZhUI
            ? `中文句子中混入了英文半角标点「${m[2]}」，建议改为中文全角标点「${full}」。`
            : `Use full-width Chinese punctuation "${full}" instead of "${m[2]}".`,
          ruleId: 'zh-halfwidth-punct',
          source: 'rule',
        })
      }
      else if (m[4] && m[5]) {
        const full = HALF_WIDTH_IN_ZH_MAP[m[5]]
        if (hwCandidates === null) {
          hwCandidates = []
        }
        hwCandidates.push({
          curStart: m.index,
          curEnd: m.index + m[0].length,
          replacement: `${m[4]}${full}`,
          category: 'grammar',
          reason: isZhUI
            ? `中文句子中混入了英文半角标点「${m[5]}」，建议改为中文全角标点「${full}」。`
            : `Use full-width Chinese punctuation "${full}" instead of "${m[5]}".`,
          ruleId: 'zh-halfwidth-punct',
          source: 'rule',
        })
      }
    }
    if (hwCandidates !== null) {
      const res = applyTrackedEditsBatch(text, current, edits, hwCandidates, protectedRanges, options.ignoredKeys)
      current = res.current
      edits = res.edits
    }
  }

  for (const rule of activeRules) {
    const regex = rule.globalPattern
    regex.lastIndex = 0
    let candidates: TrackedEditCandidate[] | null = null

    for (let match = regex.exec(current); match !== null; match = regex.exec(current)) {
      const original = match[0]
      if (original.length === 0) {
        regex.lastIndex++
      }
      const evaluated = rule.replace(match, current)
      if (!evaluated) {
        continue
      }
      if (evaluated.replacement === original) {
        continue
      }
      if (candidates === null) {
        candidates = []
      }
      candidates.push({
        curStart: match.index,
        curEnd: match.index + original.length,
        replacement: evaluated.replacement,
        category: rule.category,
        reason: isZhUI ? evaluated.reasonZh : evaluated.reasonEn,
        ruleId: rule.id,
        source: 'rule',
      })
    }

    if (candidates !== null) {
      const applied = applyTrackedEditsBatch(text, current, edits, candidates, protectedRanges, options.ignoredKeys)
      current = applied.current
      edits = applied.edits
    }
  }

  // 英文句首大写（覆盖首句及段落内后续各句，跳过 e.g. / Mr. 等缩写）+ 多句段落末尾标点检查
  if (options.checkGrammar && hasLatin && !hasCjk) {
    const words = current.trim().split(/\s+/)
    if (words.length >= 3 && LEADING_LOWERCASE_REGEX.test(current.trimStart())) {
      const leadingSpaces = current.length - current.trimStart().length
      const firstWordMatch = current.slice(leadingSpaces).match(FIRST_WORD_LOWERCASE_REGEX)
      if (firstWordMatch) {
        const origWord = firstWordMatch[0]
        const capWord = origWord[0].toUpperCase() + origWord.slice(1)
        const applied = applyTrackedEditsBatch(text, current, edits, [{
          curStart: leadingSpaces,
          curEnd: leadingSpaces + origWord.length,
          replacement: capWord,
          category: 'grammar',
          reason: isZhUI
            ? '英文句子首字母需要大写。'
            : 'Capitalize the first letter of an English sentence.',
          ruleId: 'sentence_cap',
          source: 'rule',
        }], protectedRanges, options.ignoredKeys)
        current = applied.current
        edits = applied.edits
      }
    }

    // 段落内第 2 句及之后的句首字母大写检查
    MID_SENTENCE_CAP_REGEX.lastIndex = 0
    let midCapCandidates: TrackedEditCandidate[] | null = null
    for (let capMatch = MID_SENTENCE_CAP_REGEX.exec(current); capMatch !== null; capMatch = MID_SENTENCE_CAP_REGEX.exec(current)) {
      if (capMatch[0].length === 0) {
        MID_SENTENCE_CAP_REGEX.lastIndex++
        continue
      }
      const beforePunct = current.slice(Math.max(0, capMatch.index - 12), capMatch.index + 1)
      if (ABBREVIATION_ENDING.test(beforePunct)) {
        continue
      }
      const word = capMatch[2]
      const wordStart = capMatch.index + capMatch[1].length
      if (midCapCandidates === null) {
        midCapCandidates = []
      }
      midCapCandidates.push({
        curStart: wordStart,
        curEnd: wordStart + word.length,
        replacement: word[0].toUpperCase() + word.slice(1),
        category: 'grammar',
        reason: isZhUI
          ? '新句子的首字母需要大写。'
          : 'Capitalize the first letter of a new sentence.',
        ruleId: 'mid_sentence_cap',
        source: 'rule',
      })
    }
    if (midCapCandidates !== null) {
      const applied = applyTrackedEditsBatch(text, current, edits, midCapCandidates, protectedRanges, options.ignoredKeys)
      current = applied.current
      edits = applied.edits
    }

    // 多句段落末尾遗漏句号检测
    const trimmedEnd = current.trimEnd()
    if (MULTI_SENTENCE_REGEX.test(trimmedEnd) && ENDS_WITH_ALNUM_REGEX.test(trimmedEnd)) {
      const lastWordMatch = trimmedEnd.match(LAST_WORD_REGEX)
      if (lastWordMatch) {
        const lastWord = lastWordMatch[1]
        const wordStart = trimmedEnd.length - lastWord.length
        const applied = applyTrackedEditsBatch(text, current, edits, [{
          curStart: wordStart,
          curEnd: trimmedEnd.length,
          replacement: `${lastWord}.`,
          category: 'grammar',
          reason: isZhUI
            ? '多句英文段落末尾缺少句末标点，建议补全句号「.」。'
            : 'Missing terminal punctuation at the end of the paragraph; add a period ".".',
          ruleId: 'missing_terminal_period',
          source: 'rule',
        }], protectedRanges, options.ignoredKeys)
        current = applied.current
        edits = applied.edits
      }
    }
  }

  return { current, edits }
}

function formatProofreaderReason(
  type: string | undefined,
  explanation: string | undefined,
  original: string,
  suggestion: string,
  isZhUI: boolean,
): string {
  if (explanation?.trim()) {
    return explanation.trim()
  }
  const typeMapZh: Record<string, string> = {
    'spelling': `拼写错误：建议将「${original}」修正为「${suggestion}」。`,
    'punctuation': `标点符号错误：建议调整为「${suggestion}」。`,
    'capitalization': `大小写规范：建议将「${original}」改为「${suggestion}」。`,
    'preposition': `介词搭配有误：建议改为「${suggestion}」。`,
    'missing-words': `成分缺失：建议补充「${suggestion}」。`,
    'grammar': `语法错误：建议将「${original}」改为「${suggestion}」。`,
  }
  const typeMapEn: Record<string, string> = {
    'spelling': `Spelling error: replace "${original}" with "${suggestion}".`,
    'punctuation': `Punctuation error: replace with "${suggestion}".`,
    'capitalization': `Capitalization error: replace "${original}" with "${suggestion}".`,
    'preposition': `Preposition error: replace with "${suggestion}".`,
    'missing-words': `Missing word(s): insert "${suggestion}".`,
    'grammar': `Grammar error: replace "${original}" with "${suggestion}".`,
  }
  const key = (type || '').toLowerCase()
  if (isZhUI) {
    return typeMapZh[key] || '浏览器原生 Proofreader 检测到语法或拼写错误。'
  }
  return typeMapEn[key] || 'Grammar or spelling error detected by on-device Proofreader.'
}

/**
 * 尝试使用浏览器原生 Proofreader API（当开启「语法纠错」时均优先尝试，开启地道润色时在其结果上叠加）
 */
async function tryBrowserProofreader(
  text: string,
  options: GrammarAnalyzeOptions,
): Promise<{ correctedText: string, issues: GrammarIssue[] } | null> {
  const proofreaderAPI = (globalThis as any).Proofreader || (globalThis as any).ai?.proofreader
  if (!proofreaderAPI || typeof proofreaderAPI.create !== 'function') {
    return null
  }
  try {
    const lang = options.sourceLanguage && options.sourceLanguage !== 'auto'
      ? options.sourceLanguage.split('-')[0]
      : (/[\u4E00-\u9FFF]/.test(text) ? 'zh' : 'en')

    if (typeof proofreaderAPI.availability === 'function') {
      let avail: any
      try {
        avail = await proofreaderAPI.availability({ expectedInputLanguages: [lang] })
      }
      catch {
        avail = await proofreaderAPI.availability()
      }
      if (avail !== 'available' && avail !== 'readily') {
        return null
      }
    }

    let instance: any
    try {
      instance = await proofreaderAPI.create({
        expectedInputLanguages: [lang],
        signal: options.signal,
      })
    }
    catch {
      instance = await proofreaderAPI.create({ signal: options.signal })
    }

    const res = await instance.proofread(text, { signal: options.signal })
    instance.destroy?.()
    if (!res || typeof res.correctedInput !== 'string') {
      return null
    }

    const isZhUI = !options.uiLocale || options.uiLocale.toLowerCase().startsWith('zh')
    const edits: TrackedEdit[] = []

    if (Array.isArray(res.corrections)) {
      for (let idx = 0; idx < res.corrections.length; idx++) {
        const c = res.corrections[idx]
        if (typeof c?.startIndex !== 'number' || typeof c?.endIndex !== 'number') {
          continue
        }
        const orig = text.slice(c.startIndex, c.endIndex)
        const sugg = String(c.correction ?? '')
        if (!orig && !sugg) {
          continue
        }
        edits.push({
          origStart: c.startIndex,
          origEnd: c.endIndex,
          curStart: c.startIndex,
          curEnd: c.endIndex,
          replacement: sugg,
          category: 'grammar',
          reason: formatProofreaderReason(c.type, c.explanation, orig.trim(), sugg.trim(), isZhUI),
          ruleId: 'proofreader',
          source: 'proofreader',
        })
      }
    }

    if (edits.length > 0) {
      return buildResultFromTrackedEdits(text, edits, options.ignoredKeys)
    }

    // 若浏览器仅返回 correctedInput 而未返回 corrections 数组，使用 Diff 补齐
    const corrected = res.correctedInput
    if (corrected.trim() !== text.trim()) {
      const hunks = extractDiffHunks(text, corrected)
      const issues: GrammarIssue[] = []
      for (const h of hunks) {
        const ignoreKey = buildGrammarIgnoreKey({ category: 'grammar', original: h.original, suggestion: h.suggestion })
        if (options.ignoredKeys?.has(ignoreKey)) {
          continue
        }
        issues.push({
          id: `proofreader_${issues.length + 1}`,
          category: 'grammar',
          original: h.original,
          suggestion: h.suggestion,
          reason: explainIdiomaticDiffHunk(h.original, h.suggestion, isZhUI),
          ignoreKey,
          source: 'proofreader',
        })
      }
      return { correctedText: issues.length > 0 ? corrected : text, issues }
    }

    return { correctedText: text, issues: [] }
  }
  catch {
    return null
  }
}

const GRAMMAR_AI_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    correctedText: { type: 'string' },
    issues: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          category: { type: 'string', enum: ['grammar', 'idiomatic'] },
          original: { type: 'string' },
          suggestion: { type: 'string' },
          reason: { type: 'string' },
        },
        required: ['category', 'original', 'suggestion', 'reason'],
      },
    },
  },
  required: ['correctedText', 'issues'],
}

/**
 * 尝试使用浏览器原生端侧 AI (Prompt API / LanguageModel) 进行深度语法与地道分析
 * 支持 responseConstraint 结构化约束 + Diff 兜底补齐缺失解析 + 过滤本地忽略项。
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
      'Preserve URLs, emails, numbers, code snippets, and the original meaning.',
      'Return ONLY a valid JSON object (no markdown fences, no extra prose) with this exact shape:',
      '{"correctedText":"<full corrected text>","issues":[{"category":"grammar"|"idiomatic","original":"<original span>","suggestion":"<improved span>","reason":"<concise explanation>"}]}',
      `Write every "reason" field in ${reasonLang}.`,
      'If the text is already completely correct and natural for the requested scope, return the original text as "correctedText" and an empty "issues" array [].',
    ].join('\n')

    const session = await lm.create({
      systemPrompt,
      signal: options.signal,
    })

    const promptInput = `Analyze and improve the following text:\n\n${text}`
    let raw: unknown
    try {
      raw = await session.prompt(promptInput, {
        signal: options.signal,
        responseConstraint: GRAMMAR_AI_RESPONSE_SCHEMA,
      })
    }
    catch {
      raw = await session.prompt(promptInput, {
        signal: options.signal,
      })
    }
    session.destroy?.()

    if (!raw || typeof raw !== 'string') {
      return null
    }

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
            const orig = String(item?.original || '').trim()
            const sugg = String(item?.suggestion || '').trim()
            const rawReason = String(item?.reason || '').trim()
            const ignoreKey = buildGrammarIgnoreKey({ category: cat, original: orig, suggestion: sugg })
            return {
              id: `ai_${idx + 1}`,
              category: cat,
              original: orig,
              suggestion: sugg,
              reason: rawReason || explainIdiomaticDiffHunk(orig, sugg, isZhUI),
              ignoreKey,
              source: 'browser-ai' as const,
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
            if (item.ignoreKey && options.ignoredKeys?.has(item.ignoreKey)) {
              return false
            }
            return true
          })
      : []

    let correctedText = parsed.correctedText.trim() || text.trim()

    // 若用户忽略了部分 AI 建议，尝试将对应片段回滚为原文
    if (options.ignoredKeys && options.ignoredKeys.size > 0 && Array.isArray(parsed.issues)) {
      for (const item of parsed.issues) {
        const cat: GrammarIssueCategory = item?.category === 'idiomatic' ? 'idiomatic' : 'grammar'
        const orig = String(item?.original || '').trim()
        const sugg = String(item?.suggestion || '').trim()
        const key = buildGrammarIgnoreKey({ category: cat, original: orig, suggestion: sugg })
        if (options.ignoredKeys.has(key) && orig && sugg && correctedText.includes(sugg)) {
          correctedText = correctedText.replace(sugg, orig)
        }
      }
    }

    // 兜底一致性校验：若 correctedText 有修改但 AI 未在 issues 中列出，自动用 Diff 补全解析
    if (correctedText !== text.trim() && rawIssues.length === 0) {
      const hunks = extractDiffHunks(text.trim(), correctedText)
      const fallbackCat: GrammarIssueCategory = options.checkGrammar ? 'grammar' : 'idiomatic'
      for (const hunk of hunks.slice(0, 12)) {
        const ignoreKey = buildGrammarIgnoreKey({ category: fallbackCat, original: hunk.original, suggestion: hunk.suggestion })
        if (options.ignoredKeys?.has(ignoreKey)) {
          continue
        }
        rawIssues.push({
          id: `ai_hunk_${rawIssues.length + 1}`,
          category: fallbackCat,
          original: hunk.original,
          suggestion: hunk.suggestion,
          reason: explainIdiomaticDiffHunk(hunk.original, hunk.suggestion, isZhUI),
          ignoreKey,
          source: 'browser-ai',
        })
      }
    }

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
 * 回译语义保真守卫：防止机翻回译丢失数字、翻转否定极性或破坏 URL/代码
 */
function isSafeBackTranslation(original: string, candidate: string, protectedRanges: ProtectedRange[]): boolean {
  if (!candidate) {
    return false
  }
  const normOrig = original.toLowerCase().replace(/[^a-z0-9]/g, '')
  const normCand = candidate.toLowerCase().replace(/[^a-z0-9]/g, '')
  if (!normCand || normCand === normOrig) {
    return false
  }
  const lenRatio = candidate.length / Math.max(original.length, 1)
  if (lenRatio < 0.65 || lenRatio > 1.45) {
    return false
  }

  // 保护 URL / 邮箱 / 代码段不被回译破坏
  for (const r of protectedRanges) {
    const token = original.slice(r.start, r.end).trim()
    if (token && !candidate.includes(token)) {
      return false
    }
  }

  // 保护数字完全一致
  const numsOrig = (original.match(/\b\d+(?:[.,]\d+)?%?\b/g) || []).sort().join('|')
  const numsCand = (candidate.match(/\b\d+(?:[.,]\d+)?%?\b/g) || []).sort().join('|')
  if (numsOrig !== numsCand) {
    return false
  }

  // 保护否定极性不被意外翻转
  const negRegex = /\b(?:not|never|no|none|nobody|nothing|neither|nowhere|without|cannot|can't|won't|don't|doesn't|didn't|isn't|aren't|wasn't|weren't|haven't|hasn't|hadn't|wouldn't|shouldn't|couldn't|mustn't)\b/gi
  const negOrig = (original.match(negRegex) || []).length
  const negCand = (candidate.match(negRegex) || []).length
  if ((negOrig > 0 && negCand === 0) || (negOrig === 0 && negCand > 0)) {
    return false
  }

  return true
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
  const isZhUI = !options.uiLocale || options.uiLocale.toLowerCase().startsWith('zh')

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

  const protectedRanges = findProtectedRanges(cleanText)

  // 1a. 若开启了语法纠错且浏览器支持原生 Proofreader API，优先尝试（即使同时开启地道润色也不再跳过）
  if (checkGrammar) {
    const proofreadRes = await tryBrowserProofreader(cleanText, { ...options, checkGrammar, checkIdiomatic })
    if (proofreadRes) {
      let finalText = proofreadRes.correctedText
      const finalIssues = [...proofreadRes.issues]
      let engine: GrammarEngineType = 'proofreader'

      // 若同时开启了地道润色，在 Proofreader 纠错结果之上叠加本地地道规则
      if (checkIdiomatic) {
        const idiomRanges = findProtectedRanges(finalText)
        const idiomTracked = runLocalRulesTracked(finalText, {
          checkGrammar: false,
          checkIdiomatic: true,
          uiLocale: options.uiLocale,
          ignoredKeys: options.ignoredKeys,
        }, idiomRanges)
        const idiomBuilt = buildResultFromTrackedEdits(finalText, idiomTracked.edits, options.ignoredKeys)
        if (idiomBuilt.issues.length > 0) {
          finalText = idiomBuilt.correctedText
          // 偏移已针对中间态文本，清除 start/end 以免与 cleanText 偏移错位
          for (const it of idiomBuilt.issues) {
            finalIssues.push({ ...it, start: undefined, end: undefined })
          }
          engine = 'proofreader+idiomatic'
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
  }

  // 1b. 若浏览器端侧 Prompt API (LanguageModel) 已就绪，优先使用端侧大模型分析
  const aiRes = await tryBrowserLanguageModel(cleanText, { ...options, checkGrammar, checkIdiomatic })
  if (aiRes) {
    return aiRes
  }

  // 2. 本地高精准规则引擎（支持偏移合并与保护区）
  const localTracked = runLocalRulesTracked(cleanText, {
    checkGrammar,
    checkIdiomatic,
    uiLocale: options.uiLocale,
    ignoredKeys: options.ignoredKeys,
  }, protectedRanges)

  const mergedEdits: TrackedEdit[] = [...localTracked.edits]
  let usedHarper = false

  // 3. 本地离线 Harper WASM 引擎（针对英文文本提供词性级语法 + 开放词表拼写纠错，与本地规则互补合并）
  const hasLatin = /[a-z]/i.test(cleanText)
  if (options.enableHarper !== false && hasLatin && !options.signal?.aborted) {
    try {
      const harperEdits = await runHarperCheck(cleanText, {
        checkGrammar,
        checkIdiomatic,
        protectedRanges,
        signal: options.signal,
      })

      if (harperEdits.length > 0 && !options.signal?.aborted) {
        const localEdits = localTracked.edits
        let orderedHarper = harperEdits
        for (let i = 1; i < harperEdits.length; i++) {
          if (harperEdits[i].start < harperEdits[i - 1].start) {
            orderedHarper = [...harperEdits].sort((a, b) => a.start - b.start)
            break
          }
        }

        let localIdx = 0
        let lastAcceptedHarperEnd = -1
        for (const h of orderedHarper) {
          // 若与本地规则或已采纳 Harper 区间重叠，保留前者；不重叠则补全检出
          if (h.start < lastAcceptedHarperEnd) {
            continue
          }
          while (localIdx < localEdits.length && localEdits[localIdx].origEnd <= h.start) {
            localIdx++
          }
          if (localIdx < localEdits.length && localEdits[localIdx].origStart < h.end) {
            continue
          }
          const ignoreKey = buildGrammarIgnoreKey({
            category: h.category,
            original: h.original,
            suggestion: h.replacement,
          })
          if (options.ignoredKeys?.has(ignoreKey)) {
            continue
          }
          mergedEdits.push({
            origStart: h.start,
            origEnd: h.end,
            curStart: h.start,
            curEnd: h.end,
            replacement: h.replacement,
            category: h.category,
            reason: isZhUI ? h.reasonZh : h.reasonEn,
            ruleId: `harper_${h.kind.toLowerCase()}`,
            source: 'harper',
          })
          lastAcceptedHarperEnd = h.end
          usedHarper = true
        }
      }
    }
    catch {
      // Harper WASM 加载异常时静默保留本地规则结果
    }
  }

  const built = buildResultFromTrackedEdits(cleanText, mergedEdits, options.ignoredKeys)
  let finalText = built.correctedText
  const finalIssues = [...built.issues]
  let engine: GrammarEngineType = usedHarper ? 'local-rules+harper' : 'local-rules'

  // 4. 若开启了「地道润色」且提供了本地 Translator 回译能力，针对英文句子尝试本地回译润色对比（带语义保真校验）
  const isEnglishText = hasLatin && !/[\u4E00-\u9FFF]/.test(cleanText)
  const wordCount = cleanText.split(/\s+/).length
  if (checkIdiomatic && isEnglishText && wordCount >= 3 && options.backTranslate && !options.signal?.aborted) {
    try {
      const polished = await options.backTranslate(finalText)
      if (polished && !options.signal?.aborted) {
        const trimmedPolished = polished.trim()
        const finalProtected = findProtectedRanges(finalText)
        if (isSafeBackTranslation(finalText, trimmedPolished, finalProtected)) {
          const hunks = extractDiffHunks(finalText, trimmedPolished)
          const acceptedHunks = hunks.slice(0, 12).filter((hunk) => {
            const key = buildGrammarIgnoreKey({
              category: 'idiomatic',
              original: hunk.original,
              suggestion: hunk.suggestion,
            })
            return !options.ignoredKeys?.has(key)
          })

          if (acceptedHunks.length > 0 && acceptedHunks.length === hunks.slice(0, 12).length) {
            for (const hunk of acceptedHunks) {
              finalIssues.push({
                id: `backtranslate_${finalIssues.length + 1}`,
                category: 'idiomatic',
                original: hunk.original,
                suggestion: hunk.suggestion,
                reason: explainIdiomaticDiffHunk(hunk.original, hunk.suggestion, isZhUI),
                ignoreKey: buildGrammarIgnoreKey({
                  category: 'idiomatic',
                  original: hunk.original,
                  suggestion: hunk.suggestion,
                }),
                source: 'backtranslate',
              })
            }
            finalText = trimmedPolished
            engine = usedHarper ? 'local-rules+harper+backtranslate' : 'local-rules+backtranslate'
          }
        }
      }
    }
    catch {
      // 本地回译不可用时静默保留规则与 Harper 结果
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
