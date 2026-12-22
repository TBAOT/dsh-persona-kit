/**
 * dsh-persona-kit — per-turn review (Host half).
 *
 * After a turn settles, one model call replays a digest of the conversation
 * together with the persona's current memory, and returns a structured list of
 * memory edits. Edits go through the same storage rules as the `memory` tool:
 * hard character limits, duplicate rejection, secret screening. Every applied
 * batch is recorded in an audit log so a bad automatic write can be traced and
 * undone.
 *
 * The review never blocks a reply and never rewrites the running prompt: the
 * frozen snapshot belongs to the session that opened before the write.
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { appendFile, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  DEFAULT_LIMITS,
  applyOperations,
  applyRethink,
  evictCandidates,
  personaDir,
  readEntries,
  readMetaSync,
  refreshMeta,
  staleEntries,
  withPersonaLock,
  resolveDshHome,
  sanitizeId,
  usage,
  similarity,
  writeEntries,
} from './store.js'
import { limitsForPersona, readIndex, resolvePersonaForCwd } from './roster.js'
import { storeEvictedTexts } from './evict.js'
import { isReadOnly, readPolicySync } from './policy.js'
import { TOPIC_MAX_CHARS, isTopicExpired, listTopicsCached, renderTopicIndex, writeTopic, writeTopicManifest } from './topics.js'
import { isTrivialPrompt, recallSummary } from './recall.js'

export const name = 'persona-review'
export const inject = ['llm']

const MAX_DIGEST_CHARS = 6000
const MAX_OPS = 5
/** 提示里给模型看的单条上限（真实上限以 policy.entryMaxChars 为准）。 */
const MAX_ENTRY_HINT = 120
/** 本会话已经写进去的条目（提示里用来防重复写同一件事）。 */
const writtenBySession = new Map()

export const REVIEW_SYSTEM_PROMPT = [
  '你是长期记忆整理器。**先宽后严**：先把这一轮里所有值得跨会话记住的事实抽出来（facts），',
  '再决定每条要不要落库、落到哪一层（ops）。',
  '只输出 JSON，不要解释、不要 Markdown 代码块。',
  '格式：{"facts":[{"text":"…","kind":"preference|environment|decision|lesson|episode","when":"YYYY-MM-DD 或空","why":"一句话"}],',
  '"ops":[{"from":0,"target":"user|memory|topic","action":"add|patch|remove","content":"…","old_text":"…","topic":"slug","summary":"…","supersedes":"<hash>"}],',
  '"why":"本轮不写任何东西时的理由"}',
  '',
  '# 抽取（宽：宁滥勿缺）',
  '- 两侧都抽：用户说的事实/偏好/计划/忌讳；我给出的结论、方案、约定、踩过的坑。',
  '- 提问里附带的事实也要抽：「我种的番茄熟了，有什么伴生植物建议」→ 同时抽「用户种番茄」。',
  '- 相对时间必须锚定：把「上周/上次/昨天/前几天」换算成具体日期再写（Observation Date 见下文）。',
  '- 不抽：纯寒暄（嗯/好/谢谢/继续）、能从代码或文件直接查回来的、密钥与令牌、一次性进度播报。',
  '- 拿不准就抽：漏记比多记更贵，去重由下游负责。',
  '',
  '# 落库（严：三问都过才进常驻）',
  '- ① 下个会话它会改变我的判断吗？② 它是可泛化的判据，而不是一次事件？③ 它不能从代码/文件/历史对话查回来？',
  '- ③ 的可操作版本：凡是「我们把某功能改成了 X」「某版本加了 Y」「我写了个脚本 Z」这类内容，',
  '  CHANGELOG 与 docs 里都查得到，**一律不进常驻**——要么写 topic，要么不写。常驻只收「下次遇到同类情形该怎么判断」。',
  '- 反例（这些都进 topic 或干脆不写）：版本号与功能清单、测试条数、本次排查过程、某文件路径与命令用法。',
  '- 三问全过 → user（对方是谁/偏好/沟通方式/忌讳）或 memory（环境事实/项目约定/教训/已完成的事）。',
  '- 只是过程、命令、清单、项目背景、一次性细节 → topic（slug + summary，summary 要含具体名词、便于检索；',
  '  另给 keywords：2–5 个用户真会用来搜的词，逗号分隔）。',
  '- 与已有条目重复或只是补充 → patch；口径变了（时间/数字/规则/偏好）→ add 带 supersedes:<那条的 hash>。',
  '- 每条 op 必须带 from=<facts 的序号>，不许凭空写。',
  '- 写 user/memory 的 add/patch 必须再给两个字段：`why`（这条为什么成立，≤40 字）与 `apply`（什么情形下该按它做，≤40 字）。',
  '  它们存进 meta，不占正文配额；缺了这两项，这条记忆以后没人知道为什么存在。',
  '- 同时给 `importance`（1–5）：5 = 少了它会重复犯错或违反对方偏好；3 = 一般环境事实；1 = 可有可无。',
  '  整理轮会优先保留 4–5 分、优先压缩 1–2 分，所以别一律填 3。',
  '- 单条 content ≤ ${MAX_ENTRY_HINT} 字：超了就拆成两条，或整条改走 topic。',
  '- 同一件事已经出现在「本会话已写入」里 → 不要再写。',
  '- 现有主题里已有同主题（见「现有主题」）→ 用 patch 补进那一篇，不要新开。',
  '- 没有值得落库的：ops 留空，并在 why 里写清理由；没有值得记的事实：facts 与 ops 都空。',
].join('\n')

function textOfContent(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((block) => {
      if (!block || typeof block !== 'object') return ''
      if (block.type === 'text' && typeof block.text === 'string') return block.text
      return ''
    })
    .filter(Boolean)
    .join('\n')
}

/**
 * Rebuild a digest from the durable session log.
 *
 * Events carry their payload under `data` (`{type:'user/message', data:{content}}`),
 * which is the shape the session file uses; the live buffer path accepts both.
 */
/**
 * The audit log is append-only and would grow forever; past this size it is
 * renamed to `log.jsonl.1` (one previous generation kept) before the next write.
 */
export const LOG_ROTATE_BYTES = 256 * 1024

export function needsRotation(size) {
  return Number(size) >= LOG_ROTATE_BYTES
}

/** Escape control characters, drop trailing commas and close what the model left open. */
export function repairJson(text) {
  const source = String(text ?? '')
  let out = ''
  let inString = false
  let escaped = false
  for (let index = 0; index < source.length; index += 1) {
    const ch = source[index]
    if (inString) {
      if (escaped) { out += ch; escaped = false; continue }
      if (ch === '\\') { out += ch; escaped = true; continue }
      if (ch === '"') { inString = false; out += ch; continue }
      if (ch === '\n') { out += '\\n'; continue }
      if (ch === '\r') { out += '\\r'; continue }
      if (ch === '\t') { out += '\\t'; continue }
      if (ch.charCodeAt(0) < 0x20) { out += `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`; continue }
      out += ch
      continue
    }
    if (ch === '"') { inString = true; out += ch; continue }
    out += ch
  }
  if (inString) out += '"'
  out = out.replace(/,(\s*[}\]])/g, '$1').replace(/,\s*$/, '')
  const stack = []
  let inStr = false
  let esc = false
  for (const ch of out) {
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue }
    if (ch === '"') { inStr = true; continue }
    if (ch === '{' || ch === '[') stack.push(ch)
    else if (ch === '}' || ch === ']') stack.pop()
  }
  while (stack.length) out += stack.pop() === '{' ? '}' : ']'
  return out
}

