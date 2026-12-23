/**
 * dsh-persona-kit — storage layer.
 *
 * A persona lives on disk as plain Markdown, one entry per block, separated by
 * a lone `§` line (the same convention Hermes uses, so entries stay readable
 * and diff-friendly). Nothing here touches the network or the harness: every
 * function is either a pure string transform or a small file read/write, which
 * keeps the plugin testable without a running Host.
 */
import { promises as fs } from 'node:fs'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'

export const SEPARATOR = '\n§\n'
export const HEADER_PREFIX = '<!-- dsh-persona-kit v1 target='
// Files written before the 0.12.0 rename still carry this header. Parsing has to keep
// accepting it, otherwise the header itself is read back as a memory entry.
export const LEGACY_HEADER_PREFIX = '<!-- dsh-persona v1 target='
const HEADER_PREFIXES = [HEADER_PREFIX, LEGACY_HEADER_PREFIX]

/** Character budgets. Overridable through plugin config; these are the defaults. */
export const DEFAULT_LIMITS = {
  // 0.40 起上调：原值（1375 / 2200）约等于 14 + 22 条，日常几天就顶到 97%，
  // 结果是"想记记不下"。容量按"够用一年"来定，而不是按省 token 来定。
  user: 2000,
  memory: 5000,
}

/** Targets an operation may name. */
export const TARGETS = ['user', 'memory']

// Ids double as directory names, so anything illegal in a path segment is out. Unicode
// is allowed on purpose: after the 0.13.0 migration a persona id is the name you chose.
const ID_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N}._-]{0,63}$/u
const INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/
const SECRET_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bsk-[A-Za-z0-9_-]{16,}/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}/,
]

export function resolveDshHome(env = process.env) {
  const fromEnv = typeof env.DSH_HOME === 'string' ? env.DSH_HOME.trim() : ''
  return fromEnv || path.join(os.homedir(), '.dsh')
}

export function sanitizeId(value, fallback = 'default') {
  const raw = String(value ?? '').trim().toLowerCase()
  // Anything that could walk out of `personas/` is refused outright, not reinterpreted.
  if (!raw || /[\\/]/.test(raw) || raw.includes('..')) return fallback
  // "我的 项目" -> "我的-项目"; whatever a path segment cannot hold is dropped.
  const id = raw
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}._-]/gu, '')
    .replace(/^[._-]+/, '')
    .replace(/[._]+$/, '')
    .slice(0, 64)
  return ID_PATTERN.test(id) ? id : fallback
}

export function personaDir(id, env = process.env) {
  return path.join(resolveDshHome(env), 'personas', sanitizeId(id))
}

export function memoryFile(id, target, env = process.env) {
  return path.join(personaDir(id, env), 'memory', `${target}.md`)
}

export function topicFile(id, topic, env = process.env) {
  return path.join(personaDir(id, env), 'memory', 'topics', `${sanitizeId(topic, 'topic')}.md`)
}

/** Split one stored file into its entries. */
export function parseEntries(text) {
  const raw = String(text ?? '')
  if (!raw.trim()) return []
  const body = raw
    .split(/\r?\n/)
    .filter((line) => !HEADER_PREFIXES.some((prefix) => line.trim().startsWith(prefix)))
    .join('\n')
  return body
    .split(/\r?\n§\r?\n/)
    .map((entry) => entry.trim())
    .filter(Boolean)
}

/** Render entries back into a stored file, header first. */
export function formatEntries(target, entries) {
  const header = `${HEADER_PREFIX}${target} -->`
  const body = entries.map((entry) => entry.trim()).filter(Boolean).join(SEPARATOR)
  return body ? `${header}\n${body}\n` : `${header}\n`
}

export function totalChars(entries) {
  return entries.reduce((sum, entry) => sum + entry.length, 0) + Math.max(0, entries.length - 1) * SEPARATOR.length
}

export function usage(entries, limit) {
  const used = totalChars(entries)
  const percent = limit > 0 ? Math.round((used / limit) * 100) : 0
  return { used, limit, percent, remaining: Math.max(0, limit - used) }
}

/** Reject content that could poison the prompt or leak secrets. */
export function inspectContent(content) {
  const text = String(content ?? '')
  if (!text.trim()) return { ok: false, error: '内容为空' }
  if (INVISIBLE.test(text)) return { ok: false, error: '内容包含不可见 Unicode 字符，已拒绝' }
  for (const pattern of SECRET_PATTERNS) {
    if (pattern.test(text)) return { ok: false, error: '内容疑似包含密钥或私钥，已拒绝' }
  }
  return { ok: true }
}

