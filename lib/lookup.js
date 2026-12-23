/**
 * 按需深挖：给定关键词（可带时间区间），在主题库与常驻条目里找原文片段。
 *
 * 与每轮自动召回**共用同一个检索器**（`rankTopics`），否则会出现"自动没找到、手动找到"
 * 的两套答案。区别只在输出：召回给的是标题，这里给的是正文片段。
 */
import { isArchiveTopic, isTopicExpired, listTopicsCached } from './topics.js'
import { rankTopics } from './recall.js'
import { bodySections, inRange, parseTimeRange } from './timequery.js'
import { readEntriesSync, readMetaSync, visibleEntries } from './store.js'

const clip = (text, limit) => {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim()
  return flat.length > limit ? `${flat.slice(0, limit)}…` : flat
}

/**
 * @returns {{ text: string, hits: Array<{slug:string,date:string|null,chars:number}> }}
 */
export function buildLookup(id, query, options = {}) {
  const env = options.env ?? process.env
  const text = String(query ?? '').trim()
  if (!text) return { text: '', hits: [] }
  const limit = Math.max(1, Math.min(10, Number(options.limit ?? 5)))
  const budget = Math.max(200, Number(options.chars ?? 1200))
  const snippetChars = Math.max(60, Number(options.snippetChars ?? 200))
  const ttlDays = Number(options.ttlDays ?? 90)

  const since = String(options.since ?? '').trim()
  const until = String(options.until ?? '').trim()
  const range =
    since || until
      ? { since: since || '0000-01-01', until: until || '9999-12-31', label: '' }
      : parseTimeRange(text)

  const topics = listTopicsCached(id, env).filter((topic) => !isTopicExpired(topic, ttlDays) && !isArchiveTopic(topic))
  const ranked = rankTopics(text, topics, limit, { range })

  const blocks = []
  const hits = []
  let used = 0
  for (const item of ranked) {
    const topic = item.topic
    const sections = bodySections(topic.body)
    const picked = range ? sections.filter((section) => inRange(section.date, range)) : []
    // 有区间就用区间内的段落；没有就取开头那段
    const chosen = (picked.length ? picked : sections).filter((section) => section.text)
    for (const section of chosen.slice(0, 2)) {
      const line = `- ${topic.slug}${section.date ? `（${section.date}）` : ''}：${clip(section.text, snippetChars)}`
      if (used + line.length + 1 > budget) break
      blocks.push(line)
      used += line.length + 1
      hits.push({ slug: topic.slug, date: section.date ?? null, chars: line.length })
    }
    if (used >= budget) break
  }

  // 常驻：子串直配（常驻是短句，用户多半记得原话里的词）；与自动注入同一套可见性
  // （过期 / 已删除 / 已推翻 的条目都不算——它们已经不在文件里或不再注入）。
  const needle = text.toLowerCase()
  const meta = readMetaSync(id, env)
  const resident = []
  for (const target of ['user', 'memory']) {
    for (const entry of visibleEntries(readEntriesSync(id, target, env), meta)) {
      if (!entry.toLowerCase().includes(needle)) continue
      const line = `- ${target === 'user' ? '用户画像' : '角色笔记'}：${clip(entry, snippetChars)}`
      if (used + line.length + 1 > budget) break
      resident.push(line)
      used += line.length + 1
    }
  }

  const parts = []
  if (range) parts.push(`时间范围：${range.since} … ${range.until}${range.label ? `（${range.label}）` : ''}`)
  if (blocks.length) parts.push(`## 主题命中（${blocks.length} 段）`, ...blocks)
  if (resident.length) parts.push('', `## 常驻命中（${resident.length} 条）`, ...resident)
  if (!blocks.length && !resident.length) parts.push('没有命中：换个说法，或去掉时间限制再试。')
  return { text: parts.join('\n'), hits }
}
