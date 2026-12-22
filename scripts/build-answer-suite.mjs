/**
 * 答案级评测题库：校验 + 打印（不调模型、不改数据）。
 *
 *   node scripts/build-answer-suite.mjs --persona=思博机器人
 *
 * 题库文件（角色私有，不进公开仓库）：
 *   ~/.dsh/personas/<角色>/review/answer-suite.json
 *
 * 每条：{ id, kind: A|B|C|D, question, must: [关键词…], mustNot: [旧口径…], source }
 *   source: { type: 'work-suite', ref: 'work-1' }                  — 真实提问来自 work-suite
 *           | { type: 'session', session: 'session-…', turn: 43 }   — 真实提问来自会话日志
 *           | { type: 'correction', session: 'session-…', turn: 43, quote: '用户原话' }
 *
 * 校验规则：
 *   1. 四类齐全（A/B/C/D 各 ≥3 条，全部 12–16 条），id 唯一；
 *   2. A/C/D 的每条 must 关键词都要在当前可见记忆（非归档主题正文 + 有效常驻）里找得到；
 *      D 还要求 must 关键词横跨 ≥2 个来源（主题/常驻），否则不算"组合多篇"；
 *   3. C 必须有 ≥1 条 mustNot（旧口径）；B 的 must 必须为空；
 *   4. source 必须可核实：work-suite 题目原文对得上 / 会话日志里真有这句用户原话 / 纠错原话对得上。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { pathToFileURL } from 'node:url'

const DSH_HOME = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
const arg = (name) => process.argv.find((item) => item.startsWith(`--${name}=`))?.split('=')[1]
const persona = arg('persona') ?? '思博机器人'
const personaDir = path.join(DSH_HOME, 'personas', persona)
const suiteFile = path.join(personaDir, 'review', 'answer-suite.json')

const { listTopicsSync, isArchiveTopic, isTopicExpired } = await import(pathToFileURL(path.resolve('lib/topics.js')).href)
const { readEntriesSync, readMetaSync, visibleEntries } = await import(pathToFileURL(path.resolve('lib/store.js')).href)

const topics = listTopicsSync(persona).filter((topic) => !isArchiveTopic(topic) && !isTopicExpired(topic, 90))
const meta = readMetaSync(persona)
const entries = [...visibleEntries(readEntriesSync(persona, 'user'), meta), ...visibleEntries(readEntriesSync(persona, 'memory'), meta)]
const corpus = [
  ...topics.map((topic) => ({ name: `topic:${topic.slug}`, text: `${topic.summary ?? ''}\n${topic.body ?? ''}` })),
  ...entries.map((entry, i) => ({ name: `entry:${i}`, text: entry })),
]
// 技能正文也算「有 persona-kit」时模型拿得到的东西（能按需 read；无记忆条件里没有它）。
const skillsDir = path.join(personaDir, 'skills')
if (fs.existsSync(skillsDir)) {
  for (const name of fs.readdirSync(skillsDir)) {
    const file = path.join(skillsDir, name, 'SKILL.md')
    if (fs.existsSync(file)) corpus.push({ name: `skill:${name}`, text: fs.readFileSync(file, 'utf8') })
  }
}
const has = (needle) => {
  const q = String(needle).toLowerCase()
  return corpus.some((doc) => doc.text.toLowerCase().includes(q))
}
const sourcesOf = (needle) => {
  const q = String(needle).toLowerCase()
  return corpus.filter((doc) => doc.text.toLowerCase().includes(q)).map((doc) => doc.name)
}

// --- session log reader (multi-frame zstd by magic scan) ---
const sessionRoot = path.join(DSH_HOME, 'sessions')
function findSessionFile(sessionId) {
  if (!fs.existsSync(sessionRoot)) return null
  for (const ws of fs.readdirSync(sessionRoot)) {
    const dir = path.join(sessionRoot, ws, sessionId)
    for (const name of ['session.v4.jsonl.zstd', 'session.v4.jsonl']) {
      const file = path.join(dir, name)
      if (fs.existsSync(file)) return file
    }
  }
  return null
}
function sessionUserMessages(sessionId) {
  const file = findSessionFile(sessionId)
  if (!file) return null
  const buf = fs.readFileSync(file)
  let text
  if (file.endsWith('.zstd')) {
    const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
    const offsets = []
    let i = buf.indexOf(MAGIC, 0)
    while (i !== -1) { offsets.push(i); i = buf.indexOf(MAGIC, i + 1) }
    const chunks = []
    for (let k = 0; k < offsets.length; k++) {
      const start = offsets[k]
      const end = k + 1 < offsets.length ? offsets[k + 1] : buf.length
      try { chunks.push(zlib.zstdDecompressSync(buf.subarray(start, end))) } catch {}
    }
    text = Buffer.concat(chunks).toString('utf8')
  } else {
    text = buf.toString('utf8')
  }
  const out = []
  for (const line of text.split('\n')) {
    if (!line) continue
    let e
    try { e = JSON.parse(line) } catch { continue }
    if (e.type !== 'user/message') continue
    const content = e.data?.content ?? e.data?.message?.content
    const joined = Array.isArray(content) ? content.filter((c) => c?.type === 'text').map((c) => c.text).join('\n') : ''
    if (!joined || joined.startsWith('<system-reminder')) continue
    out.push({ turn: e.data?.turn ?? null, text: joined.replace(/\s+/g, ' ').trim() })
  }
  return out
}
const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()

// --- validate ---
if (!fs.existsSync(suiteFile)) {
  console.error(`没有题库：${suiteFile}`)
  console.error('先按 docs/eval-answer-level.md 建一份，再回来校验。')
  process.exit(1)
}
const suite = JSON.parse(fs.readFileSync(suiteFile, 'utf8'))
const questions = Array.isArray(suite.questions) ? suite.questions : []
const errors = []
const warns = []
const ids = new Set()
const workSuite = (() => {
  try {
    const file = path.join(personaDir, 'review', 'work-suite.json')
    return JSON.parse(fs.readFileSync(file, 'utf8')).questions ?? []
  } catch { return [] }
})()

const kinds = { A: 0, B: 0, C: 0, D: 0 }
const sessionCache = new Map()
for (const q of questions) {
  const tag = `${q.id ?? '?'}`
  if (!q.id || ids.has(q.id)) errors.push(`${tag}: id 缺失或重复`)
  else ids.add(q.id)
  if (!['A', 'B', 'C', 'D'].includes(q.kind)) { errors.push(`${tag}: kind 非法`); continue }
  kinds[q.kind] += 1
  if (!norm(q.question)) errors.push(`${tag}: question 为空`)
  const must = Array.isArray(q.must) ? q.must : []
  const mustNot = Array.isArray(q.mustNot) ? q.mustNot : []

  if (q.kind === 'B') {
    if (must.length) errors.push(`${tag}: B 类不应有 must（它在测"记忆缺失"）`)
  } else {
    if (!must.length) errors.push(`${tag}: ${q.kind} 类至少 1 条 must`)
    for (const kw of must) {
      if (!has(kw)) errors.push(`${tag}: must 关键词不在可见记忆里：${kw}`)
    }
    if (q.kind === 'D') {
      const src = new Set(must.flatMap((kw) => sourcesOf(kw)))
      // 常驻条目算一个来源；要求主题/条目合计 ≥2 个不同文档
      if (src.size < 2) errors.push(`${tag}: D 类 must 关键词只落在 ${src.size} 个来源（需 ≥2）：${must.join(' / ')}`)
    }
    if (q.kind === 'C' && !mustNot.length) errors.push(`${tag}: C 类要给 mustNot（旧口径）`)
  }

  // source 可核实
  const src = q.source ?? {}
  if (src.type === 'work-suite') {
    const hit = workSuite.find((w) => w.id === src.ref)
    if (!hit) errors.push(`${tag}: work-suite 里找不到 ${src.ref}`)
    else if (norm(hit.question) !== norm(q.question)) errors.push(`${tag}: 与 work-suite ${src.ref} 的提问原文不一致`)
  } else if (src.type === 'session') {
    if (!sessionCache.has(src.session)) sessionCache.set(src.session, sessionUserMessages(src.session))
    const msgs = sessionCache.get(src.session)
    if (!msgs) errors.push(`${tag}: 找不到会话日志 ${src.session}`)
    else if (!msgs.some((m) => norm(m.text).includes(norm(q.question)))) errors.push(`${tag}: 会话 ${src.session} 里没有这句用户原话`)
  } else if (src.type === 'correction') {
    if (!sessionCache.has(src.session)) sessionCache.set(src.session, sessionUserMessages(src.session))
    const msgs = sessionCache.get(src.session)
    if (!msgs) errors.push(`${tag}: 找不到会话日志 ${src.session}`)
    else if (!msgs.some((m) => norm(m.text).includes(norm(src.quote)))) errors.push(`${tag}: 会话 ${src.session} 里没有这句纠错原话`)
  } else {
    errors.push(`${tag}: source 缺失或 type 不支持`)
  }

  const mark = q.kind === 'B' ? (must.length ? 'FAIL' : 'ok') : (must.every((kw) => has(kw)) ? 'ok' : 'missing')
  console.log(`${mark.padEnd(7)} ${tag} [${q.kind}] ${norm(q.question).slice(0, 46)}${must.length ? `  | must=${must.join('+')}` : ''}`)
}

if (questions.length < 12 || questions.length > 16) errors.push(`总题数 ${questions.length} 不在 12–16 之间`)
const min = { A: 3, B: 2, C: 3, D: 3 }
for (const kind of ['A', 'B', 'C', 'D']) {
  if (kinds[kind] < min[kind]) errors.push(`${kind} 类只有 ${kinds[kind]} 条（需 ≥${min[kind]}）`)
}

console.log(`\n可见记忆：主题 ${topics.length} 篇 + 常驻 ${entries.length} 条`)
console.log(`题数：${questions.length}（A=${kinds.A} B=${kinds.B} C=${kinds.C} D=${kinds.D}）`)
for (const warning of warns) console.log('warn:', warning)
if (errors.length) {
  console.error(`\n✗ 校验未通过（${errors.length} 条）：`)
  for (const err of errors) console.error(' - ' + err)
  process.exit(1)
}
console.log('\n✓ 题库校验通过')
