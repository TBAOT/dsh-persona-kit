/**
 * 从 Hermes 的真实工作对话里**抽题**（不编题），生成实践场景验收题库。
 *
 *   node scripts/build-work-suite.mjs --profile=sales --persona=思博机器人 [--limit=20]
 *
 * 题库落在角色自己的 review 目录（`~/.dsh/personas/<角色>/review/work-suite.json`），
 * **不进公开仓库**：里面是真实工作内容。
 *
 * 每题结构：{ id, question, must: [关键片段], source: { session, turn } }
 *   - question 是用户原话（截断到 120 字）；
 *   - must 取自该角色记忆库（主题正文/常驻条目）里**确实存在**的事实片段，
 *     所以它测的是"分层之后还取不取得到"，而不是"当初有没有记"。
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { entryHash, readEntriesSync } from '../lib/store.js'
import { listTopicsSync } from '../lib/topics.js'
import { tokens } from '../lib/recall.js'

const arg = (name) => process.argv.find((item) => item.startsWith(`--${name}=`))?.split('=')[1]
const profile = arg('profile') ?? 'sales'
const persona = arg('persona') ?? '思博机器人'
const limit = Number(arg('limit') ?? 20)

/** 从 MEMORY.md 迁来的主题里找能与问题对上的片段，作为 must。 */
export function deriveMust(question, topics, entries, { max = 3 } = {}) {
  const bag = tokens(question)
  if (!bag.size) return []
  const candidates = []
  for (const topic of topics) {
    for (const sentence of String(topic.body ?? '')
      .split(/[。；\n]/)
      .map((item) => item.trim())
      .filter((item) => item.length >= 8 && item.length <= 60)) {
      const tokensOfSentence = tokens(sentence)
      let shared = 0
      for (const token of bag) if (tokensOfSentence.has(token)) shared += 1
      if (shared >= 2) candidates.push({ sentence, score: shared })
    }
  }
  for (const entry of entries) {
    const tokensOfEntry = tokens(entry)
    let shared = 0
    for (const token of bag) if (tokensOfEntry.has(token)) shared += 1
    if (shared >= 2) candidates.push({ sentence: entry, score: shared })
  }
  candidates.sort((left, right) => right.score - left.score)
  const picked = []
  for (const item of candidates) {
    if (picked.some((other) => other.includes(item.sentence) || item.sentence.includes(other))) continue
    picked.push(item.sentence)
    if (picked.length >= max) break
  }
  return picked
}

function main() {
  const profileDir = path.join(process.env.LOCALAPPDATA ?? '', 'Hermes', 'profiles', profile)
  const db = path.join(profileDir, 'state.db')
  if (!existsSync(db)) {
    console.error(`找不到 Hermes 数据库：${db}`)
    process.exit(1)
  }

  // 只读副本：不碰正在使用的库（WAL 模式下直接开会锁）。
  const tmp = path.join(os.tmpdir(), `hermes-${profile}-ro-${Date.now()}.db`)
  copyFileSync(db, tmp)
  for (const suffix of ['-wal', '-shm']) {
    const extra = `${db}${suffix}`
    if (existsSync(extra)) copyFileSync(extra, `${tmp}${suffix}`)
  }

  // 用 node:sqlite（Node 22+ 内置）读消息表。
  const conn = new DatabaseSync(tmp, { readOnly: true })
  const rows = conn
    .prepare(
      `select session_id, id, content, timestamp
         from messages
        where role = 'user' and length(content) between 12 and 160
        order by id desc
        limit 400`,
    )
    .all()
  conn.close()

  const topics = listTopicsSync(persona)
  const entries = [...readEntriesSync(persona, 'user'), ...readEntriesSync(persona, 'memory')]

  const picked = []
  const seen = new Set()
  for (const row of rows) {
    const question = String(row.content ?? '').replace(/\s+/g, ' ').trim()
    if (!question || !/[?？]|吗|怎么|多少|哪/.test(question)) continue
    const must = deriveMust(question, topics, entries)
    if (!must.length) continue
    const key = must.join('|')
    if (seen.has(key)) continue
    seen.add(key)
    picked.push({
      id: `work-${picked.length + 1}`,
      question: question.slice(0, 120),
      must,
      source: { session: String(row.session_id ?? ''), turn: Number(row.id ?? 0), at: Number(row.timestamp ?? 0) },
    })
    if (picked.length >= limit) break
  }

  const outDir = path.join(os.homedir(), '.dsh', 'personas', persona, 'review')
  mkdirSync(outDir, { recursive: true })
  const outFile = path.join(outDir, 'work-suite.json')
  writeFileSync(outFile, `${JSON.stringify({ persona, profile, builtAt: new Date().toISOString(), questions: picked }, null, 2)}\n`, 'utf8')
  console.log(`从 ${rows.length} 条真人提问里挑出 ${picked.length} 道（每题带 2–3 个必须命中的片段）`)
  console.log(`写入 ${outFile}`)
  for (const item of picked.slice(0, 5)) console.log(`  · ${item.question.slice(0, 40)}｜must: ${item.must[0].slice(0, 24)}…`)
}

main()
