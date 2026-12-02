/**
 * dsh-persona-kit — topic library (Host half).
 *
 * The two resident files keep what is always worth reading: who the user is,
 * and the rules this persona works by. Everything else — how a queue was
 * rebuilt, where a document lives, what a migration script does — is detail.
 * Detail goes here, one Markdown file per subject, and the prompt only carries
 * an index line per subject (slug + summary + path). The model opens the file
 * when it actually needs it, the same way private skills work.
 *
 * Markdown stays the source of truth: readable, diffable, hand-editable. Any
 * index built on top of it is disposable.
 */
import { promises as fs } from 'node:fs'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { deriveKeywords } from './aliases.js'
import { inspectContent, personaDir } from './store.js'
import { isReadOnly, readPolicySync } from './policy.js'

/** One topic file is detail, not a dump: past this it should split. */
export const TOPIC_MAX_CHARS = 4000
/** The prompt index shows one line per topic; keep it one line. */
export const TOPIC_SUMMARY_MAX = 60

const ASCII_SLUG = /^[a-z0-9][a-z0-9-]{1,40}$/
const CJK_SLUG = /^[\u4e00-\u9fa5]{2,12}$/

export function topicsDir(id, env = process.env) {
  return path.join(personaDir(id, env), 'topics')
}

/** A slug is either ascii-kebab or 2–12 Chinese characters; anything else is derived. */
export function slugify(input) {
  const raw = String(input ?? '').trim()
  if (ASCII_SLUG.test(raw) || CJK_SLUG.test(raw)) return raw
  const ascii = raw
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '')
  if (ASCII_SLUG.test(ascii)) return ascii
  if (CJK_SLUG.test(ascii)) return ascii
  return ascii ? ascii.slice(0, 40) : 'untitled'
}