function findMatches(entries, oldText) {
  const needle = String(oldText ?? '')
  if (!needle) return []
  const hits = []
  entries.forEach((entry, index) => {
    let from = 0
    for (;;) {
      const at = entry.indexOf(needle, from)
      if (at < 0) break
      hits.push({ index, at })
      from = at + needle.length
    }
  })
  return hits
}

/**
 * Apply one operation to an entry list. Pure: returns a new list or an error.
 * `op` is `{ action, content, old_text }`.
 */
/** Character hash used as the join key between an entry and its metadata/evidence. */
export function entryHash(text) {
  return createHash('sha1').update(String(text ?? '')).digest('hex').slice(0, 12)
}

/** Token-set similarity: CJK as 2-grams, latin as words. 1 means identical vocabulary. */
export function similarity(left, right) {
  const tokenize = (text) => {
    const set = new Set()
    for (const word of String(text ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, ' ')
      .split(/\s+/)
      .filter(Boolean)) {
      if (/^[a-z0-9]+$/.test(word)) {
        set.add(word)
        continue
      }
      if (word.length <= 2) set.add(word)
      else for (let index = 0; index < word.length - 1; index += 1) set.add(word.slice(index, index + 2))
    }
    return set
  }
  const a = tokenize(left)
  const b = tokenize(right)
  if (!a.size || !b.size) return 0
  let shared = 0
  for (const token of a) if (b.has(token)) shared += 1
  return shared / Math.min(a.size, b.size)
}

/** Above this, a new entry is treated as a rewrite of the existing one. */
export const MERGE_SIMILARITY = 0.8

/**
 * One resident entry is one fact, written as a single sentence.
 *
 * Not a number invented here: mem0's extractor asks for 15–80 word self-contained
 * statements, and generative agents store one sentence per node. 120 CJK characters
 * is that same fact, with the conditions kept — short enough that 3000 characters
 * still hold ~25 facts, long enough not to lose "when does this apply".
 */
export const ENTRY_MAX_CHARS = 120

const overlongHint = (length, cap = ENTRY_MAX_CHARS) =>
  `这条 ${length} 字，超过单条 ${cap} 字上限：请压成一句话（结论或判据，保留"什么情况适用"），过程、命令、对照数据写进 topic`

/**
 * Which existing entry a `supersedes` refers to.
 *
 * A 12-hex hash prefix is checked first (that is what the review prompt prints), then a
 * unique substring. Ambiguity is refused instead of guessed: silently invalidating the
 * wrong entry is worse than asking again.
 */
export function resolveSupersedeTarget(entries, needle) {
  const value = String(needle ?? '').trim()
  if (!value) return { error: 'supersedes 为空' }
  const lowered = value.toLowerCase()
  const byHash = entries
    .map((entry, index) => ({ entry, index, hash: entryHash(entry) }))
    .filter((item) => lowered.length >= 6 && /^[0-9a-f]+$/.test(lowered) && item.hash.startsWith(lowered))
  const hits = byHash.length ? byHash : findMatches(entries, value)
  if (!hits.length) return { error: `supersedes 没有命中任何条目（${value}）` }
  if (hits.length > 1) return { error: `supersedes 命中 ${hits.length} 条，请改用 12 位 hash 前缀` }
  return { index: hits[0].index, hash: entryHash(entries[hits[0].index]) }
}