/** Every balanced `{...}` in the text, including nested ones, so a torn tail can be dropped. */
export function extractOpObjects(text) {
  const source = String(text ?? '')
  const objects = []
  const stack = []
  let inString = false
  let escaped = false
  for (let index = 0; index < source.length; index += 1) {
    const ch = source[index]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') { inString = true; continue }
    if (ch === '{') { stack.push(index); continue }
    if (ch === '}') {
      const start = stack.pop()
      if (start !== undefined) objects.push(source.slice(start, index + 1))
    }
  }
  const looksLikeOp = (value) => value.includes('"target"') && value.includes('"action"')
  const opsLike = objects.filter(looksLikeOp)
  const dropped = stack.length > 0 && looksLikeOp(source.slice(stack[stack.length - 1])) ? 1 : 0
  return { objects: opsLike, dropped }
}
/** Short, stable hash of one memory entry: the join key between an entry and its evidence. */
export function entryHash(text) {
  return createHash('sha1').update(String(text ?? '')).digest('hex').slice(0, 12)
}

function sha12(text) {
  return entryHash(text)
}

async function sizeOf(file) {
  try {
    return (await stat(file)).size
  } catch {
    return 0
  }
}

function messagesFromSession(session) {
  const events = Array.isArray(session?.events) ? session.events : []
  const out = []
  for (const event of events) {
    const type = String(event?.type ?? '')
    const isUser = type === 'user/message'
    const isAssistant = type === 'assistant/message'
    if (!isUser && !isAssistant) continue
    const text = textOfContent(event?.data?.content ?? event?.message?.content)
    if (!text.trim()) continue
    out.push({ role: isUser ? 'user' : 'assistant', text: clip(text, 1500) })
  }
  return out.slice(-12)
}

/**
 * finish 分片里的 reason 常是对象（`{kind:'stop'}`）。直接 `String()` 会写成
 * `"[object Object]"`，那条失败日志等于什么都没说——这里取出真正的值。
 */
export function describeFinish(value) {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'string') return value
  if (typeof value === 'object') {
    const kind = value.kind ?? value.reason ?? value.type ?? value.finishReason
    if (typeof kind === 'string' && kind) return kind
    try {
      return JSON.stringify(value).slice(0, 80)
    } catch {
      return null
    }
  }
  return String(value)
}

function clip(text, limit) {
  const value = String(text ?? '').trim()
  return value.length > limit ? `${value.slice(0, limit)}…` : value
}

/**
 * ISO timestamp with the machine's UTC offset (e.g. 2026-11-05T19:30:00+08:00).
 * Still sortable and parseable, but it reads as local time when a human opens
 * the audit log — a bare `Z` value looked eight hours off in Beijing.
 */
function localIso(date = new Date()) {
  const pad = (value, width = 2) => String(Math.abs(value)).padStart(width, '0')
  const offset = -date.getTimezoneOffset()
  const sign = offset >= 0 ? '+' : '-'
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    `${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`
  )
}

/** Guarded entry: a broken reviewer must never stop DSH from starting. */
export function apply(ctx, config = {}) {
  try {
    return applyInner(ctx, config)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    ctx?.logger?.warn?.(`[dsh-persona-kit] review 插件初始化失败，已停用（不影响 DSH 启动）：${detail}`)
    return { personaId: sanitizeId(config?.personaId ?? 'default'), disabled: true, error: detail }
  }
}

