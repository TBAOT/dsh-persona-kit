/**
 * Recall: pick the few topic summaries worth putting in front of the model this
 * turn. Deliberately keyword-only — with a dozen topics a vector index would be
 * more machinery than signal — and deliberately separate from the prompt index,
 * which is fixed at session start.
 *
 * The scoring is the same one `scripts/probe.mjs` measures, so what the probe
 * reports is what the live path actually does.
 */
import { splitChunks } from './chunks.js'
import { bodySections, inRange } from './timequery.js'

/**
 * Last recall outcome: what the turn actually cost, and — just as important —
 * why it cost nothing. A silent zero is how a dead recall path stayed invisible
 * for nine versions, so every early return records a reason.
 */
const EMPTY_RECALL = { outcome: 'disabled', chars: 0, topics: [], ms: 0, turn: null, error: null }
let lastRecall = { ...EMPTY_RECALL }

/**
 * Recall records by turn.
 *
 * The review of turn N can finish after the pre-step of turn N+1 has already
 * run — observed live on 2026-11-15. Keeping a short per-turn history lets the
 * review read *its own* turn instead of reporting whatever happened last.
 */
const RECALL_HISTORY = 16
const recallByTurn = new Map()

export function noteRecall(update) {
  const patch = typeof update === 'number' ? { chars: Number(update || 0) } : update ?? {}
  lastRecall = { ...lastRecall, ...patch, chars: Number(patch.chars ?? 0) }
  if (!Number.isFinite(lastRecall.turn)) return
  const turn = lastRecall.turn
  const previous = recallByTurn.get(turn)
  // A turn runs several steps: the first injects, the rest correctly skip. Recording
  // the second step over the first would describe a working turn as `skipped` — which
  // is exactly what live metrics showed right after 0.10.x shipped.
  const keepInjected = previous && Number(previous.chars) > 0 && Number(lastRecall.chars) === 0
  if (!keepInjected) recallByTurn.set(turn, { ...lastRecall })
  while (recallByTurn.size > RECALL_HISTORY) recallByTurn.delete(recallByTurn.keys().next().value)
}

/** What recall did: for one turn when asked, otherwise for the most recent one. */
export function recallSummary(turn) {
  if (Number.isFinite(turn) && recallByTurn.has(turn)) return { ...recallByTurn.get(turn) }
  return { ...lastRecall }
}

/** Back-compat helper for callers that only need the injected size. */
export function recallChars() {
  return Number(lastRecall.chars ?? 0)
}

export function resetRecall() {
  lastRecall = { ...EMPTY_RECALL }
  recallByTurn.clear()
}

const TRIVIAL = /^(yes|no|ok|okay|sure|thanks|thank you|y|n|yep|nope|yeah|nah|hi|hey|hello|yo|continue|go ahead|do it|proceed|got it|cool|nice|great|done|next|lgtm|k|嗯|好|好的|行|可以|继续|收到|谢谢|对|是的|👍|👌)$/i