export function applyOperation(entries, op, options = {}) {
  const cap = Number(options.entryMaxChars ?? ENTRY_MAX_CHARS)
  const action = String(op?.action ?? '')
  const content = String(op?.content ?? '')

  if (action === 'add') {
    const check = inspectContent(content)
    if (!check.ok) return { ok: false, error: check.error }
    const normalized = content.trim()
    if (normalized.length > cap) return { ok: false, error: overlongHint(normalized.length, cap) }
    if (entries.some((entry) => entry.trim() === normalized)) {
      return { ok: false, error: '已有完全相同的条目，未重复添加' }
    }
    // 显式作废：新事实推翻旧事实。位置不变，旧文本整条被替换，
    // meta 里记 invalidation 链（superseded[旧 hash] = 新 hash）。
    const supersedes = op?.supersedes
    if (supersedes !== undefined && String(supersedes).trim() !== '') {
      const target = resolveSupersedeTarget(entries, supersedes)
      if (target.error) return { ok: false, error: target.error }
      const next = [...entries]
      const oldText = next[target.index]
      next[target.index] = normalized
      return {
        ok: true,
        entries: next,
        supersededHash: target.hash,
        replacementHash: entryHash(normalized),
        replacedText: oldText,
        explicit: true,
      }
    }
    const twin = entries.findIndex((entry) => similarity(entry, normalized) >= MERGE_SIMILARITY)
    if (twin >= 0) {
      const next = [...entries]
      const replaced = next[twin]
      next[twin] = normalized
      // A rewrite that looks like an add must not be silent: the caller reports it
      // and keeps the old text, so "where did my rule go" is answerable.
      return { ok: true, entries: next, mergedInto: entryHash(replaced), replacedText: replaced }
    }
    return { ok: true, entries: [...entries, normalized] }
  }

  if (action === 'patch') {
    const check = inspectContent(content)
    if (!check.ok) return { ok: false, error: check.error }
    const oldText = String(op?.old_text ?? '')
    const preview = findMatches(entries, oldText)
    if (preview.length === 1) {
      // The review model regularly hands the whole entry back as `content`, which
      // turns "replace this clause" into "write the clause twice". Substring
      // containment is not the tell ('pnpm' contains 'npm'); repeating the text
      // *around* the match is.
      const entry = entries[preview[0].index]
      const at = preview[0].at
      const before = entry.slice(0, at).trim()
      const after = entry.slice(at + oldText.length).trim()
      const repeatsContext = (before.length >= 6 && content.includes(before)) || (after.length >= 6 && content.includes(after))
      if (repeatsContext) {
        return { ok: false, error: 'content 复述了 old_text 前后的原文，会把句子写两遍；patch 只给替换后的新措辞' }
      }
    }
    const hits = findMatches(entries, oldText)
    if (hits.length === 0) return { ok: false, error: '没有条目包含 old_text，无法修改' }
    if (hits.length > 1) return { ok: false, error: `old_text 命中 ${hits.length} 处，请提供更长的唯一片段` }
    const { index, at } = hits[0]
    const next = [...entries]
    const before = next[index]
    next[index] = entries[index].slice(0, at) + content + entries[index].slice(at + String(op.old_text).length)
    // The 120-character cap binds on `add` and on `rethink`; a patch is how an
    // existing (possibly legacy) entry gets shorter, so it is not capped here — the
    // tier-level limit below still applies.
    return { ok: true, entries: next, replacedInto: entryHash(before), replacementHash: entryHash(next[index]) }
  }

  if (action === 'remove') {
    const hits = findMatches(entries, op?.old_text)
    if (hits.length === 0) return { ok: false, error: '没有条目包含 old_text，无法删除' }
    const indexes = [...new Set(hits.map((hit) => hit.index))]
    if (indexes.length > 1) return { ok: false, error: 'old_text 命中多个条目，请提供更长的唯一片段' }
    const next = entries.filter((_, index) => index !== indexes[0])
    return { ok: true, entries: next }
  }

  return { ok: false, error: `未知操作：${action || '(空)'}` }
}

/** Default warning line: past this share of the limit, new entries are refused. */
export const DEFAULT_ROUTE_THRESHOLD = 0.9

/**
 * Whole-tier rewrite, for the background consolidation pass.
 *
 * Modelled on Letta's `memory_rethink`, which the source keeps out of the chat tool
 * set and gives only to the sleep-time agent: a conversation may edit precisely, it
 * may not sweep the shelf while the user is watching. Deliberately NOT wired into
 * the `memory` tool — only the consolidation pass calls it.
 */
/**
 * 把超长的一行按句读拆成几段，每段不超过 max。
 * 只认 。；！？，: 这些真实停顿；拆不动就原样返回，让上层报错（不硬切句子）。
 */
export function splitOverlong(line, max = ENTRY_MAX_CHARS) {
  const text = String(line ?? '').trim()
  if (text.length <= max) return [text]
  const parts = []
  let rest = text
  const stops = ['。', '；', '！', '？', '，', '、', ';', ',']
  while (rest.length > max) {
    let cut = -1
    for (const stop of stops) {
      // 从 max-1 往回找：若停顿正好落在第 max 个字符上，切出来是 max+1 字，仍然超限。
      const index = rest.lastIndexOf(stop, max - 1)
      if (index > cut) cut = index
    }
    if (cut < max * 0.4) return [text] // 找不到像样的停顿：不硬切
    parts.push(rest.slice(0, cut + 1).trim())
    rest = rest.slice(cut + 1).trim()
  }
  if (rest) parts.push(rest)
  return parts.filter(Boolean)
}