function applyInner(ctx, config = {}) {
  const fallbackPersona = sanitizeId(config.personaId ?? 'default')
  // 一轮最多落几条：默认 5。实测 21% 的轮次顶到这个上限，
  // 所以它可配，并且解析时会记 `capped`，让统计能分清"判断"与"被截断"。
  const maxOps = Math.max(1, Math.min(20, Number(config.maxOps ?? MAX_OPS)))
  const enabled = config.enabled !== false
  const dryRun = config.dryRun === true
  const everyTurns = Math.max(1, Number(config.everyTurns ?? 1))
  const maxTokens = Math.max(256, Number(config.maxTokens ?? 2000))
  const routeThreshold = Number(config.routeThreshold ?? 0.9)
  /** 常驻条目的有效期（天）；0 = 不过期。软期限与「被推翻」是两件事。 */
  const ttlDays = config.ttlDays ?? { memory: 180 }
  const limits = {
    user: Number(config.userLimit ?? DEFAULT_LIMITS.user),
    memory: Number(config.memoryLimit ?? DEFAULT_LIMITS.memory),
  }

  const buffers = new Map()
  const turns = new Map()
  const busy = new Set()
  const persistTimers = new Map()
  /** Closing sequence of the turn being reviewed, stamped onto every audit record. */
  let currentSeq
  /** Turn number reported by `agent/turn-stopping`; the client matches on this first. */
  let currentTurn

  /**
   * The digest lives in memory, but a plugin reload (or any restart) wipes it —
   * and the next turn would then be reviewed with no conversation at all, which
   * showed up as a silent `no-user-message` skip. Mirror the last 12 messages to
   * disk so a fresh instance can pick the turn back up.
   */
  const bufferFile = (sessionId) => path.join(resolveDshHome(), 'storages', 'persona-buffers', `${sanitizeId(sessionId, 'session')}.json`)

  const bufferOf = (sessionId) => {
    if (buffers.has(sessionId)) return buffers.get(sessionId)
    let restored = []
    try {
      const parsed = JSON.parse(readFileSync(bufferFile(sessionId), 'utf8'))
      if (Array.isArray(parsed)) restored = parsed.slice(-12)
    } catch {
      restored = []
    }
    buffers.set(sessionId, restored)
    return restored
  }

  const persistBuffer = (sessionId, buffer) => {
    const existing = persistTimers.get(sessionId)
    if (existing) clearTimeout(existing)
    persistTimers.set(
      sessionId,
      setTimeout(() => {
        persistTimers.delete(sessionId)
        const file = bufferFile(sessionId)
        void mkdir(path.dirname(file), { recursive: true })
          .then(() => writeFile(file, JSON.stringify(buffer.slice(-12)), 'utf8'))
          .catch(() => {})
      }, 200),
    )
  }

  ctx.on('session/event', (session, event) => {
    if (!enabled) return
    const sessionId = session?.id
    if (!sessionId) return
    const type = String(event?.type ?? '')
    // 压缩产生的那份摘要，本身就是"这轮长对话讲了什么"——写进主题库，比我们自己再总结一次便宜。
    // 事件形状见 DSH 的 SessionEventMap['compaction/summary']：{compactionId, summary: ContentBlock[], shadowedTokenCount, …}
    if (type === 'compaction/summary') {
      // 节流在这里同步做：写入是异步的，两次压缩事件可能前后脚到达。
      const lastAt = compactionTried.get(sessionId) ?? 0
      if (Date.now() - lastAt < 60 * 60 * 1000) return
      compactionTried.set(sessionId, Date.now())
      void recordCompactionSummary(session, event?.data ?? event).catch(() => {})
      return
    }
    let role = ''
    if (/user/i.test(type)) role = 'user'
    else if (/assistant/i.test(type)) role = 'assistant'
    if (!role) return
    const payload = event?.data ?? event
    const text = textOfContent(payload?.content ?? payload?.message?.content ?? event?.message?.content ?? event?.text)
    if (!text.trim()) return
    const buffer = bufferOf(sessionId)
    buffer.push({ role, text: clip(text, 1500) })
    while (buffer.length > 12) buffer.shift()
    persistBuffer(sessionId, buffer)
  })

  const resolveModel = () => {
    if (config.provider && config.model) {
      return { provider: String(config.provider), model: String(config.model) }
    }
    try {
      const defaults = typeof ctx.get === 'function' ? ctx.get('agentDefaultModel') : undefined
      const selection = defaults?.currentSelection?.()
      if (selection?.provider && selection?.model) {
        return { provider: selection.provider, model: selection.model }
      }
    } catch {
      /* fall through */
    }
    return undefined
  }

  /** Same rule as the memory plugin: the session's workspace picks the persona. */
  /**
   * Which persona owns this turn.
   *
   * `via` is the point of this object: `cwd` means the workspace decided it, `pool`
   * means the workspace exists but nobody claimed it (writing to the shared pool is
   * intended there), while `no-cwd`/`index-error` mean we simply do not know — and in
   * those two cases the caller must not guess, because guessing is how one persona's
   * turn ends up in another persona's memory.
   */
  const resolvePersona = async (agent) => {
    const cwd = agent?.session?.header?.cwd
    if (typeof cwd === 'string' && cwd) {
      try {
        const index = await readIndex(process.env)
        const persona = resolvePersonaForCwd(index, cwd)
        if (persona) return { id: persona.id, via: 'cwd', cwd }
        return { id: fallbackPersona, via: 'pool', cwd }
      } catch (error) {
        ctx.logger?.warn?.(`[dsh-persona-kit] 读取角色清单失败，本轮不写记忆：${String(error)}`)
        return { id: fallbackPersona, via: 'index-error', cwd }
      }
    }
    return { id: fallbackPersona, via: 'no-cwd' }
  }

  const buildPrompt = async (buffer, persona, activeLimits, sessionId = '') => {
    const [user, memory] = await Promise.all([readEntries(persona, 'user'), readEntries(persona, 'memory')])
    const conversation = buffer
      .map((entry) => `${entry.role === 'user' ? '用户' : '助手'}：${entry.text}`)
      .join('\n')
    const userUsage = usage(user, activeLimits.user)
    const memoryUsage = usage(memory, activeLimits.memory)
    const tight = []
    if (userUsage.percent >= 85) tight.push(`user 记忆已用 ${userUsage.percent}%`)
    if (memoryUsage.percent >= 85) tight.push(`memory 记忆已用 ${memoryUsage.percent}%`)
    // Observation Date：观察日期是唯一的时间锚，相对时间必须靠它换算（mem0 的做法）。
    const observedAt = new Date().toISOString().slice(0, 10)
    // 现有主题索引：不给它，模型就是盲写，必然造重复主题（今天的真实事故）。
    const topicIndex = renderTopicIndex(
      listTopicsCached(persona).filter((topic) => !isTopicExpired(topic, 90)),
      1200,
      { omittedHint: (omitted) => `（另有 ${omitted} 篇未列出；不要凭猜测新开主题，拿不准就写进已列出的那篇）` },
    )
    const written = writtenBySession.get(sessionId) ?? []
    return [
      `对话发生日期（Observation Date）：${observedAt}。相对时间（昨天/上周/上次/前几天）请先换算成具体日期再写。`,
      '',
      `当前 user 记忆（${userUsage.used}/${activeLimits.user}）：`,
      user.length ? user.map((entry) => `- [${entryHash(entry)}] ${entry}`).join('\n') : '(空)',
      '',
      `当前 memory 记忆（${memoryUsage.used}/${activeLimits.memory}）：`,
      memory.length ? memory.map((entry) => `- [${entryHash(entry)}] ${entry}`).join('\n') : '(空)',
      '',
      '现有主题（写新主题前先看这里；同主题就用 patch 补，不要新开）：',
      topicIndex || '(还没有主题)',
      '',
      '本会话已写入（不要重复写；只是补充就用 patch）：',
      written.length ? written.slice(-15).map((line) => `- ${line}`).join('\n') : '(还没有)',
      '',
      '新事实与某条旧条目矛盾时（同一件事被改了口径：时间、数字、规则、偏好变了），',
      '不要另外 add 一条让它和旧的并存；用 add 时带 "supersedes": "<那条的 12 位 hash>"，',
      '系统会把旧条目标为失效并把新事实放在同一位置。只是补充细节、不矛盾，就不要填 supersedes。',
      '',
      ...(tight.length
        ? [
            `空间提醒：${tight.join('，')}。这一次请优先用 patch 合并、压缩已有条目；`,
            '细节类内容（步骤、排查、项目背景）一律写 topic，不要 add 到 memory。',
            '常驻 ≥90% 时系统会把最久没被处理的一条**无损移出**到主题（原文保留、可搬回），所以不必为了避免"被拒"而不敢 add；但要珍惜常驻位置，能被 topic 承载的就不放常驻。',
            '',
          ]
        : []),
      '本次对话摘要：',
      clip(conversation, MAX_DIGEST_CHARS) || '(空)',
      '',
      '输出 JSON（先 facts 后 ops；每条 op 带 from=<facts 序号>）。',
    ].join('\n')
  }

  const collect = async (stream) => {
    let text = ''
    let finishReason = ''
    let usage = null
    for await (const chunk of stream) {
      if (!chunk || typeof chunk !== 'object') continue
      if (chunk.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
      else if (chunk.type === 'text' && typeof chunk.text === 'string') text += chunk.text
      else if (chunk.type === 'usage' && chunk.usage) usage = chunk.usage
      if (chunk.type === 'finish') {
        // Keep the raw value: the Host sends a FinishReason object ({kind}), and
        // stringifying it here would erase the only signal that tells us the
        // output was cut off.
        finishReason = chunk.reason ?? chunk.finishReason ?? chunk.stopReason ?? ''
        break
      }
    }
    return { text, finishReason, usage }
  }

  /**
   * Parse the model's op list in three passes, because a single truncated byte
   * used to throw the whole turn away:
   *   1. strict JSON
   *   2. repaired JSON (escaped control chars, no trailing commas, closed brackets)
   *   3. salvage: keep every complete `{...}` that parses on its own, drop the torn tail
   */
  const parseOps = (raw, options = {}) => {
    const cleaned = String(raw ?? '')
      .replace(/^\s*```(?:json)?/i, '')
      .replace(/```\s*$/, '')
      .trim()
    if (!cleaned) return { ops: [], salvaged: 0, dropped: 0 }

    const start = cleaned.indexOf('{')
    if (start < 0) return { ops: [], salvaged: 0, dropped: 0, failed: true, error: '输出里没有 JSON 对象' }
    const end = cleaned.lastIndexOf('}')
    const slice = cleaned.slice(start, end > start ? end + 1 : cleaned.length)

    /**
     * 取 op 列表并**说明有没有被上限截断**。
     * 以前只 `slice(0, MAX_OPS)` 静默丢尾巴——统计里就分不清
     * "模型判断这些不值得写" 与 "想写但被 5 条上限截了"。
     */
    const pick = (value) => {
      const list = Array.isArray(value?.ops) ? value.ops : Array.isArray(value) ? value : []
      const kept = list.slice(0, maxOps)
      const overflow = list.slice(maxOps)
      // 日志只留前 3 条的前 60 字（够判断"截掉的是判据还是细节"）；
      // 但整条 op 要带走：写入阶段会把它们改道写进主题，一条都不能丢。
      const dropped = overflow.slice(0, 3).map((op) => ({
        target: String(op?.target ?? 'memory'),
        preview: String(op?.content ?? '').replace(/\s+/g, ' ').slice(0, 60),
      }))
      return { ops: kept, capped: list.length > maxOps, offered: list.length, droppedOps: dropped, droppedFull: overflow }
    }
    /** 宽抽取阶段的产物：facts 与"为什么不写"的理由，只用于日志与校验，不直接落盘。 */
    const side = (value) => ({
      facts: Array.isArray(value?.facts) ? value.facts.slice(0, 30) : [],
      why: typeof value?.why === 'string' ? value.why.slice(0, 240) : '',
    })

    if (!options.truncated) {
      try {
        const value = JSON.parse(slice)
        return { ...pick(value), ...side(value), salvaged: 0, dropped: 0 }
      } catch {
        /* fall through */
      }
    }

    const repaired = options.truncated ? '' : repairJson(slice)
    if (repaired) {
      try {
        const value = JSON.parse(repaired)
        return { ...pick(value), ...side(value), salvaged: 0, dropped: 0, repaired: true }
      } catch {
        /* fall through */
      }
    }

    const { objects, dropped } = extractOpObjects(slice)
    const ops = []
    let torn = dropped
    for (const text of objects) {
      try {
        const one = JSON.parse(text)
        if (one && typeof one === 'object' && one.target && one.action) ops.push(one)
        else torn += 1
      } catch {
        torn += 1
      }
    }
    if (ops.length) return { ops: ops.slice(0, maxOps), capped: ops.length > maxOps, offered: ops.length, droppedOps: [], salvaged: ops.length, dropped: torn }
    return { ops: [], salvaged: 0, dropped: torn, failed: true, error: '输出不是合法 JSON，且没有可抢救的完整 op' }
  }

  /** Status vocabulary: what happened, not just "did the run throw". */
  const statusOf = (record) => {
    if (record.status) return record.status
    if (record.reason === 'no-model') return 'skipped'
    if (record.reason === 'parse-failed' || record.reason === 'error') return 'failed'
    if (record.note === 'no-user-message') return 'skipped'
  if (record.note === 'trivial-turn') return 'skipped'
    if (record.note === 'no-ops') return 'no-change'
    if (record.dryRun) return 'dry-run'
    const applied = Array.isArray(record.applied) ? record.applied.length : 0
    const rejected = Array.isArray(record.rejected) ? record.rejected.length : 0
    if (applied && rejected) return 'partial'
    if (applied) return 'written'
    if (rejected) return 'rejected'
    return 'ok'
  }

  const audit = async (record, persona) => {
    const dir = path.join(personaDir(persona), 'review')
    await mkdir(dir, { recursive: true })
    const file = path.join(dir, 'log.jsonl')
    if (needsRotation(await sizeOf(file))) await rename(file, `${file}.1`).catch(() => {})
    const entry = { ...record, status: statusOf(record) }
    if (typeof currentTurn === 'number') entry.turn = currentTurn
    if (typeof currentSeq === 'number') entry.seq = currentSeq
    await appendFile(file, `${JSON.stringify(entry)}\n`, 'utf8')
  }

  /**
   * A turn is reviewed at most once. Hook replays and plugin reloads can re-emit
   * `turn-stopping` for the same turn; without this the same facts would be
   * written twice.
   */
  const turnAlreadyApplied = async (sessionId, turn, persona) => {
    if (!Number.isFinite(turn)) return false
    let text = ''
    try {
      text = await readFile(path.join(personaDir(persona), 'review', 'log.jsonl'), 'utf8')
    } catch {
      return false
    }
    for (const line of text.split(/\r?\n/)) {
      if (!line) continue
      let record
      try {
        record = JSON.parse(line)
      } catch {
        continue
      }
      if (record.sessionId !== sessionId || record.turn !== turn) continue
      if (Array.isArray(record.applied) && record.applied.length) return true
    }
    return false
  }

  /**
   * Evidence journal: every write records which turn produced which entry hash,
   * so a line in `memory.md` can always be traced back to the conversation that
   * put it there (the "derived data must point at its source" rule).
   */
  const appendEvidence = async (persona, entry) => {
    const dir = path.join(personaDir(persona), 'review')
    await mkdir(dir, { recursive: true })
    await appendFile(path.join(dir, 'evidence.jsonl'), `${JSON.stringify(entry)}\n`, 'utf8')
  }

  /** Every review writes one metric line, including failures — silence is the bug we just fixed. */
  const writeMetric = async (persona, entry) => {
    try {
      const dir = path.join(personaDir(persona), 'review')
      await mkdir(dir, { recursive: true })
      await appendFile(path.join(dir, 'metrics.jsonl'), `${JSON.stringify(entry)}
`, 'utf8')
    } catch {
      /* metrics must never break a review */
    }
  }

  /**
   * The recall record belonging to this turn.
   *
   * A stale record (a turn whose pre-step never ran, e.g. a subagent) must not
   * be reported as if this turn had recalled nothing — that is the same silent
   * zero that hid a dead path for nine versions. Mismatches say `unknown`.
   */
  const recallForTurn = (turn) => {
    const exact = Number.isFinite(turn) ? recallSummary(turn) : recallSummary()
    if (exact && (exact.turn === turn || exact.turn === null)) return exact
    // The next turn's pre-step can win the race against this review (seen live):
    // accept the neighbouring turn and say which one, instead of a bare unknown.
    if (Number.isFinite(turn)) {
      for (const offset of [1, -1]) {
        const near = recallSummary(turn + offset)
        if (near && near.turn === turn + offset && near.outcome !== 'disabled') return { ...near, matchedOffset: offset }
      }
    }
    return { outcome: 'unknown', chars: 0, topics: [], ms: 0, turn: exact?.turn ?? null, error: null }
  }
  /**
   * Consolidation pass — the only place allowed to rewrite a whole tier.
   *
   * Letta keeps `memory_rethink` out of the chat tool set and hands it to the
   * sleep-time agent, so a conversation can edit precisely while a background pass
   * does the sweeping. This mirrors that: it runs after the review, only when a tier
   * is genuinely tight, at most once per cooldown, and a failed rewrite changes
   * nothing.
   */
  const consolidateEnabled = config.consolidate !== false
  const consolidateThreshold = Number(config.consolidateThreshold ?? 0.9)
  const consolidateCooldownMs = Math.max(0, Number(config.consolidateCooldownMs ?? 30 * 60 * 1000))
  /** 超过这么多天没被处理过的常驻条目，整理轮会把它们摆到模型面前（0 = 关闭）。 */
  const staleDays = Math.max(0, Number(config.staleDays ?? 90))
  const consolidateAgeHint = Math.max(0, Number(config.consolidateAgeHint ?? 8))
  const consolidateTried = new Map()

  const CONSOLIDATE_PROMPT = [
    '你在整理一份常驻记忆：它会整段进入系统提示词，所以很贵。',
    '把它重写成更少、更干净的条目：一条一个事实，每条不超过 120 字，用一句话写结论或判据。',
    '规则：',
    '- 可以合并同义条目、删掉已被新事实推翻的旧条目；',
    '- 不许新增原条目里没有的事实，也不许把过程、命令、对照数据塞进来（那些属于 topic）；',
    '- 每行前面标了 `[重要N]`：**4–5 分的条目必须留下**（它们少了会重复犯错），优先压缩 1–2 分的；',
    '- 条数不得少于原来的三分之二。',
    '只输出 JSON：{"entries":["条目一","条目二"]}，不要解释。',
  ].join('\n')

  const maybeConsolidate = async (persona, model, activeLimits, signal, turn) => {
    if (!consolidateEnabled || dryRun || !model) return
    if (Date.now() - (consolidateTried.get(persona) ?? 0) < consolidateCooldownMs) return
    consolidateTried.set(persona, Date.now())
    const { policy } = readPolicySync(persona)
    for (const target of ['memory', 'user']) {
      if (isReadOnly(policy, target)) continue
      const limit = Number(activeLimits?.[target] ?? limits[target])
      const entries = await readEntries(persona, target)
      if (!entries.length) continue
      const size = usage(entries, limit)
      if (size.used < limit * consolidateThreshold) continue
      let text = ''
      let finishReason = ''
      /** 分片类型计数：失败时能看出"一条 text 都没收到"还是"收到了但解析不动"。 */
      const chunkTypes = {}
      // 整理轮要按重要性决定"先压谁"：把 meta 读出来，给每条标上 [重要N]。
      const meta = readMetaSync(persona)
      // 陈旧度：整理轮只知道"满了"，不知道"哪条早就没人用了"。把最久没处理的几条摆出来，
      // 让它有依据地合并/删除；用户画像档不参与（偏好停用不等于失效）。
      const stale = staleDays > 0
        ? staleEntries(entries, readMetaSync(persona), { days: staleDays, limit: consolidateAgeHint, targets: ['memory'] })
        : []
      const staleHint = stale.length
        ? `\n\n最久没被处理过的条目（按天数降序，请优先考虑合并或删除；删除前先把内容写进 topic）：\n${stale
            .map((item) => `- [${item.hash}] ${item.age} 天未动：${item.preview}`)
            .join('\n')}`
        : ''

      /**
       * 一次整理调用：把一批条目交给模型重写，返回它给出的条目行。
       * 分片类型与 finish 原因都回传，失败时能说明白到底是哪种失败。
       */
      const rewriteBatch = async (subset, { withStale, maxTokens: budget, hint = '' }) => {
        let batchText = ''
        let batchFinish = ''
        const seen = {}
        try {
          for await (const chunk of ctx.llm.stream({
            provider: model.provider,
            model: model.model,
            // 预算要同时养"思考"和"输出"：DeepSeek 这类模型会把预算先花在推理上，
            // 12-02 15:37 那次 5400 token 全烧在思考里，一个字都没输出（finish: max-tokens）。
            // 所以按条数给足，并且上限拉到 32000；重试时可以显式指定更大的预算。
            maxTokens: budget ?? Math.min(32000, 6000 + subset.length * 300),
            messages: [
              { role: 'system', content: [{ type: 'text', text: CONSOLIDATE_PROMPT }] },
              {
                role: 'user',
                content: [
                  {
                    type: 'text',
                    // 每条前面标 [重要N]：整理轮据此决定"先压谁"，别把 5 分的判据当陈旧内容删掉。
                    text: `${subset
                      .map((entry, index) => {
                        const record = meta.entries?.[entryHash(entry)]
                        const weight = Number.isFinite(record?.importance) ? `[重要${record.importance}] ` : ''
                        return `${index + 1}. ${weight}${entry}`
                      })
                      .join('\n')}${withStale ? staleHint : ''}${hint ? `\n\n${hint}` : ''}`,
                  },
                ],
              },
            ],
            signal,
          })) {
            const type = String(chunk?.type ?? 'unknown')
            seen[type] = (seen[type] ?? 0) + 1
            if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') batchText += chunk.text
            else if (chunk?.type === 'text' && typeof chunk.text === 'string') batchText += chunk.text
            else if (chunk?.type === 'finish') batchFinish = chunk.reason ?? chunk.finishReason ?? ''
          }
        } catch (error) {
          return { ok: false, reason: 'llm', detail: String(error?.message ?? error), seen, finish: null, text: '' }
        }

        const start = batchText.indexOf('{')
        const end = batchText.lastIndexOf('}')
        let lines = []
        try {
          lines = JSON.parse(batchText.slice(start, end + 1)).entries ?? []
        } catch {
          lines = []
        }
        if (!Array.isArray(lines) || !lines.length) {
          return {
            ok: false,
            reason: batchText ? 'unparsable' : 'empty-output',
            detail: null,
            seen,
            finish: describeFinish(batchFinish),
            text: batchText,
          }
        }
        return { ok: true, lines, seen, finish: describeFinish(batchFinish), text: batchText }
      }

      // 条目多的时候**分批整理**：一次性重写 60+ 条，模型常常直接不吐字或吐半截
      // （2026-12-02 实证：15:12 empty-output；15:16 只吐了 1923 字就被截断）。
      // 每批 20 条：即使 provider 把输出 clamp 到 ~2048 token，也留得下完整 JSON。
      const BATCH_SIZE = 20
      const batches = entries.length > 25 ? Array.from({ length: Math.ceil(entries.length / BATCH_SIZE) }, (_, index) => entries.slice(index * BATCH_SIZE, (index + 1) * BATCH_SIZE)) : [entries]

      /**
       * 整理一批；被截断/解析失败时**对半再拆**重试（最多两层）。
       * 这比"整轮放弃"稳：某一批输出超长，不代表其他批也不行。
       */
      const consolidateSlice = async (subset, depth = 0) => {
        const baseBudget = Math.min(32000, 6000 + subset.length * 300)
        let result = await rewriteBatch(subset, { withStale: batches.length === 1 && depth === 0, maxTokens: baseBudget })
        for (const [type, count] of Object.entries(result.seen ?? {})) chunkTypes[type] = (chunkTypes[type] ?? 0) + count

        // 预算被"思考"吃光（finish=max-tokens 且一个字都没有）：先**加倍预算再试**，
        // 而不是急着拆批——拆批只是让输出变短，救不了"推理把预算烧完"这种情况。
        if (!result.ok && result.finish === 'max-tokens' && !String(result.text ?? '').length) {
          result = await rewriteBatch(subset, {
            withStale: batches.length === 1 && depth === 0,
            hint: '注意：上一次的输出预算被思考耗尽，一个字都没写出来。这次请直接给出结论，只输出 JSON。',
            // 真的把预算翻倍（之前只加了提示，预算还是原样，等于白试一次）。
            maxTokens: Math.min(32000, Math.max(16000, baseBudget * 2)),
          })
          for (const [type, count] of Object.entries(result.seen ?? {})) chunkTypes[type] = (chunkTypes[type] ?? 0) + count
        }

        if (result.ok) return { ok: true, lines: result.lines, size: subset.length, split: depth > 0 }
        const retriable = (result.finish === 'length' || result.reason === 'unparsable') && subset.length > 8 && depth < 2
        if (!retriable) return { ok: false, ...result, size: subset.length }
        const mid = Math.ceil(subset.length / 2)
        const left = await consolidateSlice(subset.slice(0, mid), depth + 1)
        if (!left.ok) return left
        const right = await consolidateSlice(subset.slice(mid), depth + 1)
        if (!right.ok) return right
        return { ok: true, lines: [...left.lines, ...right.lines], size: subset.length, split: true }
      }

      const collected = []
      let failed = null
      for (const [index, batch] of batches.entries()) {
        const result = await consolidateSlice(batch)
        if (!result.ok) {
          failed = { ...result, batch: index + 1, of: batches.length, size: batch.length }
          break
        }
        collected.push(...result.lines)
        if (batches.length > 1) {
          await writeMetric(persona, {
            at: localIso(), turn: turn ?? null, kind: 'consolidate', target, status: 'batch',
            batch: index + 1, of: batches.length, size: batch.length, lines: result.lines.length,
            split: result.split || undefined,
          })
        }
      }

      if (failed) {
        await writeMetric(persona, {
          at: localIso(), turn: turn ?? null, kind: 'consolidate', target, status: 'failed',
          reason: failed.reason,
          detail: failed.detail ?? undefined,
          // finish 原因可能是对象（{kind:'stop'}），直接 String() 会变成 "[object Object]"。
          finishReason: failed.finish,
          chars: String(failed.text ?? '').length,
          chunkTypes: Object.keys(chunkTypes).length ? chunkTypes : undefined,
          batch: failed.batch,
          of: failed.of,
          size: failed.size,
          entries: entries.length,
          maxTokens: Math.min(8000, 1200 + failed.size * 120),
          raw: clip(failed.text ?? '', 400),
        })
        continue
      }
      const lines = collected
      text = collected.join('\n')
      const next = applyRethink(entries, lines.join('\n'), limit, { entryMaxChars: policy.entryMaxChars })

      // 代码级兜底：4–5 分的条目**不许被整理掉**。
      // 实测（2026-12-02 18:44）提示词里写了"必须留下"，仍丢了 1/12；这里把消失的高分条目原样放回，
      // 再用"优先压低分条目"的方式腾出空间，而不是整轮否决。
      let keptBack = 0
      if (next.ok) {
        const critical = entries.filter((entry) => Number(meta.entries?.[entryHash(entry)]?.importance) >= 4)
        const missing = critical.filter(
          (entry) => !next.entries.some((item) => item === entry || similarity(item, entry) >= 0.5),
        )
        if (missing.length) {
          const merged = [...next.entries, ...missing]
          // 超上限时，从**非保护条目**里按"重要性最低"往外挪，挪出去的正文进主题（不丢事实）。
          const overflowing = []
          while (usage(merged, limit).used > limit) {
            let victim = -1
            let score = Number.POSITIVE_INFINITY
            for (let index = 0; index < merged.length; index += 1) {
              const item = merged[index]
              if (missing.includes(item)) continue
              const weight = Number(meta.entries?.[entryHash(item)]?.importance)
              const rank = Number.isFinite(weight) ? weight : 3
              if (rank < score) {
                score = rank
                victim = index
              }
            }
            if (victim < 0) break
            overflowing.push(merged.splice(victim, 1)[0])
          }
          next.entries = merged
          next.usage = usage(merged, limit)
          keptBack = missing.length
          if (overflowing.length) {
            for (const text of overflowing) {
              await writeTopic(persona, {
                slug: `整理改道-${localIso().slice(0, 10)}`,
                summary: '整理轮为保住高分条目而移出的正文',
                keywords: '整理,改道',
                content: text,
              }).catch(() => {})
            }
            await writeTopicManifest(persona).catch(() => {})
          }
        }
      }
      if (!next.ok) {
        await writeMetric(persona, { at: localIso(), turn: turn ?? null, kind: 'consolidate', target, status: 'rejected', error: next.error })
        continue
      }
      const trash = path.join(resolveDshHome(), 'trash')
      await mkdir(trash, { recursive: true }).catch(() => {})
      await writeFile(path.join(trash, `${localIso().slice(0, 10)}-${persona}-${target}-${size.used}chars.md`), `${entries.join('\n§\n')}\n`, 'utf8').catch(() => {})
      await writeEntries(persona, target, next.entries)
      // 整理轮"保留"的条目算作被处理过：陈旧度要能反映"模型看过并留下了它"。
      const beforeHashes = new Set(entries.map((entry) => entryHash(entry)))
      const touched = new Set(next.entries.map((entry) => entryHash(entry)).filter((hash) => beforeHashes.has(hash)))
      await refreshMeta(persona, { at: localIso(), turn, ttlDays, touched, origin: { kind: 'consolidate' } }).catch(() => {})
      const after = usage(next.entries, limit)
      await writeMetric(persona, {
        at: localIso(), turn: turn ?? null, kind: 'consolidate', target, status: 'written', keptBack: keptBack || undefined,
        from: next.from, to: next.to, before: size.used, after: after.used,
      })
      ctx.logger?.info?.(`[dsh-persona-kit] 常驻整理（${target}）：${next.from} 条 ${size.used} 字 → ${next.to} 条 ${after.used} 字`)
    }
  }

  /** 同一个 session 每小时的压缩摘要最多写一条，避免长对话里刷屏。 */
  const compactionTried = new Map()

  /**
   * Long-conversation summary: DSH 自家 compaction 已经写好摘要，我们只负责把它落到主题库。
   * 不额外调模型，也不阻塞回合；失败只记日志。
   */
  const recordCompactionSummary = async (session, detail) => {
    if (config.compactionSummary === false) return
    const sessionId = String(session?.id ?? '')
    const text = textOfContent(detail?.summary).trim()
    if (!sessionId || text.length < 40) return

    const resolved = await resolvePersona({ id: sessionId, session })
    if (resolved.via === 'index-error') return
    compactionTried.set(sessionId, Date.now())

    const stamp = localIso()
    const date = stamp.slice(0, 10)
    const slug = `会话摘要-${date}`
    const shadowed = Number(detail?.shadowedTokenCount)
    const body = [
      `> 来源：session ${sessionId} · 压缩于 ${stamp}${Number.isFinite(shadowed) ? ` · 遮蔽 ${shadowed} token` : ''}`,
      '',
      text.slice(0, 2000),
    ].join('\n')
    const written = await writeTopic(resolved.id, {
      slug,
      summary: text.replace(/\s+/g, ' ').slice(0, 30),
      keywords: ['摘要', '压缩', sessionId.slice(-8)],
      content: body,
    }).catch((error) => ({ ok: false, error: String(error?.message ?? error) }))
    if (!written?.ok) {
      ctx.logger?.warn?.(`[dsh-persona-kit] 压缩摘要没写进主题库：${written?.error ?? 'unknown'}`)
      return
    }
    await writeTopicManifest(resolved.id).catch(() => {})
    ctx.logger?.info?.(`[dsh-persona-kit] 已把压缩摘要写进主题「${written.slug}」（${text.length} 字）`)
  }

  const runReview = async (agent, signal, turn) => {
    const startedAt = Date.now()
    const sessionId = agent?.id
    if (!sessionId || busy.has(sessionId)) return
    const resolved = await resolvePersona(agent)
    if (resolved.via === 'index-error') {
      // 名册读不出来时不能猜：猜错就是把这段对话写进别人的记忆。
      ctx.logger?.warn?.('[dsh-persona-kit] 本轮不写记忆：角色名册读取失败')
      return
    }
    if (resolved.via === 'no-cwd') {
      // 没有工作目录 = 不知道归属，只能落进未认领池；记一条日志，方便事后追问"这记忆哪来的"。
      ctx.logger?.warn?.('[dsh-persona-kit] 会话没有工作目录，本轮记忆写入未认领池（default）')
    }
    const persona = resolved.id
    const via = resolved.via
    const cwd = resolved.cwd
    // Turn number is the reliable key for the client; seq is a best-effort fallback.
    currentTurn = Number.isFinite(turn) ? turn : undefined
    const events = Array.isArray(agent?.session?.events) ? agent.session.events : []
    currentSeq = events.length ? Number(events[events.length - 1]?.seq ?? NaN) : undefined
    if (!Number.isFinite(currentSeq)) currentSeq = undefined

    if (await turnAlreadyApplied(sessionId, currentTurn, persona)) {
      await audit(
        { at: localIso(), ms: 0, sessionId, persona, via, cwd, ok: true, note: 'duplicate-turn', status: 'skipped' },
        persona,
      ).catch(() => {})
      return
    }

    // The live buffer covers the common case; a reloaded plugin starts empty, so
    // fall back to the durable session log instead of reporting "nothing to see".
    const buffered = bufferOf(sessionId)
    const messages = buffered.some((entry) => entry.role === 'user')
      ? buffered
      : messagesFromSession(agent?.session)

    // Bare acknowledgements are not worth a model call (Hermes' is_trivial_prompt).
  const lastUserForGate = [...messages].reverse().find((entry) => entry.role === 'user')
  if (lastUserForGate && isTrivialPrompt(lastUserForGate.text)) {
    await audit({ at: localIso(), ms: Date.now() - startedAt, sessionId, persona, ok: true, note: 'trivial-turn' }, persona).catch(() => {})
    await writeMetric(persona, {
      at: localIso(),
      turn: currentTurn ?? null,
      sessionId,
      status: 'skipped',
      reason: 'trivial',
      recall: recallForTurn(currentTurn),
      recallChars: recallForTurn(currentTurn).chars,
      ms: Date.now() - startedAt,
    })
    return
  }

  if (!messages.some((entry) => entry.role === 'user')) {
      await audit({ at: localIso(), ms: Date.now() - startedAt, sessionId, persona, ok: true, note: 'no-user-message' }, persona).catch(
        () => {},
      )
      return
    }

    const model = resolveModel()
    if (!model) {
      await audit(
        {
          at: localIso(), ms: Date.now() - startedAt,
          sessionId,
          persona,
          ok: false,
          reason: 'no-model',
          note: '未配置复盘模型，也没有默认模型',
        },
        persona,
      ).catch(() => {})
      return
    }

    busy.add(sessionId)
    try {
      let activeLimits = limits
      try {
        activeLimits = limitsForPersona(await readIndex(process.env), persona, limits)
      } catch {
        /* keep configured defaults */
      }
      const prompt = await buildPrompt(messages, persona, activeLimits, sessionId)
      const attempt = async (tokens, hint) =>
        collect(
          ctx.llm.stream({
            provider: model.provider,
            model: model.model,
            maxTokens: tokens,
            messages: [
              { role: 'system', content: [{ type: 'text', text: REVIEW_SYSTEM_PROMPT }] },
              { role: 'user', content: [{ type: 'text', text: hint ? `${prompt}\n\n${hint}` : prompt }] },
            ],
            signal,
          }),
        )

      let { text: raw, finishReason, usage } = await attempt(maxTokens, '')
      // The Host's StreamChunk/TypedTokenUsage is camelCase; the snake_case arms
      // are kept for older adapters. Reporting a silent 0/0 was worse than useless:
      // it made a cost meter that could never move.
      const tokenStat = (value) =>
        value
          ? {
              in: Number(value.inputTokens ?? value.input_tokens ?? value.prompt_tokens ?? 0),
              out: Number(value.outputTokens ?? value.output_tokens ?? value.completion_tokens ?? 0),
              cacheRead: Number(value.cacheReadTokens ?? value.cache_read_input_tokens ?? 0),
            }
          : { in: 0, out: 0, cacheRead: 0 }
      /** `finish` carries `reason: FinishReason` (an object with `kind`), not a string. */
      const reasonKind = (value) =>
        value && typeof value === 'object' ? String(value.kind ?? value.reason ?? '') : String(value ?? '')
      const truncated = (value) => /length|max-tokens|max_tokens|max tokens|truncat/i.test(reasonKind(value)) || (value === '' && raw.trim().endsWith('{'))
      const truncated0 = truncated(finishReason)
      let parsed = parseOps(raw, { truncated: truncated0 })
      let retried = false
      if (!parsed.ops.length && truncated0) {
        // Output was cut off mid-JSON: one retry with twice the budget and a
        // terser instruction, because that is cheaper than losing the turn.
        retried = true
        const second = await attempt(maxTokens * 2, '注意：上一次输出被长度截断。这次只输出 JSON 的 ops 列表，不要任何解释；每条 content 不超过 300 字符。')
        raw = second.text
        finishReason = second.finishReason
        usage = second.usage
        parsed = parseOps(raw, { truncated: truncated(second.finishReason) })
      }

      // 宽抽取阶段的事实与"为什么不写"：只进日志，便于复盘"抽到了却没落库"。
      const facts = Array.isArray(parsed.facts) ? parsed.facts : []
      const whySkipped = String(parsed.why ?? '').trim()
      let ops = parsed.ops
      // 每条 op 必须指回一条 fact（from）；指不回来的 op 不可信，丢掉并记账。
      let orphanOps = 0
      if (facts.length) {
        ops = ops.filter((op) => {
          const from = Number(op?.from)
          const okFrom = Number.isInteger(from) && from >= 0 && from < facts.length
          if (!okFrom) orphanOps += 1
          return okFrom
        })
      }
      if (!ops.length) {
        const failed = parsed.failed
        await audit(
          failed
            ? {
                at: localIso(), ms: Date.now() - startedAt,
                sessionId,
                persona,
                model,
                ok: false,
                reason: 'parse-failed',
                detail: parsed.error,
                finishReason: finishReason || null,
                truncated: truncated(finishReason),
                retried,
                raw: clip(raw, 800),
              }
            : {
                at: localIso(), ms: Date.now() - startedAt, sessionId, persona, model, ok: true, applied: [],
                note: 'no-ops',
                // 抽到了事实却没落库时，为什么——这是"判断"的可见证据。
                facts: facts.length ? facts.slice(0, 8).map((fact) => clip(String(fact?.text ?? ''), 80)) : undefined,
                why: whySkipped || undefined,
                orphanOps: orphanOps || undefined,
              },
          persona,
        )
        await writeMetric(persona, {
          at: localIso(), turn: currentTurn ?? null, sessionId,
          status: failed ? 'failed' : 'no-change',
          reason: failed ? 'parse-failed' : 'no-ops',
          recall: recallForTurn(currentTurn),
          recallChars: recallForTurn(currentTurn).chars,
        tokens: tokenStat(usage),
        usageMissing: !usage,
        salvaged: parsed.salvaged ?? 0,
          truncated: truncated(finishReason),
          retried,
          ms: Date.now() - startedAt,
        })
        return
      }
      if (parsed.salvaged) {
        ctx.logger?.warn?.(`[dsh-persona-kit] 复盘输出被修复：救回 ${parsed.salvaged} 条，丢弃 ${parsed.dropped} 条`)
      }
      if (dryRun) {
        await audit(
          { at: localIso(), ms: Date.now() - startedAt, sessionId, persona, model, ok: true, dryRun: true, ops },
          persona,
        )
        buffered.length = 0
        return
      }

      const applied = []
      const rejected = []
      const supersededAll = {}
      /** 因"过程记录/超长"被改道写主题的条目（常驻不收，但事实不丢）。 */
      const redirectedToTopic = []
      /** 条目 hash → { why, apply }：写进 meta，正文不占配额。 */
      const reasonsAll = {}
      const { policy } = readPolicySync(persona)
      for (const target of ['user', 'memory']) {
        const targetOps = ops.filter((op) => (op?.target ?? 'memory') === target)
        if (!targetOps.length) continue
        // A tier the human closed stays closed, even to the reviewer.
        if (isReadOnly(policy, target)) {
          rejected.push({ target, error: '该档已设为只读（policy.json 的 readOnly）', reason: 'read-only' })
          continue
        }
        // Read-modify-write under a per-persona lock: two sessions finishing at
        // the same moment must not overwrite each other's batch.
        const result = await withPersonaLock(persona, async () => {
          const current = await readEntries(persona, target)
          const applied = applyOperations(current, targetOps, activeLimits[target], {
            routeThreshold,
            entryMaxChars: policy.entryMaxChars,
            addOverflow: String(config.addOverflow ?? 'evict'),
            // 只有笔记档可自动移出（画像档偏好停用≠失效，见 evictCandidates）。
            candidates: evictCandidates(target, current, readMetaSync(persona)),
          })
          if (applied.ok) {
            await writeEntries(persona, target, applied.entries)
            // 容量满了被自动移出的旧条目：原文进主题，别让它在常驻里凭空消失。
            if (applied.evicted?.length) {
              const slugs = await storeEvictedTexts(
                persona,
                target,
                applied.evicted.map((item) => item.text),
              ).catch(() => [])
              if (slugs.length) applied.evictedSlugs = slugs
            }
          }
          return applied
        })
        if (!result.ok) {
          rejected.push({ target, error: result.error, ...(result.blocked ? { reason: result.blocked } : {}) })
          continue
        }
        applied.push({ target, count: targetOps.length, usage: result.usage, merges: result.merges ?? [], replaced: result.replaced ?? [] })
        Object.assign(supersededAll, result.superseded ?? {})
        Object.assign(reasonsAll, result.notes ?? {})

        // Additions that did not fit the resident tier are written to the topic
        // library instead of being rejected — capacity must not lose a fact.
        for (const item of result.redirects ?? []) {
          // An empty slug lets writeTopic reuse a near-identical topic; the auto-slug
          // fallback stays inside writeTopic so both callers behave the same.
          const written = await writeTopic(persona, {
            slug: String(item.slugHint ?? '').trim() || undefined,
            summary: String(item.summary ?? '').trim(),
            content: item.content,
          })
          if (!written.ok) {
            rejected.push({ target: 'topic', error: written.error, redirected: true })
            continue
          }
          applied.push({ target: 'topic', topic: written.slug, count: 1, redirected: true })
          redirectedToTopic.push({ target, reason: item.reason ?? 'tier-full', length: String(item.content ?? '').length })
          await writeTopicManifest(persona).catch(() => {})
        }
      }

      // 被每轮上限（maxOps）截掉的 op：**不再丢弃**，原文改道写进主题。
      // 上限的作用是"别让常驻这一轮长太多"，不是"把事实扔掉"。
      // 主题进存档类（isArchiveTopic），所以既不占常驻、也不进提示词索引。
      const redirectedByCap = []
      const overflow = Array.isArray(parsed.droppedFull) ? parsed.droppedFull.slice(0, 10) : []
      if (overflow.length) {
        if (isReadOnly(policy, 'topic')) {
          rejected.push({ target: 'topic', error: '主题库只读：超出每轮上限的部分未能改道', reason: 'read-only' })
        } else {
          for (const op of overflow) {
            const content = String(op?.content ?? '').trim()
            if (!content) continue
            const written = await writeTopic(persona, {
              slug: String(op?.topic ?? op?.slug ?? '').trim() || `截断改道-${localIso().slice(0, 10)}`,
              summary: op?.summary,
              keywords: op?.keywords,
              content,
            })
            if (!written.ok) {
              rejected.push({ target: 'topic', error: written.error, redirectedByCap: true })
              continue
            }
            redirectedByCap.push({ target: String(op?.target ?? 'memory'), slug: written.slug, chars: content.length })
            applied.push({ target: 'topic', topic: written.slug, count: 1, redirectedByCap: true })
          }
          if (redirectedByCap.length) await writeTopicManifest(persona).catch(() => {})
        }
      }

      // Topic ops are detail: they never touch the resident limits, and they
      // land in the topic library that the prompt only indexes.
      for (const op of ops.filter((item) => item?.target === 'topic')) {
        const content = String(op?.content ?? '').trim()
        if (!content) {
          rejected.push({ target: 'topic', error: '内容为空' })
          continue
        }
        const written = await writeTopic(persona, {
          slug: op?.topic ?? op?.slug ?? content.slice(0, 12),
          summary: op?.summary,
          // 主题别名：模型最清楚这篇会被什么词问到；不给就由 writeTopic 从摘要里推。
          keywords: op?.keywords,
          content,
        })
        if (!written.ok) {
          rejected.push({ target: 'topic', error: written.error })
          continue
        }
        applied.push({ target: 'topic', topic: written.slug, count: 1, usage: { used: written.chars, limit: TOPIC_MAX_CHARS } })
        await writeTopicManifest(persona).catch(() => {})
      }

      // 记下本会话写过什么：下一次复盘的提示里要用它防重复（map 按 session 保存，最多 40 条）。
      if (applied.length) {
        const lines = writtenBySession.get(sessionId) ?? []
        for (const item of applied) {
          if (item.target === 'topic') lines.push(`[主题] ${item.topic ?? ''}`)
          else {
            const op = ops.find((entry) => entry?.target === item.target && entry?.action && String(entry?.content ?? '').trim())
            lines.push(`[${item.target}] ${clip(String(op?.content ?? ''), 60)}`)
          }
        }
        writtenBySession.set(sessionId, lines.slice(-40))
      }

      await audit(
        { at: localIso(), ms: Date.now() - startedAt, sessionId, persona, via, cwd, model, ok: true, applied, rejected, ops,
          facts: facts.length ? facts.slice(0, 8).map((fact) => clip(String(fact?.text ?? ''), 80)) : undefined,
          why: whySkipped || undefined,
          orphanOps: orphanOps || undefined,
          // 这一轮模型给了几条、上限留下几条：区分"判断不值得写"和"被上限截断"。
          cappedOps: parsed.capped ? { offered: parsed.offered, kept: ops.length, dropped: parsed.droppedOps } : undefined,
          // 超出每轮上限、被改道写进主题的条目：它们在常驻之外，但事实没丢。
          redirectedByCap: redirectedByCap.length ? redirectedByCap : undefined,
          redirectedToTopic: redirectedToTopic.length ? redirectedToTopic : undefined },
        persona,
      )
      buffered.length = 0
      if (applied.length) {
        await refreshMeta(persona, {
          at: localIso(),
          turn: currentTurn,
          ttlDays,
          superseded: supersededAll,
          // 新条目记住"这轮是谁在哪个目录写的"，面板据此显示来源。
          origin: { kind: 'review', sessionId, cwd },
          // 每条带上「为什么成立 / 什么时候用」，存进 meta 而不是正文。
          reasons: reasonsAll,
        }).catch(() => {})
      }
      // Every outcome gets a metric line — a run that was entirely rejected is
      // exactly the kind of silence that hid five days of failures before.
      await writeMetric(persona, {
        at: localIso(),
        turn: currentTurn ?? null,
        sessionId,
        resident: applied.filter((item) => item.target !== 'topic').map((item) => ({ target: item.target, used: item.usage?.used ?? 0 })),
        topics: applied.filter((item) => item.target === 'topic').map((item) => item.topic ?? ''),
        merges: applied.flatMap((item) => item.merges ?? []),
        replaced: applied.flatMap((item) => item.replaced ?? []),
        blocked: rejected.filter((item) => item.reason === 'threshold').length,
        redirected: applied.filter((item) => item.redirected).length,
        status: rejected.length && !applied.length ? 'rejected' : rejected.length ? 'partial' : 'written',
        recall: recallForTurn(currentTurn),
        recallChars: recallForTurn(currentTurn).chars,
        tokens: tokenStat(usage),
        usageMissing: !usage,
        salvaged: parsed.salvaged ?? 0,
        truncated: truncated(finishReason),
        retried,
        ms: Date.now() - startedAt,
      })
      if (applied.length && Number.isFinite(currentTurn)) {
        await appendEvidence(persona, {
          at: localIso(),
          turn: currentTurn,
          sessionId,
          events: ops.map((op) => ({
            target: op?.target ?? 'memory',
            action: op?.action,
            hash: entryHash(op?.content ?? op?.old_text ?? ''),
            chars: String(op?.content ?? '').length,
          })),
        }).catch(() => {})
      }
      if (applied.length) {
        const summary = applied.map((entry) => `${entry.target}×${entry.count}`).join('，')
        ctx.logger?.info?.(`[dsh-persona-kit] 记忆已更新（${summary}）`)
      }
    } catch (error) {
      await audit(
        {
          at: localIso(), ms: Date.now() - startedAt,
          sessionId,
          model,
          ok: false,
          reason: 'error',
          detail: error instanceof Error ? error.message : String(error),
        },
        fallbackPersona,
      ).catch(() => {})
    } finally {
      busy.delete(sessionId)
    }
  }

  if (!enabled) return { personaId: fallbackPersona, disabled: true }

  ctx.on('agent/turn-stopping', async (payload) => {
    const agent = payload?.agent
    const sessionId = agent?.id
    if (!sessionId) return
    const count = (turns.get(sessionId) ?? 0) + 1
    turns.set(sessionId, count)
    if (count % everyTurns !== 0) return
    // Fire and forget: the reply must not wait for the review. The consolidation
    // pass is chained here rather than inside the review, because a turn where the
    // review found nothing to write is exactly the common case — and a full tier
    // still needs to be rewritten then.
    void (async () => {
      await runReview(agent, payload?.signal, payload?.turn)
      const resolved = await resolvePersona(agent)
      if (resolved.via === 'index-error') return
      const persona = resolved.id
      let activeLimits = limits
      try {
        activeLimits = limitsForPersona(await readIndex(process.env), persona, limits)
      } catch {
        /* keep configured defaults */
      }
      await maybeConsolidate(persona, resolveModel(), activeLimits, payload?.signal, payload?.turn)
    })().catch(() => {})
  })

  return { personaId: fallbackPersona, reviewPath: path.join(personaDir(fallbackPersona), 'review') }
}