function parseFrontMatter(text) {
  const match = String(text).match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/)
  if (!match) return { meta: {}, body: String(text) }
  const meta = {}
  for (const line of match[1].split(/\r?\n/)) {
    const hit = line.match(/^([a-zA-Z_][\w-]*):\s*(.*)$/)
    if (hit) meta[hit[1]] = hit[2].trim().replace(/^["']|["']$/g, '')
  }
  return { meta, body: String(text).slice(match[0].length) }
}

/** Slug for an entry that overflowed the resident tier: no model hint, so derive one. */
export function autoSlug(content) {
  const text = String(content ?? '').replace(/[`~!@#$%^&*()+=\[\]{};:'",.<>/?\\|，。、；：？！…—－「」『』（）【】《》]/g, ' ')
  const compact = text.replace(/\s+/g, '').slice(0, 12)
  return slugify(compact || 'overflow')
}
/**
 * Retrieval aliases: the words a person actually types, kept out of the index
 * line but scored as part of the head.
 *
 * Paraphrase is where the plain summary loses — "那个权限备份的文件夹能删吗"
 * never says "ACL 回滚留档". One line of aliases buys that recall without
 * spending prompt characters.
 */
export function parseKeywords(value) {
  return String(value ?? '')
    .split(/[,，、;；\s]+/)
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 12)
}

export function readTopic(file) {
  const text = readFileSync(file, 'utf8')
  const { meta, body } = parseFrontMatter(text)
  return {
    slug: meta.slug || path.basename(file, '.md'),
    summary: meta.summary || '',
    keywords: parseKeywords(meta.keywords),
    updated: meta.updated || '',
    // `status: archived` = 历史留档：面板里仍然看得到，但不进提示词索引（省预算）。
    status: meta.status || '',
    // `generated: true` = 由脚本生成（资源索引等）：不参与近似重复检查，可被覆盖重建。
    generated: meta.generated === 'true' || meta.generated === '1',
    // 到期项：`due` 是明确日期；`cadence` 是按最近一次接触推算的周期。
    due: meta.due || '',
    cadence: meta.cadence || '',
    body,
    chars: text.length,
    path: file,
  }
}

/** Every topic of one persona, newest first. Missing directory is not an error. */
export function listTopicsSync(id, env = process.env) {
  const dir = topicsDir(id, env)
  let entries = []
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
  const out = []
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) continue
    try {
      out.push(readTopic(path.join(dir, entry.name)))
    } catch {
      /* a broken file must not take the whole index down */
    }
  }
  return out.sort((left, right) => String(right.updated).localeCompare(String(left.updated)))
}

/** 文件级缓存：路径 → { mtimeMs, size, topic }。只在文件真的变了时重解析。 */
const topicCache = new Map()

/**
 * 与 listTopicsSync 同结果，但按文件 mtime/size 复用解析结果。
 *
 * 每轮 pre-step 都要读全部主题：67 篇正文约 16.6ms，200 篇时会成为热点。
 * stat 一遍只要 1–2ms，且只有改动过的文件才重新 read+parse。
 */
export function listTopicsCached(id, env = process.env) {
  const dir = topicsDir(id, env)
  let entries = []
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
  const out = []
  const seen = new Set()
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) continue
    const file = path.join(dir, entry.name)
    seen.add(file)
    let stat = null
    try {
      stat = statSync(file)
    } catch {
      continue
    }
    const cached = topicCache.get(file)
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      out.push(cached.topic)
      continue
    }
    try {
      const topic = readTopic(file)
      topicCache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, topic })
      out.push(topic)
    } catch {
      /* a broken file must not take the whole index down */
    }
  }
  for (const key of [...topicCache.keys()]) if (!seen.has(key)) topicCache.delete(key)
  return out.sort((left, right) => String(right.updated).localeCompare(String(left.updated)))
}

/** 测试用：清空缓存（生产不需要）。 */
export function clearTopicCache() {
  topicCache.clear()
}

/**
 * 把 `from` 并进 `into`：正文追加（带"合并自"小标题）、别名取并集、`from` 归档。
 *
 * 合并是破坏性的，所以顺序是：先写 `into`（原子替换）→ 再归档 `from`；任何一步失败都
 * 不会留下"两边都在、且内容重复"的中间态。
 */
export async function mergeTopics(id, input, env = process.env) {
  const from = String(input?.from ?? '').trim()
  const into = String(input?.into ?? '').trim()
  if (!from || !into) return { ok: false, error: '需要 from 与 into 两个 slug' }
  if (from === into) return { ok: false, error: '不能把一篇主题并进它自己' }

  const dir = topicsDir(id, env)
  const fromFile = path.join(dir, `${from}.md`)
  const intoFile = path.join(dir, `${into}.md`)
  if (!existsSync(fromFile)) return { ok: false, error: `没有这个主题：${from}` }
  if (!existsSync(intoFile)) return { ok: false, error: `没有这个主题：${into}` }

  const source = readTopic(fromFile)
  const target = readTopic(intoFile)
  const stamp = new Date().toISOString().slice(0, 10)
  const body = [
    String(target.body ?? '').trim(),
    '',
    `## 合并自 ${from}（${stamp}）`,
    '',
    String(source.body ?? '').trim(),
  ].join('\n')
  const keywords = [...new Set([...(target.keywords ?? []), ...(source.keywords ?? [])])].slice(0, 12)

  const written = await replaceTopic(
    id,
    {
      slug: into,
      body,
      summary: input?.summary ?? target.summary,
      keywords,
      byHuman: input?.byHuman === true,
      maxChars: input?.maxChars,
    },
    env,
  )
  if (!written.ok) return written

  const archived = await archiveTopic(id, from, env)
  if (!archived.ok) return { ok: false, error: `并进成功，但归档失败：${archived.error}`, partway: true, slug: into }

  try {
    const log = path.join(personaDir(id, env), 'review', 'log.jsonl')
    await fs.mkdir(path.dirname(log), { recursive: true })
    await fs.appendFile(
      log,
      `${JSON.stringify({ at: new Date().toISOString(), kind: 'topic-merge', from, into, chars: written.chars })}\n`,
      'utf8',
    )
  } catch {
    /* 日志失败不影响合并本身 */
  }
  await writeTopicManifest(id, env).catch(() => {})
  return { ok: true, slug: into, archived: archived.archived, chars: written.chars }
}

/** 与 `slug` 最像的几篇（供面板"合并到…"推荐候选）。 */
export function similarTopics(topics, slug, limit = 5) {
  const target = (topics ?? []).find((topic) => topic.slug === slug)
  if (!target) return []
  return (topics ?? [])
    .filter((topic) => topic.slug !== slug)
    // 脚本生成的主题（资源地图等）本来就会和别的主题有词面重叠，不算"重复主题"。
    .filter((topic) => !topic.generated)
    .map((topic) => ({
      slug: topic.slug,
      summary: topic.summary,
      score: overlap(`${target.summary} ${target.body}`, `${topic.summary} ${topic.body}`),
    }))
    .sort((left, right) => right.score - left.score)
    .slice(0, limit)
}

/** Token overlap used to decide "this is the same subject". */
export function overlap(left, right) {
  const tokenize = (text) =>
    new Set(
      String(text ?? '')
        .toLowerCase()
        .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, ' ')
        .split(/\s+/)
        .filter(Boolean)
        .flatMap((word) => (word.length <= 2 ? [word] : Array.from({ length: word.length - 1 }, (_, index) => word.slice(index, index + 2)))),
    )
  const a = tokenize(left)
  const b = tokenize(right)
  if (!a.size || !b.size) return 0
  let shared = 0
  for (const token of a) if (b.has(token)) shared += 1
  return shared / Math.min(a.size, b.size)
}

/**
 * Write one topic. Existing subjects are appended to (never overwritten), and
 * an identical paragraph is skipped instead of duplicated.
 */
/** A topic whose file has not changed for `ttlDays` stops being injected (mem0's filter, not a delete). */
export function isTopicExpired(topic, ttlDays, today = new Date().toISOString().slice(0, 10)) {
  const days = Number(ttlDays ?? 0)
  if (!days) return false
  const updated = String(topic?.updated ?? '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(updated)) return false
  const deadline = new Date(Date.parse(updated) + days * 86400000).toISOString().slice(0, 10)
  return deadline < today
}

/** Retire a topic without destroying it: the file moves into topics/archive/. */
export async function archiveTopic(id, slug, env = process.env) {
  const safe = slugify(slug)
  if (!safe) return { ok: false, error: '缺少 slug' }
  const from = path.join(topicsDir(id, env), `${safe}.md`)
  if (!existsSync(from)) return { ok: false, error: `没有这个主题：${safe}` }
  const dir = path.join(topicsDir(id, env), 'archive')
  await fs.mkdir(dir, { recursive: true })
  const to = path.join(dir, `${safe}-${new Date().toISOString().slice(0, 10)}.md`)
  await fs.rename(from, to)
  await writeTopicManifest(id, env).catch(() => {})
  return { ok: true, slug: safe, archived: to }
}
/**
 * A one-line summary lifted from the body.
 *
 * The index line is all the model sees before deciding to open a file, and the
 * head carries 70% of the recall score — an empty summary leaves a topic that
 * can essentially never be recalled. Deriving one beats storing none.
 */
export function deriveSummary(content, limit = 30) {
  const text = String(content ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s*#{1,6}\s*/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!text) return ''
  const sentence = text.split(/[。！？!?\n]/)[0]?.trim() || text
  return (sentence.length > limit ? sentence.slice(0, limit) : sentence).trim()
}

/**
 * The closest existing topic to a piece of content.
 *
 * Used when the caller supplied no slug: redirecting an overflowing entry should
 * extend the subject that already exists, not mint a new topic per turn. Without
 * this, one full resident tier produced three near-duplicate topics in a single
 * write, each with an auto-slug nobody would search for.
 */
export function findSimilarTopic(id, text, options = {}) {
  const threshold = Number(options.threshold ?? 0.6)
  let best = null
  for (const topic of listTopicsSync(id, options.env ?? process.env)) {
    const score = overlap(`${topic.slug} ${topic.summary} ${topic.body}`, text)
    if (!best || score > best.score) best = { slug: topic.slug, score }
  }
  return best && best.score >= threshold ? best : null
}

export async function writeTopic(id, input, env = process.env) {
  const content = String(input?.content ?? '').trim()
  if (!content) return { ok: false, error: '内容为空' }
  // The policy file is the human's contract: the agent may not write a library that
  // was closed to it. `byHuman` is set only by the panel's own write path.
  const { policy } = readPolicySync(id, env)
  if (isReadOnly(policy, 'topic') && input?.byHuman !== true) {
    return { ok: false, error: '主题库已设为只读：只有人能在面板解锁后修改（policy.json 的 readOnly）' }
  }
  const cap = Number(input?.maxChars ?? policy.topicMaxChars ?? TOPIC_MAX_CHARS)
  const check = inspectContent(content)
  if (!check.ok) return { ok: false, error: check.error }
  // slugify() answers `untitled` for an empty hint, which would defeat the reuse
  // path below, so the hint has to be tested before it is normalised.
  const hint = String(input?.slug ?? '').trim()
  const slug = (hint ? slugify(hint) : '') || findSimilarTopic(id, content, { env })?.slug || autoSlug(content)
  const dir = topicsDir(id, env)
  const file = path.join(dir, `${slug}.md`)
  const exists = existsSync(file)
  const previous = exists ? readTopic(file) : { body: '', summary: '', updated: '' }
  if (previous.body.includes(content)) {
    return { ok: true, path: file, slug, chars: previous.chars, skipped: true }
  }

  const summary = (
    String(input?.summary ?? '').trim() ||
    previous.summary ||
    deriveSummary(content) ||
    content
  ).slice(0, TOPIC_SUMMARY_MAX)
  const stamp = String(input?.updated ?? new Date().toISOString().slice(0, 10))
  const given = input?.keywords === undefined ? [] : parseKeywords(Array.isArray(input.keywords) ? input.keywords.join(',') : input.keywords)
  let keywords = [...new Set([...(previous.keywords ?? []), ...given])].slice(0, 12)
  // 新主题如果没人给别名，就从 slug + 摘要里推几个：没有别名的主题只能靠摘要原词命中。
  if (!keywords.length) keywords = deriveKeywords({ slug, summary }, 4)
  const keywordLine = keywords.length ? `\nkeywords: ${keywords.join(',')}` : ''
  const heading = `## ${stamp}`
  const body = `${previous.body.trim() ? `${previous.body.trim()}\n\n` : ''}${heading}\n\n${content}\n`
  // 额外 front matter（generated / due / cadence）：新主题也能带。
  const extraLine = Object.entries(input?.extra ?? {})
    .filter(([, value]) => value !== undefined && value !== null && String(value) !== '')
    .map(([key, value]) => `\n${key}: ${value}`)
    .join('')
  const next = `---\nslug: ${slug}\nsummary: ${summary}${keywordLine}\nupdated: ${stamp}${extraLine}\n---\n\n${body}`

  if (next.length > cap) {
    return { ok: false, error: `主题「${slug}」已满：${next.length}/${cap} 字符，请拆分或先精简` }
  }

  await fs.mkdir(dir, { recursive: true })
  const temp = `${file}.tmp`
  await fs.writeFile(temp, next, 'utf8')
  await fs.rename(temp, file)
  return { ok: true, path: file, slug, chars: next.length, created: !exists }
}

/**
 * Replace a topic's body — the panel's edit path.
 *
 * `writeTopic` is an append log: the agent adds a dated section, history stays. A person
 * editing a file expects their text to replace what was there, so this rewrites the body
 * (front matter, keywords and slug are kept) instead of appending under a new heading.
 */
export async function replaceTopic(id, input, env = process.env) {
  const slug = String(input?.slug ?? '').trim()
  if (!slug) return { ok: false, error: '缺少 slug' }
  const file = path.join(topicsDir(id, env), `${slug}.md`)
  if (!existsSync(file)) return { ok: false, error: `没有这个主题：${slug}` }
  const body = String(input?.body ?? '').trim()
  if (!body) return { ok: false, error: '正文不能为空（要删整个主题请用归档）' }

  const { policy } = readPolicySync(id, env)
  if (isReadOnly(policy, 'topic') && input?.byHuman !== true) {
    return { ok: false, error: '主题库已设为只读：只有人能在面板解锁后修改（policy.json 的 readOnly）' }
  }
  const cap = Number(input?.maxChars ?? policy.topicMaxChars ?? TOPIC_MAX_CHARS)

  const previous = readTopic(file)
  const summary = (String(input?.summary ?? '').trim() || previous.summary || deriveSummary(body)).slice(0, TOPIC_SUMMARY_MAX)
  const incoming = Array.isArray(input?.keywords)
    ? input.keywords
    : typeof input?.keywords === 'string'
      ? input.keywords.split(/[,，]/)
      : null
  const keywords = (incoming ? incoming : (previous.keywords ?? []))
    .map((word) => String(word ?? '').trim())
    .filter(Boolean)
    .filter((word, index, list) => list.indexOf(word) === index)
    .slice(0, 12)
  const keywordLine = keywords.length ? `\nkeywords: ${keywords.join(',')}` : ''
  const stamp = String(input?.updated ?? new Date().toISOString().slice(0, 10))
  // 额外 front matter（generated / due / cadence 这类）：显式传入优先，否则沿用原值。
  const extra = { ...(input?.extra ?? {}) }
  for (const key of ['generated', 'due', 'cadence']) {
    if (extra[key] === undefined && previous[key]) extra[key] = previous[key]
  }
  const extraLine = Object.entries(extra)
    .filter(([, value]) => value !== undefined && value !== null && String(value) !== '')
    .map(([key, value]) => `\n${key}: ${value}`)
    .join('')
  const next = `---\nslug: ${previous.slug || slug}\nsummary: ${summary}${keywordLine}\nupdated: ${stamp}${extraLine}\n---\n\n${body}\n`
  if (next.length > cap) {
    return { ok: false, error: `主题「${slug}」超出上限：${next.length}/${cap} 字符，请精简后再存` }
  }

  const temp = `${file}.tmp`
  await fs.writeFile(temp, next, 'utf8')
  await fs.rename(temp, file)
  return { ok: true, slug: previous.slug || slug, chars: next.length, path: file, updated: stamp }
}

/** Rebuild the disposable index manifest from the topic files themselves. */
export async function writeTopicManifest(id, env = process.env) {  const topics = listTopicsSync(id, env)
  const dir = path.join(personaDir(id, env), 'memory', 'index')
  const manifest = {
    version: 1,
    builtAt: new Date().toISOString(),
    count: topics.length,
    chars: topics.reduce((sum, topic) => sum + topic.chars, 0),
    topics: topics.map((topic) => ({
      slug: topic.slug,
      summary: topic.summary,
      updated: topic.updated,
      chars: topic.chars,
      path: topic.path,
    })),
  }
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(path.join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  return { count: manifest.count, chars: manifest.chars }
}

/** Render the prompt index: one line per topic, trimmed to a character budget. */
/**
 * 存档型主题：搬出常驻的正文，以及更早的常驻归档。
 * 它们不进提示词索引、也不参与近似重复检查——内容天然与来源条目重叠。
 */
export function isArchiveTopic(topic) {
  const slug = String(topic?.slug ?? '')
  return (
    slug.startsWith('移出-') ||
    slug.startsWith('截断改道-') ||
    slug === '常驻移出归档' ||
    slug === 'resident-archive' ||
    // 显式标记的历史留档：文件还在、面板可见，只是不占提示词索引。
    String(topic?.status ?? '') === 'archived'
  )
}

export function renderTopicIndex(topics, limit = 350, options = {}) {
  if (!topics.length) return ''
  // 「移出-*」是搬出常驻的正文存档：内容与常驻/归档主题高度重叠，进索引只会
  // 挤掉真正可检索的主题（还让 audit 报近似重复）。它们留在面板「主题」里可查。
  const listed = topics.filter((topic) => !isArchiveTopic(topic))
  if (!listed.length) return ''
  // The directory is stated once, in the header: per-line absolute paths ate the
  // whole budget (8 topics already overflowed 350 chars and hid 5 of them).
  const dir = listed[0]?.path ? listed[0].path.replace(/[\\/][^\\/]+$/, '') : ''
  const header = dir ? `目录：${dir}` : ''
  const lines = header ? [header] : []
  let used = header ? header.length + 1 : 0
  let shown = 0
  const formatLine = (topic) => {
    const summary = String(topic.summary ?? '').replace(/\s+/g, ' ').slice(0, 30) || '(无摘要)'
    return `- ${topic.slug}｜${summary}`
  }
  // Newest first: when the budget runs out, whatever just changed stays visible.
  const ordered = [...listed].sort((a, b) => String(b.updated ?? '').localeCompare(String(a.updated ?? '')))
  for (const topic of ordered) {
    const line = formatLine(topic)
    if (used + line.length + 1 > limit) break
    lines.push(line)
    used += line.length + 1
    shown += 1
  }
  if (!shown) {
    // Never render nothing: at least one pointer, truncated to fit.
    const head = formatLine(ordered[0]).slice(0, Math.max(0, limit - 12))
    return `${head}\n（另有 ${ordered.length} 个主题未列出）`
  }
  const omitted = ordered.length - shown
  // 未列出的主题要说明"怎么找"，否则模型只知道"少了东西"却无法伸手取。
  const hint = typeof options?.omittedHint === 'function' ? options.omittedHint(omitted) : `（另有 ${omitted} 个主题未列出）`
  return `${lines.join('\n')}${omitted > 0 ? `\n${hint}` : ''}`
}