export function applyRethink(entries, content, limit, options = {}) {
  const max = Number(options.entryMaxChars ?? ENTRY_MAX_CHARS)
  const raw = String(content ?? '')
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*[-*]\s*/, '').trim())
    .filter(Boolean)
  if (!raw.length) return { ok: false, error: 'rethink 内容为空：请给出整层的新条目，一行一条' }
  // 模型经常写出 121–130 字的条目。为一行超长**否决整轮整理**代价太大：
  // 在句读边界把它拆成两条（一条一个事实本来就允许），拆不动才报错。
  const lines = raw.flatMap((line) => splitOverlong(line, max))
  const tooLong = lines.find((line) => line.length > max)
  if (tooLong) return { ok: false, error: overlongHint(tooLong.length, max) }
  const seen = new Set()
  for (const line of lines) {
    const check = inspectContent(line)
    if (!check.ok) return { ok: false, error: check.error }
    if (seen.has(line)) return { ok: false, error: `rethink 出现重复条目：${line.slice(0, 30)}…` }
    seen.add(line)
  }
  const before = Array.isArray(entries) ? entries : []
  const floor = Math.ceil(before.length * Number(options.minKeepRatio ?? 2 / 3))
  if (before.length && lines.length < floor) {
    return { ok: false, error: `rethink 只留 ${lines.length} 条，少于原来的 2/3（${floor} 条）：整层重写不许砍掉一半事实` }
  }
  const size = usage(lines, limit)
  if (size.used > limit) {
    return { ok: false, error: `重新整理后仍超上限：${size.used}/${limit}，超出 ${size.used - limit}` }
  }
  return { ok: true, entries: lines, usage: size, rethought: true, from: before.length, to: lines.length }
}

/**
 * 「过程记录」探测器：带三位版本号的条目会随每次升级自己增殖
 * （实测同一天写出「插件现为 0.42.0」「插件现为 0.42.1」两条）。
 *
 * 常驻只放判据，版本号属于 CHANGELOG。只认 `1.2.3` / `v1.2` 这种确定形状，
 * 不做语义猜测——误杀一条真实判据，比漏拦一条版本号更糟。
 */
export function looksLikeVersionNote(text) {
  const value = String(text ?? '')
  return /\d+\.\d+\.\d+/.test(value) || /\bv\d+\.\d+\b/i.test(value)
}

/**
 * Apply a batch, then enforce the limit on the final result.
 *
 * `options.routeThreshold` is the soft ceiling that turns into a hard refusal:
 * a resident tier that is already 90% full should not accept more entries, or it
 * fills up and the review has to keep compressing (which loses detail). Rewrites
 * and merges still pass, because they are how a full tier gets smaller.
 */
