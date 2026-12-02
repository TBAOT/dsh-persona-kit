/**
 * 实体索引（通用原语）：把"人/项目/文件"这类**命名事物**作为连接点，让记忆之间能一跳互通。
 *
 * 插件不认识"家长"或"学员"——它只认注册表里列出的名字与别名。
 *
 * 数据来源（角色自己的）：
 *   memory/entities.json → { "version": 1, "entities": [ { "name": "家长-李妈妈", "aliases": ["李妈妈"], "kind": "person" } ] }
 *
 * 反查索引在**内存里现算**（不落盘）：条目与主题的正文都扫一遍，把"哪些记忆提到它"建起来。
 * 这样永远不会和真实文件脱节，也不需要维护第二个真源。
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { personaDir, readEntriesSync } from './store.js'
import { listTopicsSync } from './topics.js'

export const ENTITIES_VERSION = 1
const MAX_ENTITIES = 300
const MIN_NAME_CHARS = 2

/** 读角色的实体注册表；文件坏了就当没有（宁可少一条关系，也不能拖垮召回）。 */
export function readEntities(persona, env = process.env) {
  const file = path.join(personaDir(persona, env), 'memory', 'entities.json')
  if (!existsSync(file)) return { entities: [], file, present: false }
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    const list = Array.isArray(parsed?.entities) ? parsed.entities : []
    const entities = []
    for (const item of list) {
      if (!item || typeof item !== 'object') continue
      const name = String(item.name ?? '').trim()
      if (name.length < MIN_NAME_CHARS) continue
      const aliases = (Array.isArray(item.aliases) ? item.aliases : [])
        .map((alias) => String(alias ?? '').trim())
        .filter((alias) => alias.length >= MIN_NAME_CHARS && alias !== name)
      // `家长-李妈妈` 这种带前缀的写法，自然语言里通常只说后半截：
      // 自动把最后一段当作隐式别名，省掉每个人都要手写一遍 alias。
      const tail = name.split(/[-·_]/).pop()?.trim()
      if (tail && tail.length >= MIN_NAME_CHARS && tail !== name) aliases.push(tail)
      entities.push({
        name,
        aliases: [...new Set(aliases)].slice(0, 8),
        kind: String(item.kind ?? '').trim() || 'thing',
      })
      if (entities.length >= MAX_ENTITIES) break
    }
    return { entities, file, present: true }
  } catch {
    return { entities: [], file, present: true, broken: true }
  }
}

/** 一段文本里出现了哪些实体（名字或别名命中即算）。 */
export function matchEntities(text, entities) {
  const haystack = String(text ?? '')
  if (!haystack) return []
  const hits = []
  for (const entity of entities) {
    const needles = [entity.name, ...entity.aliases]
    if (needles.some((needle) => haystack.includes(needle))) hits.push(entity)
  }
  return hits
}

/** 目录签名：实体文件与记忆文件变了就重建索引。 */
function signatureOf(persona, env, topics) {
  const dir = personaDir(persona, env)
  const files = ['memory/entities.json', 'memory/user.md', 'memory/memory.md']
  const parts = files.map((rel) => {
    try {
      const stat = statSync(path.join(dir, rel))
      return `${rel}:${stat.mtimeMs}:${stat.size}`
    } catch {
      return `${rel}:-`
    }
  })
  parts.push(`topics:${topics.length}:${topics.reduce((sum, topic) => sum + topic.chars, 0)}`)
  return parts.join('|')
}

const cache = new Map()

/**
 * 建反查索引：{ 实体名 → [{kind:'entry'|'topic', ref, text}] }。
 * 结果按目录签名缓存，文件变了自动失效。
 */
export function buildEntityIndex(persona, { env = process.env, entities, entries, topics } = {}) {
  const registry = entities ?? readEntities(persona, env).entities
  if (!registry.length) return { byEntity: new Map(), entities: [] }
  const topicList = topics ?? listTopicsSync(persona, env)
  const entryList = entries ?? [
    ...readEntriesSync(persona, 'user', env).map((text) => ({ target: 'user', text })),
    ...readEntriesSync(persona, 'memory', env).map((text) => ({ target: 'memory', text })),
  ]
  const signature = `${persona}::${signatureOf(persona, env, topicList)}`
  const cached = cache.get(persona)
  if (cached && cached.signature === signature) return cached.index

  const byEntity = new Map()
  const push = (name, item) => {
    const list = byEntity.get(name) ?? []
    list.push(item)
    byEntity.set(name, list)
  }
  for (const entry of entryList) {
    for (const entity of matchEntities(entry.text, registry)) {
      push(entity.name, { kind: 'entry', ref: entry.text, text: entry.text })
    }
  }
  for (const topic of topicList) {
    const text = `${topic.summary}\n${topic.body}`
    for (const entity of matchEntities(text, registry)) {
      push(entity.name, { kind: 'topic', ref: topic.slug, text: topic.summary || topic.slug })
    }
  }
  const index = { byEntity, entities: registry }
  cache.set(persona, { signature, index })
  return index
}

/** 测试与手动重建用：丢掉内存缓存。 */
export function resetEntityCache() {
  cache.clear()
}

/**
 * 为一次召回找"关联指针"：先看命中主题里提到哪些实体，再看这些实体还连到谁。
 * 只扩一跳、只给指针（≤limit 条），绝不注入正文。
 */
export function relatedPointers(persona, { query, hitSlugs, limit = 3, env = process.env } = {}) {
  const { byEntity, entities } = buildEntityIndex(persona, { env })
  if (!entities.length || !byEntity.size) return []
  const topics = listTopicsSync(persona, env)
  const hitSet = new Set(hitSlugs ?? [])
  const seeds = new Map()
  // ① 查询里直接提到的实体；② 命中主题正文里提到的实体。查询优先。
  for (const entity of matchEntities(query, entities)) seeds.set(entity.name, 100)
  for (const slug of hitSet) {
    const topic = topics.find((item) => item.slug === slug)
    if (!topic) continue
    for (const entity of matchEntities(`${topic.summary}\n${topic.body}`, entities)) {
      if (!seeds.has(entity.name)) seeds.set(entity.name, 10)
    }
  }
  if (!seeds.size) return []
  const seen = new Set(hitSlugs ?? [])
  const out = []
  for (const [name, weight] of [...seeds.entries()].sort((left, right) => right[1] - left[1])) {
    for (const item of byEntity.get(name) ?? []) {
      if (item.kind === 'topic' && seen.has(item.ref)) continue
      if (item.kind === 'entry' && seen.has(item.ref)) continue
      seen.add(item.ref)
      out.push({ entity: name, kind: item.kind, ref: item.ref, text: String(item.text ?? '').slice(0, 60) })
      if (out.length >= limit) return out
    }
  }
  return out
}
