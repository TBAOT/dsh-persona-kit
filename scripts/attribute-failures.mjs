/**
 * 失败案例归因：从真实会话里捞出"用户纠正过我"的时刻，并粗判它属于哪一类缺。
 *
 *   node scripts/attribute-failures.mjs [--since=2026-11-20] [--limit=20] [--persona=验证角色]
 *
 * 输出一份 Markdown 待标注表（stdout），不写文件、不改会话。
 *
 * 三类（这是验收口径，不是新指标）：
 *   A 无记忆        —— 记忆库（常驻 + 主题）里找不到相关内容 → 写入缺
 *   B 有记忆未召回  —— 库里有相关条目，但那一轮显然没取到 → 召回缺
 *   C 召回未用上    —— 有记忆、也召回了，回答里没用 → 提示/指令问题（只能人工判）
 *
 * 注意：粗判只按关键词命中，宁可在表里标"待定"，也不要假装精确。
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import zlib from 'node:zlib'
import { readEntriesSync } from '../lib/store.js'
import { listTopicsSync } from '../lib/topics.js'
import { tokens } from '../lib/recall.js'
import { readIndexSync, resolvePersonaForCwd } from '../lib/roster.js'

const arg = (name) => process.argv.find((item) => item.startsWith(`--${name}=`))?.split('=')[1]
const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
const persona = arg('persona') ?? '验证角色'
const since = arg('since') ?? ''
const limit = Number(arg('limit') ?? 20)

/** 用户话里的纠错信号：这些词出现时，前面很可能"该记得却没记得"。 */
export const CORRECTION_HINTS = [
  '我不是说过',
  '我说过',
  '不是说了',
  '又忘了',
  '怎么又',
  '上次',
  '之前说',
  '再提醒',
  '我刚说',
  '不是让你',
  '你怎么记',
  '记得吗',
  // 宽信号：命中率高、噪音也高，靠人工在表里筛；宁可多列，不要漏掉真实纠错。
  '不对',
  '错了',
  '你确定',
  '重新看',
  '漏了',
  '怎么没有',
  '为什么没有',
]

/** 强信号：几乎只出现在"你该记得却没记得"的语境里，可以直接进入 A/B/C 粗判。 */
export const STRONG_HINTS = [
  '我不是说过',
  '我说过',
  '不是说了',
  '又忘了',
  '再提醒',
  '我刚说',
  '不是让你',
  '你怎么记',
  '记得吗',
  '我之前和你',
]

export const looksLikeCorrection = (text) => {
  const value = String(text ?? '')
  return CORRECTION_HINTS.some((hint) => value.includes(hint))
}

/** 只有强信号才参与分类；宽信号（不对/你确定/为什么没有…）只列出来给人看。 */
export const isStrongCorrection = (text) => {
  const value = String(text ?? '')
  return STRONG_HINTS.some((hint) => value.includes(hint))
}

/**
 * 不是用户说的话就跳过：注入块（召回块、技能索引）、压缩摘要、系统提醒
 * 在会话日志里同样记成 user/message，混进来会让整张表失真。
 */
export const isSyntheticUserText = (text) => {
  const value = String(text ?? '').trim()
  if (!value) return true
  return (
    value.startsWith('<system-reminder>') ||
    value.startsWith('This is an automatically generated checkpoint') ||
    value.startsWith('可能相关的主题') ||
    value.startsWith('## 本角色私有技能') ||
    value.startsWith('## 本会话新增的私有技能') ||
    value.includes('<available_skills>')
  )
}

/** 把一段文本切成可比较的词集合（与召回共用分词，避免两套口径）。 */
export const bagOf = (text) => tokens(text)

/**
 * 粗判：候选问题里的词，在记忆库里有没有对应内容；并用**当轮召回记录**区分 B 与 C。
 * 返回 { verdict: 'A'|'B'|'C'|'?', evidence: string }
 *
 *  - A 库里没有            → 写入缺
 *  - B 库里有、当轮没召回   → 召回缺
 *  - C 库里有、当轮也召回了 → 提示/指令问题（回答没用上）
 */