export function applyOperations(entries, ops, limit, options = {}) {
  const threshold = Number(options.routeThreshold ?? DEFAULT_ROUTE_THRESHOLD)
  const addOverflow = String(options.addOverflow ?? 'evict')
  let current = [...entries]
  const merges = []
  const redirects = []
  /** 因容量被移出的旧条目（原文交给调用方写进主题，不丢）。 */
  const evicted = []
  /** Old text of every entry an `add` silently rewrote, so the caller can show it. */
  const replaced = []
  /** Old hash → the hash that replaced it: the invalidation chain written into meta. */
  const superseded = {}
  for (const op of Array.isArray(ops) ? ops : []) {
    // 常驻层不收「过程记录」：带版本号的条目会随每次升级自己增殖，
    // 超单条上限的本就写不进去。两种都改道主题——原文保留，不丢事实。
    if (op?.action === 'add') {
      const raw = String(op?.content ?? '').trim()
      const cap = Number(options.entryMaxChars ?? 0)
      const reason =
        raw && looksLikeVersionNote(raw) ? 'version-note' : raw && cap > 0 && raw.length > cap ? 'entry-too-long' : ''
      if (reason) {
        redirects.push({
          content: raw,
          summary: String(op?.summary ?? '').trim(),
          // 版本号类内容统一收进一篇「版本记录」，否则 autoSlug 会切出「插件现为04502026」这种垃圾 slug。
          slugHint: String(op?.topic ?? op?.slug ?? '').trim() || (reason === 'version-note' ? '版本记录' : ''),
          keywords: op?.keywords,
          reason,
        })
        continue
      }
    }
    if (op?.action === 'add' && threshold > 0) {
      const content = String(op?.content ?? '').trim()
      const mergeCandidate = content !== '' && current.some((entry) => similarity(entry, content) >= MERGE_SIMILARITY)
      if (content !== '' && !mergeCandidate) {
        const size = usage(current, limit)
        if (size.used >= limit * threshold) {
          if (addOverflow === 'evict') {
            // 无损移出：把最久没被处理的那条原文交给调用方写成主题，新事实留在常驻。
            // 没有候选、或新内容本身超单条上限时，退回"拒绝"语义，绝不静默丢东西。
            const candidate = Array.isArray(options.candidates) ? options.candidates[0] : null
            const cap = Number(options.entryMaxChars ?? 0)
            const fits = !cap || content.length <= cap
            const victimIndex = candidate ? current.indexOf(String(candidate.text ?? '')) : -1
            if (candidate && victimIndex >= 0 && fits) {
              current.splice(victimIndex, 1)
              current.push(content)
              evicted.push({ text: String(candidate.text ?? ''), age: candidate.age ?? null, replacedByHash: null })
              continue
            }
          }
          if (addOverflow === 'reject') {
            // 只回"被拒绝了"等于把球扔回去：模型看不到候选原文就无法合并。
            const candidates = Array.isArray(options.candidates) ? options.candidates.slice(0, 3) : []
            const list = candidates.length
              ? candidates
                  .map((item, index) => {
                    const text = String(item.text ?? '')
                    const shown = text.length > 120 ? `${text.slice(0, 118)}…` : text
                    return `${index + 1}. ${shown}（${item.age} 天未动）`
                  })
                  .join('\n')
              : ''
            return {
              ok: false,
              blocked: 'threshold',
              entries: current,
              usage: size,
              candidates,
              error: [
                `常驻已用 ${size.used}/${size.limit} 字符（${size.percent}%，阈值 ${Math.round(threshold * 100)}%）：这次 add 被拒绝。`,
                list ? `最久没被处理的条目：\n${list}` : '',
                '两条出路：① 用 patch 把这些细节合并进上面某一条；② 明确说"把第 N 条移出常驻"，我把它原文转成主题。',
              ]
                .filter(Boolean)
                .join('\n'),
            }
          }
          // Full tier, but a write should never fail just because of capacity:
          // hand the entry to the caller so it can land in the topic library.
          // The summary travels with it — dropping it left the index line with a
          // bare slug, and the head carries 70% of the recall score.
          redirects.push({
            content,
            summary: String(op?.summary ?? '').trim(),
            slugHint: String(op?.topic ?? '').trim(),
            keywords: op?.keywords,
          })
          continue
        }
      }
    }
    const result = applyOperation(current, op, { entryMaxChars: options.entryMaxChars })
    if (!result.ok) return { ok: false, error: result.error, entries: current }
    if (result.mergedInto) {
      merges.push(result.mergedInto)
      superseded[result.mergedInto] = result.replacementHash ?? entryHash(String(op?.content ?? '').trim())
      if (result.replacedText) replaced.push({ hash: result.mergedInto, preview: String(result.replacedText).slice(0, 80) })
    }
    if (result.replacedInto) superseded[result.replacedInto] = result.replacementHash
    if (result.supersededHash) {
      // 显式作废：旧条目被新事实推翻，记进失效链（不是删除，历史可查）
      superseded[result.supersededHash] = result.replacementHash
      if (result.replacedText) replaced.push({ hash: result.supersededHash, preview: String(result.replacedText).slice(0, 80) })
    }
    current = result.entries
  }
  const size = usage(current, limit)
  if (size.used > limit) {
    return {
      ok: false,
      error: `超出上限：${size.used}/${limit} 字符，超出 ${size.used - limit}。请在同一次调用里先合并或删除旧条目，再添加新内容。`,
      entries: current,
      usage: size,
      overflow: size.used - limit,
    }
  }
  // 「为什么成立 / 什么时候用 / 有多重要」跟着新写入的条目走：正文留判据，元数据进 meta。
  const notes = {}
  /** 有理由/重要性、但对不回唯一条目的 op 数（宁跳过也不错记，但要能看见）。 */
  let notesSkipped = 0
  for (const op of Array.isArray(ops) ? ops : []) {
    const importance = Number(op?.importance)
    const hasImportance = Number.isFinite(importance) && importance >= 1 && importance <= 5
    const hasDue = Boolean(String(op?.due ?? '').trim())
    const hasCadence = Boolean(String(op?.cadence ?? '').trim())
    if (!op?.why && !op?.apply && !hasImportance && !hasDue && !hasCadence) continue
    if ((op?.target ?? 'memory') === 'topic') continue
    const content = String(op?.content ?? '').trim()
    if (!content) continue
    // 把 op 对回条目：先认全等，再认"唯一包含"。两条都命中时**宁可跳过**——
    // 把重要性/理由记到别人头上，比不记更糟（整理轮会据此删错条目）。
    const exact = current.find((entry) => entry === content)
    const containing = exact ? [exact] : current.filter((entry) => content.length >= 8 && entry.includes(content))
    if (containing.length !== 1) {
      if (content.length >= 8) notesSkipped += 1
      continue
    }
    const match = containing[0]
    notes[entryHash(match)] = {
      ...(op.why ? { why: String(op.why) } : {}),
      ...(op.apply ? { apply: String(op.apply) } : {}),
      // 1–5：写入时由模型标注，整理轮优先保留高分条目，面板按它排序。
      ...(hasImportance ? { importance: Math.round(importance) } : {}),
      // 到期项：due 明确日期 / cadence 周期；两者都不会进正文。
      ...(hasDue ? { due: String(op.due).trim() } : {}),
      ...(hasCadence ? { cadence: String(op.cadence).trim().toLowerCase() } : {}),
    }
  }
  return { ok: true, entries: current, usage: size, merges, redirects, replaced, superseded, evicted, notes, notesSkipped }
}

