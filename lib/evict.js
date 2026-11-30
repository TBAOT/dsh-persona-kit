/**
 * 常驻与主题之间的显式搬移。
 *
 * 满了的时候我们**不再自动**把新事实送去主题（0.34 起默认拒绝），但人也需要一个
 * 干脆的办法把某条长期不用的条目挪走、以及反悔时挪回来。两个方向都只由人/模型
 * 明确点名触发，绝不隐式发生。
 *
 * 搬走的条目原文逐字写进主题（不摘要、不改写），头两行记着它的来处，所以能搬回来。
 */
import { appendFileSync, readdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { entryHash, personaDir, readEntries, refreshMeta, writeEntries } from './store.js'
import { readTopic, topicsDir, writeTopic, writeTopicManifest } from './topics.js'

const stamp = (now = new Date()) => now.toISOString().slice(0, 10)
const ISO = (now = new Date()) => now.toISOString()

function logLine(id, line, env) {
  try {
    appendFileSync(path.join(personaDir(id, env), 'review', 'log.jsonl'), `${JSON.stringify(line)}\n`, 'utf8')
  } catch {
    /* 日志失败不影响搬移本身 */
  }
}

/**
 * 把常驻里的某一条搬进主题库。
 * `which` 可以是下标（从 1 开始的序号也认）或条目 hash 的前缀。
 */
export async function evictEntry(id, target, which, { env = process.env, now = new Date() } = {}) {
  const entries = await readEntries(id, target, env)
  if (!entries.length) return { ok: false, error: '这一档是空的' }
  const wanted = String(which ?? '').trim()
  let index = -1
  if (/^\d+$/.test(wanted)) {
    const n = Number(wanted)
    index = entries[n - 1] === undefined ? n : n - 1
  } else if (wanted) {
    index = entries.findIndex((text) => entryHash(text).startsWith(wanted))
    // 也认「正文前缀」：面板只知道文本，不知道 hash。
    if (index < 0) index = entries.findIndex((text) => text.startsWith(wanted))
  }
  if (index < 0 || index >= entries.length) return { ok: false, error: `没找到这一条：${wanted || '(空)'}` }

  const text = entries[index]
  const hash = entryHash(text)
  const slug = `移出-${stamp(now)}-${hash.slice(0, 6)}`
  const written = await writeTopic(
    id,
    {
      slug,
      summary: text.replace(/\s+/g, ' ').slice(0, 40),
      keywords: `移出,${target},${hash.slice(0, 6)}`,
      content: [`> 原档：${target}`, `> 移出：${ISO(now)}`, '', text].join('\n'),
    },
    env,
  )
  if (!written.ok) return { ok: false, error: written.error }

  const kept = entries.filter((_, i) => i !== index)
  await writeEntries(id, target, kept, env)
  await refreshMeta(id, { at: now.toISOString(), touched: new Set(kept.map((entry) => entryHash(entry))) }).catch(() => {})
  await writeTopicManifest(id, env).catch(() => {})
  logLine(id, { at: ISO(now), kind: 'evict', target, slug, hash, chars: text.length }, env)
  return { ok: true, slug, text, hash, remaining: kept.length }
}

/**
 * 把"因容量被移出"的旧条目原文写成主题（供 store 的 evict 分支调用）。
 * 与 evictEntry 的区别：文本已经在内存里，不再回头读文件。
 */
export async function storeEvictedTexts(id, target, texts, { env = process.env, now = new Date() } = {}) {
  const slugs = []
  for (const raw of Array.isArray(texts) ? texts : []) {
    const text = String(raw ?? '').trim()
    if (!text) continue
    const hash = entryHash(text)
    const slug = `移出-${stamp(now)}-${hash.slice(0, 6)}`
    const written = await writeTopic(
      id,
      {
        slug,
        summary: text.replace(/\s+/g, ' ').slice(0, 40),
        keywords: `移出,${target},${hash.slice(0, 6)}`,
        content: [`> 原档：${target}`, `> 移出：${ISO(now)}（容量满了，自动移出）`, '', text].join('\n'),
      },
      env,
    )
    if (written.ok) {
      slugs.push(written.slug)
      logLine(id, { at: ISO(now), kind: 'evict-auto', target, slug: written.slug, hash, chars: text.length }, env)
    }
  }
  if (slugs.length) await writeTopicManifest(id, env).catch(() => {})
  return slugs
}

/** 把搬出去的条目原样搬回常驻（主题随之归档删除）。 */
export async function restoreEntry(id, slug, { env = process.env, now = new Date() } = {}) {
  const file = path.join(topicsDir(id, env), `${slug}.md`)
  let topic = null
  try {
    topic = readTopic(file)
  } catch {
    return { ok: false, error: `找不到这篇主题：${slug}` }
  }
  const body = String(topic.body ?? '')
  const target = /^>\s*原档：(\S+)/m.exec(body)?.[1] ?? 'memory'
  if (!['user', 'memory'].includes(target)) return { ok: false, error: `主题里的原档不合法：${target}` }

  // 正文 = 「> 原档」那行之后的所有内容（去掉两端的空行），逐字搬回
  const afterMarker = body.split(/^>\s*原档：[^\n]*\n/m)[1] ?? ''
  const text = afterMarker
    .split('\n')
    .filter((line) => !/^>/.test(line.trim()) && !/^##\s/.test(line.trim()))
    .join('\n')
    .trim()
  if (!text) return { ok: false, error: '这篇主题里没有可搬回的正文' }

  const entries = await readEntries(id, target, env)
  if (entries.includes(text)) {
    rmSync(file, { force: true })
    return { ok: true, target, text, deduped: true }
  }
  await writeEntries(id, target, [...entries, text], env)
  await refreshMeta(id, { at: now.toISOString(), touched: new Set([entryHash(text)]), origin: { kind: 'restore' } }).catch(() => {})
  rmSync(file, { force: true })
  await writeTopicManifest(id, env).catch(() => {})
  logLine(id, { at: ISO(now), kind: 'restore', target, slug, chars: text.length }, env)
  return { ok: true, target, text }
}

/** 回收站式列出「移出-*」主题，供面板显示"可以搬回来"。 */
export function listEvicted(id, env = process.env) {
  try {
    return readdirSync(topicsDir(id, env))
      .filter((name) => name.startsWith('移出-') && name.endsWith('.md'))
      .map((name) => name.replace(/\.md$/, ''))
  } catch {
    return []
  }
}