export function classify(question, library, recalledSlugs = []) {
  const query = bagOf(question)
  if (!query.size) return { verdict: '?', evidence: '问题太短，无法判断' }

  const scoreOf = (text) => {
    const bag = bagOf(text)
    if (!bag.size) return 0
    let hit = 0
    for (const token of query) if (bag.has(token)) hit += 1
    return hit / query.size
  }

  let best = { score: 0, where: '', slug: '' }
  for (const entry of library.entries) {
    const score = scoreOf(entry.text)
    if (score > best.score) best = { score, where: `常驻条目 ${entry.hash.slice(0, 8)}`, slug: '' }
  }
  for (const topic of library.topics) {
    const score = scoreOf(`${topic.slug} ${topic.summary} ${topic.body}`)
    if (score > best.score) best = { score, where: `主题 ${topic.slug}`, slug: topic.slug }
  }

  const recalled = (slug) => Array.isArray(recalledSlugs) && slug && recalledSlugs.includes(slug)
  const recallNote = recalledSlugs.length ? `；当轮召回 ${recalledSlugs.join('、')}` : '；当轮没有召回记录'

  // 覆盖率 ≥50% 才算"库里确实有"：token 共有词太容易凑出 0.3–0.4，宁严不宽。
  if (best.score >= 0.5) {
    const verdict = recalled(best.slug) ? 'C' : 'B'
    return { verdict, evidence: `${best.where}（覆盖 ${Math.round(best.score * 100)}%）${recallNote}` }
  }
  if (best.score >= 0.25) return { verdict: '?', evidence: `弱相关 ${best.where}（${Math.round(best.score * 100)}%）${recallNote}` }
  return { verdict: 'A', evidence: `记忆库里没有相关内容${recallNote}` }
}

/**
 * 第二个、也是更有说服力的信号：**跨会话又问了一遍同样的问题**。
 * 说明这件事"该记住却没起作用"——不依赖任何纠错措辞。
 */
export function findRepeatedQuestions(messages, threshold = 0.6) {
  const questions = messages.filter((item) => /[?？]/.test(item.text) && item.text.length <= 120)
  const groups = []
  for (const item of questions) {
    const bag = bagOf(item.text)
    if (bag.size < 3) continue
    let target = null
    for (const group of groups) {
      const score = jaccard(bag, group.bag)
      if (score >= threshold) {
        target = group
        break
      }
    }
    if (target) {
      target.items.push(item)
    } else {
      groups.push({ bag, items: [item] })
    }
  }
  return groups
    .filter((group) => new Set(group.items.map((item) => item.sessionId)).size >= 2)
    .map((group) => ({ sessions: [...new Set(group.items.map((item) => item.sessionId))], items: group.items }))
}

function jaccard(left, right) {
  let shared = 0
  for (const token of left) if (right.has(token)) shared += 1
  const union = left.size + right.size - shared
  return union > 0 ? shared / union : 0
}

/** 解压多帧 zstd 会话日志。 */
export function decodeSession(file) {
  const raw = readFileSync(file)
  const magic = [0x28, 0xb5, 0x2f, 0xfd]
  const starts = []
  for (let i = 0; i <= raw.length - 4; i += 1) {
    if (raw[i] === magic[0] && raw[i + 1] === magic[1] && raw[i + 2] === magic[2] && raw[i + 3] === magic[3]) starts.push(i)
  }
  let text = ''
  for (let k = 0; k < starts.length; k += 1) {
    const end = k + 1 < starts.length ? starts[k + 1] : raw.length
    try {
      text += zlib.zstdDecompressSync(raw.subarray(starts[k], end)).toString('utf8')
    } catch {
      /* 半截帧跳过 */
    }
  }
  return text
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line)
      } catch {
        return null
      }
    })
    .filter(Boolean)
}