/**
 * Filter a tier down to what may be injected: active entries that are not past
 * their expiry date. Expired facts stay in the file (mem0's rule) so history can
 * still show them; they just stop costing prompt space.
 */
export function visibleEntries(entries, meta, today = new Date().toISOString().slice(0, 10)) {
  return (Array.isArray(entries) ? entries : []).filter((entry) => {
    const record = meta?.entries?.[entryHash(entry)]
    if (!record) return true
    if (record.status && record.status !== 'active') return false
    if (record.expiresAt && String(record.expiresAt) < today) return false
    return true
  })
}
/** Render one prompt block for a target. */
export function renderBlock(title, entries, limit) {
  if (!entries.length) return ''
  const size = usage(entries, limit)
  const head = `## ${title} [${size.percent}% — ${size.used}/${size.limit} 字符]`
  return `${head}\n${entries.map((entry) => `- ${entry.replace(/\n/g, '\n  ')}`).join('\n')}`
}

async function readText(file) {
  try {
    return await fs.readFile(file, 'utf8')
  } catch (error) {
    if (error && error.code === 'ENOENT') return ''
    throw error
  }
}

export async function readEntries(id, target, env = process.env) {
  return parseEntries(await readText(memoryFile(id, target, env)))
}

/**
 * Synchronous read, for the prompt section.
 *
 * The section text callback must return a string synchronously; an async load
 * started at agent creation loses the race against the first assembly, which is
 * exactly what an early version did — the first (and for subagents, only) step
 * saw an empty memory block. Reading here is cheap (a few KB) and happens once
 * per session, when the snapshot is frozen.
 */
export function readEntriesSync(id, target, env = process.env) {
  try {
    return parseEntries(readFileSync(memoryFile(id, target, env), 'utf8'))
  } catch (error) {
    if (error && error.code === 'ENOENT') return []
    throw error
  }
}

/** Per-entry metadata lives beside the text; it never costs a character of the budget. */
export function metaFile(id, env = process.env) {
  return path.join(personaDir(id, env), 'memory', 'meta.json')
}

export function readMetaSync(id, env = process.env) {
  try {
    const parsed = JSON.parse(readFileSync(metaFile(id, env), 'utf8'))
    return parsed && typeof parsed === 'object' && parsed.entries ? parsed : { version: 1, entries: {} }
  } catch {
    return { version: 1, entries: {} }
  }
}

/** How many invalidated records stay in `meta.json`; older ones move to the archive file. */
export const HISTORY_KEEP = 60

/** Append-only home for invalidated records that no longer fit in `meta.json`. */
export function historyArchiveFile(id, env = process.env) {
  return path.join(personaDir(id, env), 'memory', 'archive', 'removed.jsonl')
}

/**
 * Keep the newest `keep` invalidated records in `meta.json`, move the rest to the archive.
 *
 * A removal is history, not a shelf: every write re-serialised all 276 tombstones, which
 * was 72% of a 205 KB file, and every panel read carried them along. Append-only and
 * hash-tagged, so the text never disappears — it just stops being rewritten every turn.
 */
export async function archiveHistory(id, entries, keep = HISTORY_KEEP, env = process.env) {
  const rows = Object.entries(entries).filter(([, record]) => record?.status && record.status !== 'active')
  if (rows.length <= keep) return { entries, archived: 0 }
  const stamp = ([, record]) => String(record.invalidAt ?? record.createdAt ?? '')
  const moving = rows
    .sort((left, right) => stamp(right).localeCompare(stamp(left)) || String(right[0]).localeCompare(String(left[0])))
    .slice(keep)
  const file = historyArchiveFile(id, env)
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.appendFile(file, moving.map(([hash, record]) => `${JSON.stringify({ hash, ...record })}\n`).join(''), 'utf8')
  const next = { ...entries }
  for (const [hash] of moving) delete next[hash]
  return { entries: next, archived: moving.length, file }
}