/** Bare acknowledgements and slash commands should not pay for a recall round. */
export function isTrivialPrompt(text) {
  const value = String(text ?? '').trim()
  if (!value) return true
  if (value.startsWith('/')) return true
  return TRIVIAL.test(value.replace(/[\s!?.,;:~()\[\]{}*&^%$#@+=`"'—–…、。，；：？！（）【】《》]+$/u, ''))
}

/** CJK as 2-grams, latin as words. */
export function tokens(text) {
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

/**
 * Document frequency over the topic library.
 *
 * Plain coverage lets a token that appears in every topic ("记忆", "dsh") count as
 * much as a discriminating one ("kubectl"), which is why real questions used to
 * lose to whichever summary happened to repeat the common words. Rare tokens get
 * more weight; a token present everywhere gets almost none.
 */
export function buildIdf(topics) {
  const df = new Map()
  let docs = 0
  for (const topic of Array.isArray(topics) ? topics : []) {
    docs += 1
    // Deliberately *without* the aliases: measured on the 14-question suite, counting
    // them here flips one borderline case (「Hermes 为什么不会拒绝写入」) away from the
    // topic that actually answers it, taking the suite from 13/14 to 12/14. Aliases
    // widen what a topic can match; they should not dilute the rarity of the words
    // that already carried it. See topics/memory-eval for the numbers.
    for (const token of tokens(`${topic.slug} ${topic.summary} ${topic.body ?? ''}`)) {
      df.set(token, (df.get(token) ?? 0) + 1)
    }
  }
  const weights = new Map()
  for (const [token, count] of df) weights.set(token, Math.log(1 + docs / (1 + count)))
  return { weights, docs }
}

const flatWeight = () => 1

function coverage(queryTokens, docTokens, weightOf = flatWeight) {
  if (!queryTokens.size || !docTokens.size) return 0
  let queryTotal = 0
  let shared = 0
  for (const token of queryTokens) {
    const weight = weightOf(token)
    queryTotal += weight
    if (docTokens.has(token)) shared += weight
  }
  if (queryTotal <= 0) return 0
  let docTotal = 0
  let docShared = 0
  for (const token of docTokens) {
    const weight = weightOf(token)
    docTotal += weight
    if (queryTokens.has(token)) docShared += weight
  }
  const docPart = docTotal > 0 ? docShared / docTotal : 0
  return (shared / queryTotal) * 0.75 + docPart * 0.25
}

/**
 * The index line is what the model actually sees, so it carries 70% of the weight.
 * `weightOf` comes from buildIdf; without it the score degrades to plain coverage,
 * which keeps the function usable in isolation (and in older tests).
 */
export function score(query, topic, weightOf = flatWeight, options = {}) {
  const q = tokens(query)
  const aliases = Array.isArray(topic.keywords) ? topic.keywords.join(' ') : String(topic.keywords ?? '')
  const headText = `${topic.slug} ${topic.summary} ${aliases}`
  const head = coverage(q, tokens(headText), weightOf)
  const bodyText = String(topic.body ?? '')
  const body = coverage(q, tokens(bodyText), weightOf)

  const headWeight = Number(options.headWeight ?? 0.7)
  const bodyWeight = Number(options.bodyWeight ?? 0.3)
  // 长度归一化：长正文能"沾到"更多查询词，天然占优。beta>0 时按相对长度压缩它的贡献。
  const beta = Number(options.beta ?? 0)
  const avgLen = Number(options.avgLen ?? 0)
  const bodyLen = bodyText.length
  const norm = beta > 0 && avgLen > 0 && bodyLen > 0 ? Math.min(2, Math.max(0.2, (avgLen / bodyLen) ** beta)) : 1
  return head * headWeight + body * bodyWeight * norm
}

export function rankTopics(query, topics, topN = 3, options = {}) {
  const list = Array.isArray(topics) ? topics : []
  const weights = options.weights ?? (options.idf === false ? undefined : buildIdf(list).weights)
  const weightOf = (token) => weights?.get(token) ?? 1
  const scorer = typeof options.scorer === 'function' ? options.scorer : null

  // Keyword scores live on their own scale; blending them with a 0–1 similarity needs
  // normalisation first, otherwise the semantic half is invisible next to them.
  const range = options.range ?? null
  /** 查询带了时间区间时：正文里有落在区间的日期段落就加权——只调排序，不改关键词分。 */
  const inRangeBonus = (topic) => {
    if (!range) return 1
    const hit = bodySections(topic.body).some((section) => inRange(section.date, range))
    return hit ? 1.5 : 1
  }
  /**
   * 「会话摘要-*」是压缩流水账：它什么词都沾，长度又大，容易把精确主题挤下去。
   * 它是背景材料，不是答案——按可配置系数降权（默认 0.6）。
   */
  const digestWeight = Math.min(1, Math.max(0.1, Number(options.digestWeight ?? 0.6)))
  const digestFactor = (topic) => (String(topic.slug ?? '').startsWith('会话摘要-') ? digestWeight : 1)
  // 评分参数（长度归一化只影响正文那一半）
  const scoreOptions = {
    headWeight: Number(options.headWeight ?? 0.7),
    bodyWeight: Number(options.bodyWeight ?? 0.3),
    beta: Number(options.beta ?? 0),
    avgLen: list.length
      ? list.reduce((sum, topic) => sum + String(topic.body ?? '').length, 0) / list.length
      : 0,
  }
  const keyword = list.map((topic) => ({
    topic,
    raw: score(query, topic, weightOf, scoreOptions) * inRangeBonus(topic) * digestFactor(topic),
  }))
  const max = keyword.reduce((top, item) => Math.max(top, item.raw), 0)
  const alpha = Math.min(1, Math.max(0, Number(options.alpha ?? 0.5)))
  const blend = !scorer || max <= 0 ? null : alpha

  return keyword
    .map(({ topic, raw }) => {
      const normalised = max > 0 ? raw / max : 0
      if (blend == null) return { topic, score: raw, keyword: raw, semantic: null }
      let semantic = null
      try {
        const value = scorer(query, topic)
        if (Number.isFinite(value)) semantic = Math.min(1, Math.max(0, value))
      } catch {
        semantic = null // a broken scorer must never take recall down
      }
      const merged = semantic == null ? raw : blend * normalised + (1 - blend) * semantic
      return { topic, score: merged, keyword: raw, semantic }
    })
    .filter((item) => item.score > 0)
    .sort((left, right) => right.score - left.score)
    .slice(0, Math.max(0, topN))
    .map((item) => ({ topic: item.topic, score: Number(item.score.toFixed(3)), keyword: item.keyword, semantic: item.semantic }))
}

/**
 * The one slice of a topic that best answers the query.
 *
 * Topic bodies are append logs; the answer is usually a single paragraph. Quoting it in
 * the block means the model often does not need to open the file at all — and when it
 * does, the pointer is still there.
 */
export function sliceFor(query, topic, { chars = 120, weights } = {}) {
  const body = String(topic?.body ?? '')
  if (!body.trim()) return null
  const slices = splitChunks(body, { max: Math.max(chars, 120) })
  if (!slices.length) return null
  const q = tokens(query)
  if (!q.size) return null
  const weightOf = (token) => weights?.get(token) ?? 1
  let best = null
  for (let index = 0; index < slices.length; index++) {
    const slice = slices[index]
    const scoreValue = coverage(q, tokens(slice), weightOf)
    if (!best || scoreValue > best.score) best = { text: slice, score: scoreValue, index }
  }
  if (!best || best.score <= 0) return null
  // 以冒号收尾的"引子"（"2026-12-12 板书重画："）自己成片时，答案在下一段；
  // 只截引子等于给了一个没有内容的冒号。顺着文档顺序接到下一段，直到用满 chars。
  let text = best.text
  if (/(:|：)\s*$/.test(text) && best.index + 1 < slices.length) {
    for (let next = best.index + 1; next < slices.length && text.length < chars; next++) {
      text = `${text} ${slices[next]}`
    }
  }
  return { text: text.length > chars ? `${text.slice(0, chars - 1)}…` : text, score: best.score }
}

/**
 * Rank and render in one pass: the block the caller injects, plus which slugs
 * made it in and why it stopped. Returning the reason lets the caller record
 * "nothing matched" instead of "nothing happened".
 */
export function selectTopics(query, topics, options = {}) {
  const topN = Number(options.topN ?? 3)
  const budget = Number(options.budget ?? 400)
  if (topN <= 0 || budget <= 0) return { block: '', picks: [], reason: 'disabled' }
  if (isTrivialPrompt(query)) return { block: '', picks: [], reason: 'trivial' }
  const ranked = rankTopics(query, topics, topN, { scorer: options.scorer, alpha: options.alpha })
  if (!ranked.length) return { block: '', picks: [], reason: 'no-match' }
  const header = RECALL_HEADER
  const wantSlices = options.slices !== false
  const sliceChars = Number(options.sliceChars ?? 120)
  // 只给最靠前的几篇配片段：预算有限，宁可多留几个指针，也别让一篇吃光。
  const sliceTopN = Math.max(0, Number(options.sliceTopN ?? 2))
  const lines = []
  const picks = []
  const slices = []
  let used = header.length + 1
  let rank = 0
  for (const { topic } of ranked) {
    const line = `- ${topic.slug}｜${String(topic.summary ?? '').replace(/\s+/g, ' ').slice(0, 30)}`
    if (used + line.length + 1 > budget) break
    lines.push(line)
    picks.push(topic.slug)
    used += line.length + 1
    if (!wantSlices || rank >= sliceTopN) {
      rank += 1
      continue
    }
    rank += 1
    // 片段紧随其后：多花的字符换来"不必开文件"，预算不够就只留指针。
    const slice = sliceFor(query, topic, { chars: sliceChars })
    if (!slice) continue
    const sliceLine = `  · ${slice.text.replace(/\s+/g, ' ')}`
    if (used + sliceLine.length + 1 > budget) continue
    lines.push(sliceLine)
    slices.push({ slug: topic.slug, chars: slice.text.length })
    used += sliceLine.length + 1
  }
  if (!lines.length) return { block: '', picks: [], reason: 'over-budget' }
  return { block: `${header}\n${lines.join('\n')}`, picks, slices, reason: 'matched' }
}

/** The header every injected block starts with; also the marker we strip by. */
export const RECALL_HEADER = '可能相关的主题（需要细节再按 slug 读 topics/<slug>.md）：'

/**
 * Remove blocks injected on earlier turns.
 *
 * The Host persists the messages a pre-step returns, so an injected block becomes
 * part of the user's own message and stays in the history — the client shows it in
 * their bubble, and every turn's block would pile up. Keeping only the newest block
 * fixes both the clutter and the token cost.
 */
export function stripStaleRecall(messages) {
  if (!Array.isArray(messages)) return messages
  return messages.map((message) => {
    if (!message || message.role !== 'user') return message
    const content = message.content
    if (typeof content === 'string') {
      const at = content.indexOf(`\n\n${RECALL_HEADER}`)
      return at < 0 ? message : { ...message, content: content.slice(0, at) }
    }
    if (Array.isArray(content)) {
      const index = content.findIndex((part) => part?.type === 'text' && String(part.text ?? '').startsWith(RECALL_HEADER))
      if (index < 0) return message
      return { ...message, content: content.filter((_, position) => position !== index) }
    }
    return message
  })
}

/** A short block listing the best candidates, or '' when nothing fits the budget. */
export function buildRecallBlock(query, topics, options = {}) {
  return selectTopics(query, topics, options).block
}

/**
 * Append the recall block to the last user message of a step's messages.
 *
 * Pure on purpose: the Host hands us `UserMessage` objects marked readonly, so
 * mutating `content` in place is a bet that the object happens to be mutable.
 * We build new messages and let the caller return a new pre-step decision.
 */
export function injectRecall(messages, block) {
  if (!block || !Array.isArray(messages)) return { messages, injected: false, chars: 0, reason: 'no-messages' }
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (!message || message.role !== 'user') continue
    const content = message.content
    const next = [...messages]
    if (typeof content === 'string') {
      if (content.includes(block)) return { messages, injected: false, chars: 0, reason: 'already-present' }
      next[index] = { ...message, content: `${content}\n\n${block}` }
      return { messages: next, injected: true, chars: block.length, reason: 'injected' }
    }
    if (Array.isArray(content)) {
      if (content.some((part) => part && part.type === 'text' && part.text === block)) {
        return { messages, injected: false, chars: 0, reason: 'already-present' }
      }
      next[index] = { ...message, content: [...content, { type: 'text', text: block }] }
      return { messages: next, injected: true, chars: block.length, reason: 'injected' }
    }
    return { messages, injected: false, chars: 0, reason: 'unsupported-content' }
  }
  return { messages, injected: false, chars: 0, reason: 'no-user-message' }
}