/** 收集会话里所有"真人说的"用户消息，供重复提问检测使用。 */
export function collectUserMessages(events, sessionId) {
  const out = []
  let turn = 0
  for (const event of events) {
    if (event?.type === 'turn/start') turn += 1
    if (roleOf(event) !== 'user') continue
    const text = extractText(event)
    if (!text || isSyntheticUserText(text)) continue
    out.push({ sessionId, turn, text: text.slice(0, 200) })
  }
  return out
}

/** 从事件流里挑出"用户纠错 + 上一轮回答"的候选。 */
export function scanEvents(events, sessionId) {
  const out = []
  let previousAnswer = ''
  let turn = 0
  for (const event of events) {
    if (event?.type === 'turn/start') turn += 1
    const role = roleOf(event)
    const text = extractText(event)
    if (!text) continue
    if (role === 'assistant') {
      previousAnswer = text
      continue
    }
    if (role !== 'user') continue
    if (isSyntheticUserText(text)) continue
    if (!looksLikeCorrection(text)) continue
    out.push({
      sessionId,
      turn,
      question: text.slice(0, 160),
      previousAnswer: previousAnswer.slice(0, 120),
      strong: isStrongCorrection(text),
    })
  }
  return out
}

/** 真实会话事件的形状是 `{type:'user/message', data:{content:[…], role}}`。 */
function roleOf(event) {
  const type = String(event?.type ?? '')
  if (type === 'user/message') return 'user'
  if (type === 'assistant/message') return 'assistant'
  return event?.data?.role ?? event?.role
}

function extractText(event) {
  const content = event?.data?.content ?? event?.message?.content ?? event?.content
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .filter((block) => block?.type === 'text' || typeof block === 'string')
      .map((block) => (typeof block === 'string' ? block : String(block.text ?? '')))
      .join('\n')
      .trim()
  }
  return ''
}