/**
 * Rebuild the metadata map from the current entries, keeping what we already
 * know about an entry and stamping the rest. Deleting or rewriting an entry
 * simply drops its record, so the map can never drift for long.
 */
export async function refreshMeta(id, stamp = {}, env = process.env) {
  const previous = readMetaSync(id, env)
  const at = stamp.at ?? new Date().toISOString()
  const next = { version: 2, updatedAt: new Date().toISOString(), entries: {} }
  const ttlDays = stamp.ttlDays ?? {}
  // 只有"被真正处理过"的条目才算 touched：patch 命中、被 supersedes 替换、
  // 或整理轮明确保留。`lastSeenAt` 每次都会刷新，所以它不能当陈旧度用。
  const touched = stamp.touched instanceof Set ? stamp.touched : new Set(stamp.touched ?? [])
  // 来源：谁写的、哪个工作区。只写给**新条目**，老条目保持 null（不假造来源）。
  const origin = stamp.origin && typeof stamp.origin === 'object' ? { ...stamp.origin, at } : null
  // 「为什么成立 / 什么时候用」：写在 meta 里而不是正文里，正文才能保住每条 ≤120 字。
  const reasons = stamp.reasons && typeof stamp.reasons === 'object' ? stamp.reasons : {}
  for (const target of TARGETS) {
    for (const text of await readEntries(id, target, env)) {
      const hash = entryHash(text)
      const before = previous.entries?.[hash]
      const note = reasons[hash]
      const days = Number(ttlDays[target] ?? 0)
      next.entries[hash] = before
        ? {
            ...before,
            preview: text.slice(0, 80),
            status: 'active',
            invalidAt: null,
            supersededBy: null,
            lastSeenAt: at,
            lastTouchedAt: touched.has(hash) ? at : before.lastTouchedAt ?? before.createdAt ?? at,
            ...(note?.why ? { why: String(note.why).slice(0, 120) } : {}),
            ...(note?.apply ? { apply: String(note.apply).slice(0, 120) } : {}),
          // 到期项：due 是明确日期，cadence 是周期；两者都存 meta，正文不占字数。
          ...(note?.due ? { due: String(note.due) } : {}),
          ...(note?.cadence ? { cadence: String(note.cadence) } : {}),
            // 已存在的条目也要收新的 importance：旧分支曾漏掉它，导致"重写一轮后
            // 只有新条目有分"，保护名单等于只护住少数（2026-12-22 实测 9/92）。
            ...(Number.isFinite(note?.importance) ? { importance: Number(note.importance) } : {}),
          }
        : {
            target,
            createdAt: at,
            validAt: at,
            invalidAt: null,
            supersededBy: null,
            expiresAt: days > 0 ? new Date(Date.parse(at) + days * 86400000).toISOString().slice(0, 10) : null,
            turn: Number.isFinite(stamp.turn) ? stamp.turn : null,
            preview: text.slice(0, 80),
            status: 'active',
            lastTouchedAt: at,
            origin,
            ...(note?.why ? { why: String(note.why).slice(0, 120) } : {}),
            ...(note?.apply ? { apply: String(note.apply).slice(0, 120) } : {}),
          // 到期项：due 是明确日期，cadence 是周期；两者都存 meta，正文不占字数。
          ...(note?.due ? { due: String(note.due) } : {}),
          ...(note?.cadence ? { cadence: String(note.cadence) } : {}),
            ...(Number.isFinite(note?.importance) ? { importance: Number(note.importance) } : {}),
          }
    }
  }
  // Entries that are gone from the file are not erased from history: a rewritten
  // fact keeps a link to its replacement, a deleted one keeps a removal stamp.
  for (const [hash, record] of Object.entries(previous.entries ?? {})) {
    if (next.entries[hash]) continue
    const heir = stamp.superseded?.[hash]
    // 失效时间只在"第一次失效"时盖章。每轮都重盖会让所有墓碑变成同一个日期
    // （2026-12-01 的 276 条就是这么来的），历史顺序随之丢失，归档也没法按新旧挑。
    const invalidAt = record.status && record.status !== 'active' ? record.invalidAt ?? at : at
    next.entries[hash] = heir
      ? { ...record, status: 'superseded', invalidAt, supersededBy: heir }
      : { ...record, status: 'removed', invalidAt }
  }
  // 失效条目搬去 archive：meta 只留最近的，否则墓碑越攒越多、每次写入全量重写。
  const kept = await archiveHistory(id, next.entries, Number(stamp.historyKeep ?? HISTORY_KEEP), env).catch(
    () => ({ entries: next.entries, archived: 0 }),
  )
  next.entries = kept.entries
  await fs.mkdir(path.dirname(metaFile(id, env)), { recursive: true })
  await fs.writeFile(metaFile(id, env), `${JSON.stringify(next, null, 2)}
`, 'utf8')
  return { count: Object.keys(next.entries).length, archived: kept.archived }
}
/**
 * What the store costs right now, for the one-line health check.
 *
 * `inactive` should stay near `HISTORY_KEEP`; anything above it means the archive never
 * ran (for example, a write path that forgot to call `refreshMeta`).
 */