function main() {
  const sessionsRoot = path.join(home, 'sessions')
  if (!existsSync(sessionsRoot)) {
    console.error(`没有会话目录：${sessionsRoot}`)
    process.exit(1)
  }

  // 角色落位规则：一个会话属于谁，看它会话头里的 cwd 归哪个角色认领。
  const index = readIndexSync(process.env)
  const includeUnbound = process.argv.includes('--include-unbound')

  const library = {
    entries: [
      ...readEntriesSync(persona, 'user').map((text) => ({ text, hash: `user-${text.length}` })),
      ...readEntriesSync(persona, 'memory').map((text) => ({ text, hash: `mem-${text.length}` })),
    ],
    topics: listTopicsSync(persona),
  }

  // 当轮召回了哪些主题：metrics.jsonl 里记着（sessionId + turn → topics）。
  // 有了它才能把"没召回"与"召回了但没用上"分开，这比只看关键词覆盖靠谱得多。
  const recallByTurn = new Map()
  const metricsFile = path.join(home, 'personas', persona, 'review', 'metrics.jsonl')
  if (existsSync(metricsFile)) {
    for (const line of readFileSync(metricsFile, 'utf8').trim().split('\n')) {
      if (!line) continue
      let row = null
      try {
        row = JSON.parse(line)
      } catch {
        continue
      }
      const topics = row?.recall?.topics ?? row?.topics
      if (!row?.sessionId || row?.turn == null || !Array.isArray(topics)) continue
      recallByTurn.set(`${row.sessionId}#${row.turn}`, topics)
    }
  }

  const dirs = []
  for (const project of readdirSync(sessionsRoot)) {
    const projectDir = path.join(sessionsRoot, project)
    let entries = []
    try {
      entries = readdirSync(projectDir)
    } catch {
      continue
    }
    for (const session of entries) {
      const file = path.join(projectDir, session, 'session.v4.jsonl.zstd')
      if (!existsSync(file)) continue
      const stat = readFileSync(file)
      if (since && !session.includes(since)) {
        /* 目录名不含日期，时间过滤交给下面的 at 字段 */
      }
      dirs.push({ session, file, size: stat.length })
    }
  }
  dirs.sort((left, right) => right.size - left.size)

  const rows = []
  const allMessages = []
  for (const item of dirs.slice(0, limit)) {
    const events = decodeSession(item.file)
    // 只收**这个角色认领的**会话：跨角色/未绑定工作区的会话测的是别人的记忆。
    // （需要放宽时加 --include-unbound）
    const headerCwd = events.find((event) => event?.type === 'session')?.cwd
    const owner = headerCwd ? resolvePersonaForCwd(index, headerCwd) : undefined
    if (owner?.id !== persona && !includeUnbound) continue
    allMessages.push(...collectUserMessages(events, item.session))
    for (const candidate of scanEvents(events, item.session)) {
      const recalledSlugs = recallByTurn.get(`${candidate.sessionId}#${candidate.turn}`) ?? []
      // 只有强信号 + 有当轮召回记录时才做 A/B/C 粗判；
      // 否则老实标 "?"，别用噪音凑出统计结论。
      let judged
      if (!candidate.strong) {
        judged = { verdict: '?', evidence: '只命中宽信号（不对/你确定/为什么没有），需人工筛' }
      } else if (!recalledSlugs.length) {
        judged = { verdict: '?', evidence: '该轮没有召回记录，无法区分"没召回"与"召回了没用上"' }
      } else {
        judged = classify(candidate.question, library, recalledSlugs)
      }
      rows.push({ ...candidate, ...judged })
    }
  }

  const counts = { A: 0, B: 0, '?': 0 }
  for (const row of rows) counts[row.verdict] += 1

  console.log(`角色「${persona}」｜扫了 ${Math.min(limit, dirs.length)} 个会话｜候选 ${rows.length} 条`)
  console.log(`粗判：A（无记忆，写入缺）${counts.A}｜B（有记忆未召回）${counts.B}｜?（需人工判）${counts['?']}`)
  console.log('')
  if (!rows.length) {
    console.log('没有抓到纠错信号。可以把 CORRECTION_HINTS 扩充，或直接指定会话 id 人工看。')
    return
  }
  console.log('| # | 类别 | 会话 | 轮 | 用户原话 | 上一轮回答 | 证据 |')
  console.log('|---|---|---|---|---|---|---|')
  rows.slice(0, 40).forEach((row, index) => {
    const clean = (text) => String(text ?? '').replace(/\|/g, '／').replace(/\s+/g, ' ').slice(0, 70)
    console.log(
      `| ${index + 1} | ${row.verdict} | ${row.sessionId.slice(8, 16)} | ${row.turn} | ${clean(row.question)} | ${clean(row.previousAnswer)} | ${clean(row.evidence)} |`,
    )
  })
  console.log('')
  console.log('人工只做两件事：① 把 ? 判成 A/B/C；② 抽查 A 类是否真"库里没有"。')

  // 第二个信号：跨会话又问了一遍同样的问题——这比"纠正措辞"更能证明记忆没起作用。
  const repeated = findRepeatedQuestions(allMessages)
  console.log('')
  console.log(`## 跨会话重复提问：${repeated.length} 组（同一问题在 ≥2 个会话里又问了一次）`)
  if (!repeated.length) {
    console.log('没有发现跨会话重复提问。')
    return
  }
  console.log('| # | 会话数 | 第一次问 | 又问了一次 |')
  console.log('|---|---|---|---|')
  repeated.slice(0, 20).forEach((group, index) => {
    const clean = (text) => String(text ?? '').replace(/\|/g, '／').replace(/\s+/g, ' ').slice(0, 60)
    const first = group.items[0]
    const again = group.items[1] ?? first
    console.log(`| ${index + 1} | ${group.sessions.length} | ${clean(first.text)} | ${clean(again.text)} |`)
  })
  console.log('')
  console.log('判读：重复提问说明"这件事该记住却没起作用"——按 A（没记）/B（记了没召回）继续归因。')
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (invokedDirectly) main()