export function storeStatsSync(id, env = process.env) {
  const rows = Object.values(readMetaSync(id, env).entries ?? {})
  const inactive = rows.filter((record) => record?.status && record.status !== 'active').length
  let bytes = 0
  try {
    bytes = Buffer.byteLength(readFileSync(metaFile(id, env), 'utf8'))
  } catch {
    // no meta yet — report zeros rather than failing the whole health run
  }
  let archived = 0
  try {
    const text = readFileSync(historyArchiveFile(id, env), 'utf8').trim()
    archived = text ? text.split('\n').length : 0
  } catch {
    // no archive yet
  }
  return { bytes, total: rows.length, active: rows.length - inactive, inactive, archived }
}

/**
 * How long since an entry was last *actually handled* (patched, superseded, or kept by a
 * consolidation pass). `lastSeenAt` refreshes on every write, so it cannot answer this.
 */
export function entryAgeDays(record, now = Date.now()) {
  const stamp = record?.lastTouchedAt ?? record?.createdAt
  if (!stamp) return 0
  const at = Date.parse(stamp)
  if (!Number.isFinite(at)) return 0
  return Math.max(0, Math.floor((now - at) / 86400000))
}

/**
 * The oldest entries that nobody has touched for `days`, newest problem first.
 *
 * Advisory only: it feeds the consolidation prompt and `pnpm audit`, and never deletes
 * anything. The user-profile tier is excluded by default — a preference that stopped
 * being mentioned is still the user's preference.
 */
export function staleEntries(entries, meta, options = {}) {
  const days = Number(options.days ?? 90)
  const limit = Math.max(0, Number(options.limit ?? 8))
  const targets = Array.isArray(options.targets) ? options.targets : ['memory']
  const now = Number(options.now ?? Date.now())
  const rows = []
  for (const text of Array.isArray(entries) ? entries : []) {
    const hash = entryHash(text)
    const record = meta?.entries?.[hash]
    const target = record?.target ?? 'memory'
    if (!targets.includes(target)) continue
    const age = entryAgeDays(record, now)
    if (age < days) continue
    rows.push({ hash, text, age, target, createdAt: record?.createdAt ?? null, preview: String(text).slice(0, 40) })
  }
  return rows.sort((left, right) => right.age - left.age).slice(0, limit)
}

/**
 * 容量满时"最久没被处理"的候选，供 add 溢出的无损移出。
 *
 * 画像档没有候选：偏好停用不等于失效，画像不能因为没有新提及就被挪走
 * （与 staleEntries 默认 targets:['memory'] 同一立场）。只有笔记档可移出，
 * 移出后原文进主题、可搬回。
 */
export function evictCandidates(target, entries, meta, options = {}) {
  if (target !== 'memory') return []
  const take = Math.max(0, Number(options.limit ?? 3))
  const all = staleEntries(entries, meta, { days: 0, limit: 999, targets: ['memory'], now: options.now })
  const weight = (item) => Number(meta?.entries?.[item.hash]?.importance ?? 0)
  // 4–5 分是「少了会重复犯错」的判据，自动淘汰不碰；先淘汰分最低的，同分再比谁更久没被处理。
  return all
    .filter((item) => weight(item) < 4)
    .sort((left, right) => weight(left) - weight(right) || right.age - left.age)
    .slice(0, take)
}

/**
 * Serialise writes per persona.
 *
 * Two sessions of the same persona can finish a review at the same moment; both
 * would read the file, apply their own batch and write, and the second would
 * silently drop the first one's entry. Reads stay lock-free — only the
 * read-modify-write section needs the queue.
 */
const writeLocks = new Map()

export function withPersonaLock(id, task) {
  const key = String(id)
  const previous = writeLocks.get(key) ?? Promise.resolve()
  const run = previous.then(task, task)
  writeLocks.set(key, run.then(() => {}, () => {}))
  return run
}
export async function writeEntries(id, target, entries, env = process.env) {
  const file = memoryFile(id, target, env)
  await fs.mkdir(path.dirname(file), { recursive: true })
  const temp = `${file}.tmp`
  await fs.writeFile(temp, formatEntries(target, entries), 'utf8')
  await fs.rename(temp, file)
  return file
}
