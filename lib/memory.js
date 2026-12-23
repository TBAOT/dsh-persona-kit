/**
 * dsh-persona-kit — persona memory plugin (Host half).
 *
 * Two tiers per persona, exactly like the Hermes memory model:
 *   - `user`   — the user profile: who they are, how they want to be answered
 *   - `memory` — the persona's own notes: environment facts, conventions, lessons
 *
 * Both live as plain Markdown under `<DSH_HOME>/personas/<id>/memory/`, are
 * injected once at session start and then stay frozen for the whole session
 * (so the prompt prefix — and therefore the provider cache — stays valid), and
 * are written only through the `memory` tool with `add` / `patch` / `remove`.
 * Limits are hard: an over-budget write is refused and reported, never silently
 * truncated, so the persona has to consolidate instead of losing entries.
 */
import {
  DEFAULT_LIMITS,
  TARGETS,
  applyOperations,
  memoryFile,
  entryHash,
  evictCandidates,
  readEntries,
  readEntriesSync,
  readMetaSync,
  refreshMeta,
  visibleEntries,
  renderBlock,
  sanitizeId,
  similarity,
  usage,
  writeEntries,
} from './store.js'
import { limitsForPersona, readIndexSync, resolvePersonaForCwd } from './roster.js'
import { assertWritable, effectiveLimits, readPolicySync } from './policy.js'
import { TOPIC_MAX_CHARS, isArchiveTopic, isTopicExpired, listTopicsCached, renderTopicIndex, writeTopic } from './topics.js'
import { relatedPointers } from './entities.js'
import { collectDueItems, renderDueBlock } from './due.js'
import { storeEvictedTexts } from './evict.js'
import { buildLookup } from './lookup.js'
import { parseTimeRange } from './timequery.js'
import { noteRecall, selectTopics, stripStaleRecall, injectRecall } from './recall.js'
import { makeSemanticScorer } from './semantic.js'
import { persistCompat, probeHost, recordApply } from './compat.js'
import { migratePersonaIds } from './migrate.js'

export const name = 'persona-memory'
export const inject = ['tools', 'systemPrompt']

/**
 * Character budget for the topic index in the system prompt.
 *
 * 1200 listed 21 of 86 topics: the rest existed but were invisible, and a topic nobody
 * remembers to look up is a topic that never gets used. 86 topics render in 4302 chars,
 * so 6000 holds the whole library with room to grow; past that the index still says
 * "另有 N 篇" and how to fetch them.
 */
export const DEFAULT_TOPICS_INDEX_LIMIT = 6000

const TOOL_DESCRIPTION = [
  '维护当前角色的长期记忆，分三档（user / memory 为常驻，topic 为按需读取的细节）：',
  '• target=user —— 用户画像：对方是谁、偏好、沟通方式、忌讳。',
  '• target=memory —— 角色自己的笔记：环境事实、项目约定、踩过的坑、做完的事。',
  '• target=topic —— 细节：操作步骤、排查过程、项目背景。要带 topic（短 slug）与 summary（≤30 字）；同一主题复用同一 slug。',
  '',
  '操作只有三种：',
  '• add —— 追加一条（与已有条目完全重复会被拒绝）。常驻条目是"一条一个事实、不超过 120 字的一句话"：只写结论或判据（含"什么情况适用"），过程、命令、对照数据一律写 target=topic。',
  '  新事实**推翻**某条旧条目时（同一件事改了口径：时间、数字、规则、偏好变了），带 `supersedes`：填那条的 12 位 hash 前缀或唯一片段。系统会把旧条目标为失效并把新事实放在同一位置；只是补充细节就别填。',
  '• patch —— 用 old_text 定位唯一片段并替换；old_text 必须在该条内只出现一次。',
  '• remove —— 用 old_text 定位并删除整条；片段必须唯一。',
  '',
  '一次调用可以带多条 operations，最终结果必须在字符上限内，否则整批被拒绝并告知还差多少字符。',
  '记忆在会话开始时冻结注入；本会话内写入的内容，下一个会话才出现在提示词里，但工具返回始终显示实时用量。',
  '该记就记：对方纠正你、给出稳定偏好、确认约定、发现环境事实时，不用等他开口。',
].join('\n')

function normalizeOperations(args) {
  const list = Array.isArray(args?.operations) ? args.operations : []
  if (list.length) return list
  if (args?.action) {
    return [
      {
        action: args.action,
        content: args.content,
        old_text: args.old_text,
        supersedes: args.supersedes,
        importance: args.importance,
        why: args.why,
        apply: args.apply,
        due: args.due,
        cadence: args.cadence,
      },
    ]
  }
  return []
}

/**
 * Never let this plugin's initialisation take the application down.
 *
 * A Host that renamed a seam can make `apply()` throw while the row is activating;
 * an exception there is the difference between "memory is missing" and "DSH won't
 * start". So the whole body is guarded: any failure logs once and leaves nothing
 * registered.
 */
export function apply(ctx, config = {}) {
  const startedAt = Date.now()
  try {
    const result = applyInner(ctx, config)
    recordApply({ ms: Date.now() - startedAt, error: null })
    return result
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    ctx?.logger?.warn?.(`[dsh-persona-kit] memory 插件初始化失败，已停用（不影响 DSH 启动）：${detail}`)
    // Leave the reason on disk: "app started, memory missing" is otherwise invisible.
    recordApply({ ms: Date.now() - startedAt, error: detail })
    return { personaId: sanitizeId(config?.personaId ?? 'default'), disabled: true, error: detail }
  }
}

function applyInner(ctx, config = {}) {
  const personaId = sanitizeId(config.personaId ?? 'default')
  const limits = {
    user: Number(config.userLimit ?? DEFAULT_LIMITS.user),
    memory: Number(config.memoryLimit ?? DEFAULT_LIMITS.memory),
  }
  const titles = {
    user: String(config.userTitle ?? '用户画像 / USER PROFILE'),
    memory: String(config.memoryTitle ?? '长期记忆 / MEMORY'),
  }
  const inject = config.inject !== false
  /** Topic index: a pointer list, not the content. Disable to fall back to pure resident memory. */
  const topicsEnabled = config.topics !== false
  /** Past this share of a resident tier's budget, new entries are refused. 0 disables. */
  const routeThreshold = Number(config.routeThreshold ?? 0.9)
  // 0.52 起默认按"全量"给预算：1200 字符只列得下 21/86 篇，剩下的主题等于
  // "存在但看不见"——想不起去查的东西，检索再好也够不着。真列不完时末尾仍写明
  // 「另有 N 篇」以及怎么伸手取。
  const topicsLimit = Number(config.topicsIndexLimit ?? DEFAULT_TOPICS_INDEX_LIMIT)
  /**
   * 索引列不完时怎么说：只说"少了东西"没用，得告诉模型怎么伸手取。
   * 0.36 起有 memory_lookup 工具；在那之前只指向面板。
   */
  const indexOmittedHint = (omitted) =>
    config.lookup !== false
      ? `（另有 ${omitted} 个主题未列出：用 memory_lookup 查，或面板「主题」里搜）`
      : `（另有 ${omitted} 个主题未列出：面板「主题」里搜，或用 slug 点名让我展开）`
  /** Topics untouched for this many days stop being indexed; 0 keeps them forever. */
  const topicTtlDays = Number(config.topicTtlDays ?? 90)
  /** Per-turn recall: how many topic summaries to surface, and the char budget. 0 disables. */
  const recallTopN = Number(config.recallTopN ?? 3)
  const recallBudget = Number(config.recallBudget ?? 400)
  /** keyword | semantic | hybrid：语义打分在本地算，不联网，默认保持原来的行为。 */
  const recallScorer = String(config.recallScorer ?? 'keyword')
  const recallAlpha = Math.min(1, Math.max(0, Number(config.recallAlpha ?? 0.5)))
  const semanticScorer = recallScorer === 'keyword' ? null : makeSemanticScorer()
  /** 召回时顺带引用主题里最相关的那一段；关掉就只给指针。 */
  const recallSlices = config.recallSlices !== false
  const recallSliceChars = Math.max(40, Number(config.recallSliceChars ?? 120))
  /** 实体关联（同一实体下还连着哪些记忆）：角色没有 entities.json 时自然为空。 */
  const entitiesEnabled = config.entities !== false
  /** 到期项：默认开；角色没有 due/cadence 字段时自然为空，不占提示词。 */
  const dueEnabled = config.due !== false

  /** Frozen snapshot per session, read synchronously the first time it is needed. */
  const snapshots = new Map()

  // One-time: rename `slot-N` personas to the name you gave them. This runs at plugin
  // start, the only moment Windows lets those directories be renamed (a running session
  // holds handles on them).
  const migration = migratePersonaIds()
  if (migration.renamed.length) {
    ctx.logger?.info?.(
      `[dsh-persona-kit] 角色已按名字改名：${migration.renamed.map((item) => `${item.from} → ${item.to}`).join('、')}`,
    )
  }
  if (migration.skipped.length) {
    ctx.logger?.warn?.(
      `[dsh-persona-kit] 有角色没能改名：${migration.skipped.map((item) => `${item.id ?? '?'}（${item.reason}）`).join('、')}`,
    )
  }

  // Probe the Host seams once. A missing required feature is fatal for the plugin's
  // purpose (no tools / no events); a missing optional one is degraded, not fatal.
  const host = probeHost(ctx)
  if (host.missing.length) ctx.logger?.warn?.(`[dsh-persona-kit] 宿主缺少必需接口：${host.missing.join('、')}，插件无法正常工作`)
  if (host.degraded.length) ctx.logger?.warn?.(`[dsh-persona-kit] 宿主缺少可选接口：${host.degraded.join('、')}，已降级运行`)
  // Leave the probe on disk for `pnpm health` (a different process) to read.
  persistCompat(host)
  /** Recall goes into runtime context when available, otherwise into the user message. */
  const recallViaContext = host.features.runtimeContext

  /**
   * Which persona serves this agent?
   *
   * The roster maps workspaces to personas, and a session's working directory
   * is the only stable signal we get for free. So a session opened inside a
   * bound workspace uses that persona; anything else falls back to the row's
   * configured `personaId`.
   */
  const resolvePersonaSync = (agent) => {
    const cwd = agent?.session?.header?.cwd
    if (typeof cwd === 'string' && cwd) {
      const persona = resolvePersonaForCwd(readIndexSync(process.env), cwd)
      if (persona) return persona.id
    }
    return personaId
  }

  const resolvePersona = async (agent) => resolvePersonaSync(agent)

  /**
   * Build the snapshot on first use, synchronously.
   *
   * Doing this asynchronously at agent creation loses the race with the first
   * prompt assembly — and a subagent gets exactly one assembly, so it would
   * always see an empty memory block. Reading a few KB here is cheap and keeps
   * the frozen-snapshot semantics: later writes do not change this session.
   */
  const snapshotOf = (agent) => {
    if (!agent?.id) return undefined
    const cached = snapshots.get(agent.id)
    if (cached) return cached
    const persona = resolvePersonaSync(agent)
    const index = readIndexSync(process.env)
    const snapshot = {
      persona,
      user: visibleEntries(readEntriesSync(persona, 'user'), readMetaSync(persona)),
      memory: visibleEntries(readEntriesSync(persona, 'memory'), readMetaSync(persona)),
      limits: limitsForPersona(index, persona, limits),
      topics: topicsEnabled
        ? renderTopicIndex(
            listTopicsCached(persona).filter((topic) => !isTopicExpired(topic, topicTtlDays)),
            topicsLimit,
            { omittedHint: indexOmittedHint },
          )
        : '',
    }
    snapshots.set(agent.id, snapshot)
    return snapshot
  }

  /**
   * 实体关联块：同一实体下还连着哪些记忆。只给指针（≤3 条、≤240 字符），不注入正文。
   * 角色没配 entities.json 时返回空串——旧角色行为完全不变。
   */
  const relatedBlockFor = (persona, query, picks) => {
    try {
      const pointers = relatedPointers(persona, {
        query,
        hitSlugs: (picks ?? []).map((item) => String(item?.slug ?? item)),
        limit: 3,
      })
      if (!pointers.length) return ''
      const lines = pointers.map((item) =>
        item.kind === 'topic'
          ? `- 主题 ${item.ref}｜同属「${item.entity}」`
          : `- 条目（${item.entity}）：${String(item.text ?? '').slice(0, 50)}`,
      )
      const text = ['关联（同一实体下的其它记忆）：', ...lines].join('\n')
      return text.length > 240 ? `${text.slice(0, 237)}…` : text
    } catch {
      // 关联只是锦上添花：出任何问题都不能影响这一轮的召回。
      return ''
    }
  }

  /**
   * 本会话里与冻结快照的差异：
   * - added：快照之后新写进来的条目（快照不含，但已生效）；
   * - gone：快照里有、现在已经不在的条目（被 remove / supersede / 过期），带原因与替身。
   *
   * 快照在首步冻结后不会自己变；如果只"追加新增"不"撤掉旧的"，同一会话里一条事实被改写或
   * 删除后，模型会同时看到旧文本（系统提示词里的快照）和新文本（本会话新写入块）两个版本。
   */
  const snapshotDiff = (agent, persona) => {
    const snapshot = agent?.id ? snapshots.get(agent.id) : undefined
    if (!snapshot) return { added: [], gone: [] }
    const meta = readMetaSync(persona)
    const today = new Date().toISOString().slice(0, 10)
    const added = []
    const gone = []
    for (const [tier, label] of [['user', '用户画像'], ['memory', '角色笔记']]) {
      const snap = snapshot[tier] ?? []
      const now = visibleEntries(readEntriesSync(persona, tier), meta)
      const nowSet = new Set(now)
      const snapSet = new Set(snap)
      const textByHash = new Map(now.map((text) => [entryHash(text), text]))
      for (const text of now) if (!snapSet.has(text)) added.push({ label, text })
      for (const text of snap) {
        if (nowSet.has(text)) continue
        const record = meta?.entries?.[entryHash(text)]
        let reason = '已不在常驻'
        let replacement = ''
        if (record?.supersededBy) {
          replacement = textByHash.get(record.supersededBy) ?? ''
          reason = replacement ? '已被新说法取代' : '已被推翻'
        } else if (record?.status === 'removed') {
          reason = '已删除'
        } else if (record?.expiresAt && String(record.expiresAt) < today) {
          reason = '已过期'
        }
        gone.push({ label, text, reason, replacement })
      }
    }
    return { added, gone }
  }

  /** 只渲染快照里「仍然有效」的条目：被本会话作废的不再出现在系统提示词里。 */
  const liveEntries = (agent, tier) => {
    const snapshot = agent?.id ? snapshots.get(agent.id) : undefined
    if (!snapshot) return []
    const label = tier === 'user' ? '用户画像' : '角色笔记'
    const goneTexts = new Set(snapshotDiff(agent, snapshot.persona).gone.filter((item) => item.label === label).map((item) => item.text))
    return (snapshot[tier] ?? []).filter((text) => !goneTexts.has(text))
  }

  /**
   * 本会话新增 + 本会话作废。前者让刚写的条目立刻生效，后者明确告诉模型"旧文本不要再当作事实"。
   */
  const freshBlockFor = (agent, persona) => {
    const { added, gone } = snapshotDiff(agent, persona)
    const parts = []
    if (added.length) {
      const lines = []
      let used = 0
      for (const item of added.slice(0, 6)) {
        const line = `- ${item.label}：${String(item.text).slice(0, 80)}`
        if (used + line.length + 1 > 400) break
        lines.push(line)
        used += line.length + 1
      }
      parts.push(['本会话新写入的记忆（快照里还没有，但已生效）：', ...lines].join('\n'))
    }
    if (gone.length) {
      const lines = []
      let used = 0
      for (const item of gone.slice(0, 6)) {
        const tail = item.replacement ? `（${item.reason}：${String(item.replacement).slice(0, 60)}）` : `（${item.reason}）`
        const line = `- ${item.label}：${String(item.text).slice(0, 60)} ${tail}`
        if (used + line.length + 1 > 400) break
        lines.push(line)
        used += line.length + 1
      }
      parts.push(['本会话已作废（不要再当作事实）：', ...lines].join('\n'))
    }
    return parts.join('\n\n')
  }

  /** The text of the last user message, whatever shape the payload uses. */
  function lastUserText(container) {
    const lists = [container?.messages, container?.input?.messages, container?.request?.messages].filter(Array.isArray)
    for (const messages of lists) {
      for (let index = messages.length - 1; index >= 0; index -= 1) {
        const message = messages[index]
        if (!message || message.role !== 'user') continue
        if (typeof message.content === 'string') return message.content
        if (Array.isArray(message.content)) {
          return message.content.filter((part) => part?.type === 'text').map((part) => part.text).join('\n')
        }
      }
    }
    return ''
  }

  /** Turn numbers whose recall block already went in, per agent. */
  const recalledTurns = new Map()
  /** The block for this turn, rendered as runtime context instead of into the user's message. */
  const pendingRecall = new Map()
  let recallWarned = false

  /**
   * Recall runs per turn: the resident tiers are frozen, but the turn can still carry
   * a few topic pointers chosen from what the user just asked.
   *
   * The block goes into **runtime context**, not into the user's message: whatever a
   * pre-step returns gets persisted, so appending there showed up in the user's own
   * bubble every turn. `ctx.systemPrompt.context` is evaluated per assembly and the
   * platform keeps it out of the conversation, which is what we want.
   */
  ctx.effect(() => {
    if (!recallViaContext) return () => {}
    return ctx.systemPrompt.context({
      name: 'persona:recall',
      order: 0.95,
      text: (context) => {
        const agentId = context?.agent?.id
        if (!agentId) return ''
        return pendingRecall.get(agentId)?.block ?? ''
      },
    })
  })

  /**
   * 到期项：每轮算一次，只列逾期/今天到期的（≤3 条）。没有就什么都不加。
   * 数据来自条目 meta 与主题 front matter 的 `due` / `cadence`——插件不认识具体业务。
   */
  ctx.effect(() => {
    if (dueEnabled !== true) return () => {}
    // 旧宿主没有 runtime context：没有它就不注册，绝不能因此让整个插件停用。
    if (typeof ctx.systemPrompt?.context !== 'function') return () => {}
    return ctx.systemPrompt.context({
      name: 'persona:due',
      order: 0.96,
      text: (context) => {
        try {
          const persona = context?.agent ? resolvePersonaSync(context.agent) : personaId
          return renderDueBlock(collectDueItems(persona))
        } catch {
          return ''
        }
      },
    })
  })

  ctx.on('agent/pre-step', async (payload, next) => {
    const decision = typeof next === 'function' ? await next() : payload
    if (recallTopN <= 0) return decision
    if (!decision || decision.kind !== 'enter' || !Array.isArray(decision.messages)) return decision
    const startedAt = Date.now()
    const agent = payload?.agent
    const turn = Number.isFinite(payload?.turn) ? payload.turn : null
    try {
      const persona = agent ? resolvePersonaSync(agent) : personaId
      const topics = listTopicsCached(persona).filter((topic) => !isTopicExpired(topic, topicTtlDays) && !isArchiveTopic(topic))
      // Older versions appended the block to the message; strip those leftovers so the
      // history reads like what the user actually said.
      const messages = stripStaleRecall(decision.messages)
      const cleaned = { ...decision, messages }
      const query = lastUserText(cleaned) || lastUserText(payload)
      const seen = agent?.id ? recalledTurns.get(agent.id) : undefined
      // A turn runs several steps; the block belongs to the first one only.
      if (turn !== null && seen?.turn === turn) {
        noteRecall({ outcome: 'skipped', chars: 0, topics: [], ms: Date.now() - startedAt, turn })
        return cleaned
      }
      if (!topics.length) {
        if (agent?.id) pendingRecall.delete(agent.id)
        noteRecall({ outcome: 'no-topics', chars: 0, topics: [], ms: Date.now() - startedAt, turn })
        return cleaned
      }
      const picked = selectTopics(query, topics, {
        topN: recallTopN,
        budget: recallBudget,
        scorer: semanticScorer ?? undefined,
        alpha: recallScorer === 'semantic' ? 0 : recallAlpha,
        slices: recallSlices,
        sliceChars: recallSliceChars,
        // 查询里有"上周 / 上个月 / 11 月"这类词时，落在区间的日期段落加权
        range: parseTimeRange(query),
      })
      // 本会话刚写进来的条目：快照里没有，但它们已经生效，用户会期待模型立刻知道。
      const freshBlock = freshBlockFor(agent, persona)
      // 实体关联：同一实体下还连着哪些记忆。只给指针（≤3 条），不注入正文。
      const relatedBlock = entitiesEnabled ? relatedBlockFor(persona, query, picked.picks ?? []) : ''
      const block = [picked.reason === 'matched' ? picked.block : '', relatedBlock, freshBlock].filter(Boolean).join('\n\n')
      if (!block) {
        if (agent?.id) pendingRecall.delete(agent.id)
        noteRecall({ outcome: picked.reason, chars: 0, topics: [], ms: Date.now() - startedAt, turn })
        return cleaned
      }
      // Preferred path: hand the block to runtime context, never to the message.
      if (recallViaContext) {
        if (agent?.id) {
          pendingRecall.set(agent.id, { turn, block })
          recalledTurns.set(agent.id, { turn })
        }
        recallWarned = false
        noteRecall({
          outcome: 'injected',
          chars: block.length,
          topics: picked.picks,
          slices: (picked.slices ?? []).length,
          // 面板要能回答"这一轮到底召回了什么"，所以留一小段原文给 metrics。
          block: block.slice(0, 240),
          ms: Date.now() - startedAt,
          turn,
          error: null,
        })
        return cleaned
      }
      // Degraded path: this Host has no runtime context, so append to the last user
      // message as older versions did. Dirtier (it shows up in the transcript), but the
      // alternative is no recall at all.
      const injected = injectRecall(cleaned.messages, block)
      if (!injected.injected) {
        noteRecall({
          outcome: injected.reason === 'already-present' ? 'skipped' : 'unmatched-shape',
          chars: 0,
          topics: [],
          ms: Date.now() - startedAt,
          turn,
        })
        return cleaned
      }
      if (agent?.id) recalledTurns.set(agent.id, { turn })
      recallWarned = false
      noteRecall({ outcome: 'injected', chars: injected.chars, topics: picked.picks, ms: Date.now() - startedAt, turn, error: null, degraded: true })
      return { ...cleaned, messages: injected.messages }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      noteRecall({ outcome: 'error', chars: 0, topics: [], ms: Date.now() - startedAt, turn, error: detail })
      if (!recallWarned) {
        recallWarned = true
        ctx.logger?.warn?.(`[dsh-persona-kit] 本轮召回注入失败，已跳过（同一会话只报一次）：${detail}`)
      }
      return decision
    }
  })
  ctx.on('agent/disposed', ({ agent }) => {
    if (agent?.id) {
      snapshots.delete(agent.id)
      recalledTurns.delete(agent.id)
      pendingRecall.delete(agent.id)
    }
  })

  if (inject) {
    ctx.effect(() =>
      ctx.systemPrompt.section({
        name: 'persona:user',
        order: 0.61,
        text: (assembly) => {
          const snapshot = snapshotOf(assembly?.agent)
          return snapshot ? renderBlock(titles.user, liveEntries(assembly?.agent, 'user'), snapshot.limits.user) : ''
        },
      }),
    )
    ctx.effect(() =>
      ctx.systemPrompt.section({
        name: 'persona:memory',
        order: 0.62,
        text: (assembly) => {
          const snapshot = snapshotOf(assembly?.agent)
          return snapshot ? renderBlock(titles.memory, liveEntries(assembly?.agent, 'memory'), snapshot.limits.memory) : ''
        },
      }),
    )
    ctx.effect(() =>
      ctx.systemPrompt.section({
        name: 'persona:topics',
        order: 0.63,
        text: (assembly) => {
          const snapshot = snapshotOf(assembly?.agent)
          if (!snapshot?.topics) return ''
          return `## 主题库 / TOPICS\n细节存在主题文件里，需要时按路径读取全文。\n${snapshot.topics}`
        },
      }),
    )
  }

  /**
   * Only active, unexpired entries are injected — the filter itself lives in
   * store.js (`visibleEntries`) so it can be tested without a live agent.
   */
  ctx.effect(() =>
    ctx.tools.register({
      name: 'memory',
      description: TOOL_DESCRIPTION,
      parameters: {
        type: 'object',
        properties: {
          target: {
            type: 'string',
            enum: [...TARGETS, 'topic'],
            description: 'user = 用户画像；memory = 角色自己的笔记；topic = 细节主题（配合 topic/summary）。',
          },
          topic: { type: 'string', description: 'target=topic 时的短 slug，例如 printer-fix 或 打印机。' },
          summary: { type: 'string', description: 'target=topic 时的一句话摘要（不超过 30 字）。' },
          keywords: {
            type: 'string',
            description: 'target=topic 时的检索别名（逗号分隔，如「权限备份,能不能删」）：用户会用别的词问，别名只参与打分、不占索引字符。',
          },
          operations: {
            type: 'array',
            description: '按顺序执行的一组操作。',
            items: {
              type: 'object',
              properties: {
                action: { type: 'string', enum: ['add', 'patch', 'remove'], description: '操作类型。' },
                content: { type: 'string', description: 'add/patch 的新内容，纯文本或 Markdown。' },
                old_text: { type: 'string', description: 'patch/remove 用来定位的唯一片段。' },
                supersedes: {
                  type: 'string',
                  description: '仅 add：这条新事实推翻了哪条旧条目——填它的 12 位 hash 前缀或唯一片段；只是补充细节时不要填。',
                },
                // 工具写入也要能标重要性/理由：复盘轮会据此优先保留高分条目、优先压缩低分条目。
                importance: { type: 'number', description: '1–5：5 = 少了会重复犯错；3 = 一般事实；1 = 可有可无。' },
                why: { type: 'string', description: '这条为什么成立（≤40 字），存进 meta 不占正文。' },
                apply: { type: 'string', description: '什么情形下该按它做（≤40 字），存进 meta。' },
                // 到期项：任何"该多久碰一次"的事都靠这两个字段，插件不认识具体业务。
                due: { type: 'string', description: '明确到期日 YYYY-MM-DD；过期后会在每轮提示里列出来。' },
                cadence: { type: 'string', description: '周期：weekly / monthly / quarterly / yearly（按最近接触时间推算下次到期）。' },
              },
              required: ['action'],
            },
          },
        },
        required: ['target'],
        additionalProperties: false,
      },
      output: {
        schema: { type: 'object' },
        render(_args, value) {
          const text = value && typeof value.text === 'string' ? value.text : ''
          return [{ type: 'text', text }]
        },
      },
      async execute(args, exec) {
        const target = String(args?.target ?? '')
        const agent = exec?.agent
        if (target === 'topic') {
          const personaForTopic = (agent?.id ? snapshots.get(agent.id)?.persona : undefined) ?? (await resolvePersona(agent))
          // 声明里 topic 走的是 `operations[0].content`（schema 没有顶层 content），
          // 但这里以前只读 `args.content`：topic 分支因此永远返回"需要 content"，
          // 工具能把主题写坏却写不进去。两种写法都收。
          const content = String(args?.content ?? args?.operations?.[0]?.content ?? '').trim()
          if (!content) return { ok: false, text: 'target=topic 需要 content（放在 operations[0].content）' }
          const written = await writeTopic(personaForTopic, {
            slug: args?.topic,
            summary: args?.summary,
            keywords: args?.keywords,
            content,
          })
          if (!written.ok) return { ok: false, text: written.error }
          const { policy } = readPolicySync(personaForTopic)
          return {
            ok: true,
            text: [
              `已写入主题「${written.slug}」（${written.chars}/${policy.topicMaxChars} 字符）。`,
              `文件：${written.path}`,
              '提示词里只出现一行索引，正文按需读取。',
            ].join('\n'),
          }
        }
        if (!TARGETS.includes(target)) {
          return { ok: false, text: `target 必须是 user、memory 或 topic，收到：${target || '(空)'}` }
        }
        const operations = normalizeOperations(args)
        if (!operations.length) {
          return { ok: false, text: '没有可执行的操作：请给出 operations（或 action 加 content）。' }
        }

        const snapshot = agent?.id ? snapshots.get(agent.id) : undefined
        const persona = snapshot?.persona ?? (await resolvePersona(agent))
        // The policy is the human's contract; it wins over both the roster limits and
        // the plugin config, and a closed tier is refused before anything is read.
        const { policy } = readPolicySync(persona)
        const gate = assertWritable(persona, target)
        if (!gate.ok) return { ok: false, text: gate.error }
        const activeLimits = effectiveLimits(policy, snapshot?.limits ?? limits)

        const current = await readEntries(persona, target)
        const result = applyOperations(current, operations, activeLimits[target], {
          routeThreshold,
          entryMaxChars: policy.entryMaxChars,
          // 满了默认**无损移出**：把最久没被处理的一条原文搬进主题，新事实留下。
          // 想要"满了就拒绝"的老行为，配 addOverflow:'reject'。
          addOverflow: String(config.addOverflow ?? 'evict'),
          // 只有笔记档可自动移出（画像档偏好停用≠失效，见 evictCandidates）。
          candidates: evictCandidates(target, current, readMetaSync(persona)),
        })
        if (!result.ok) {
          const size = result.usage ?? usage(current, activeLimits[target])
          const preview = current.length
            ? current.map((entry, index) => `${index + 1}. ${entry}`).join('\n')
            : '(空)'
          return {
            ok: false,
            text: [
              `${result.error}`,
              '',
              `当前 ${target} 用量：${size.used}/${size.limit} 字符（${size.percent}%）。现有条目：`,
              preview,
            ].join('\n'),
          }
        }

        const file = await writeEntries(persona, target, result.entries)
        // 因容量被移出的旧条目：原文写进主题（可搬回），回执里说明，别让模型以为东西没了。
        const evictedSlugs = result.evicted?.length
          ? await storeEvictedTexts(persona, target, result.evicted.map((item) => item.text)).catch(() => [])
          : []
        // Keep the entry metadata in step with the file. The review does this after
        // its own writes; the tool path did not, so every manual write left the meta
        // map one entry behind and `pnpm audit` reported drift.
        await refreshMeta(persona, {
          // 工具写入同样记来源：面板的未认领池要回答"这条是谁在哪个目录写的"。
          origin: { kind: 'tool', sessionId: agent?.id ?? null, cwd: agent?.session?.header?.cwd ?? null },
          // 调用方给的 why / apply 进 meta：正文只留判据，理由不占 120 字配额。
          reasons: result.notes,
        }).catch(() => {})

        // A fact that lands in both tiers is a fact that will drift apart later:
        // the same rule living in user.md and memory.md gets edited in one place and
        // read from the other. Flag it at write time, while the author still knows.
        const added = result.entries.filter((entry) => !current.includes(entry))
        const otherTarget = target === 'user' ? 'memory' : 'user'
        const twins = []
        if (added.length) {
          const otherEntries = await readEntries(persona, otherTarget)
          for (const entry of added) {
            const twin = otherEntries.find((other) => similarity(entry, other) >= 0.8)
            if (twin) twins.push(`${otherTarget} 档已有相近条目：「${twin.slice(0, 40)}」`)
          }
        }

        // Entries refused by the resident budget were handed over instead of
        // dropped, so a write never fails just because a tier is full.
        const diverted = []
        for (const item of result.redirects ?? []) {
          // No slug unless the caller gave one: writeTopic reuses a near-identical
          // topic when it can, so an overflowing entry extends the existing subject
          // instead of minting a per-turn topic with an auto-slug nobody searches for.
          const written = await writeTopic(persona, {
            slug: item.slugHint || args?.topic || undefined,
            summary: String(item.summary ?? args?.summary ?? '').trim(),
            keywords: item.keywords ?? args?.keywords,
            content: item.content,
          })
          const why =
            item.reason === 'version-note'
              ? '带版本号的过程记录不进常驻（会随每次升级增殖），已转存主题'
              : item.reason === 'entry-too-long'
                ? `超过单条 ${result.usage?.limit ? '' : ''}上限，已转存主题（原文完整保留）`
                : '常驻已满，已转存主题'
          diverted.push(written.ok ? `${why}「${written.slug}」` : `转存失败：${written.error}`)
        }
        const rewrote = (result.replaced ?? []).map((item) => `已合并覆盖旧条目：${item.preview}`)

        return {
          ok: true,
          text: [
            `已写入 ${target}（${result.entries.length} 条，${result.usage.used}/${result.usage.limit} 字符，${result.usage.percent}%）。`,
            `文件：${file}`,
            '从本轮起每轮的注入块都会带上新写入的条目（冻结快照之外的补丁），不用等下一个会话。',
            ...evictedSlugs.map((slug) => `容量满了：最久没被处理的一条已原文移出到主题「${slug}」，可搬回。`),
            ...twins.map((line) => `注意：${line}（同一事实只留一处）`),
            ...rewrote,
            ...diverted,
          ].join('\n'),
        }
      },
    }),
  )

  /**
   * 按需深挖：自动召回只给 3 篇标题；模型觉得不够时，用这个工具去捞正文片段。
   * 与召回共用同一个检索器与时间解析，避免两套答案。
   */
  if (config.lookup !== false) {
    const lookupChars = Number(config.lookupChars ?? 1200)
    const lookupLimit = Number(config.lookupLimit ?? 5)
    ctx.tools.register({
      name: 'memory_lookup',
      description:
        '在角色的主题库与常驻记忆里按关键词查原文，返回带日期的片段（只读）。当你不确定某件事是否记过、或自动召回只给了标题时用它；可传 since/until（YYYY-MM-DD）限定时间。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '要找的关键词或一句话（中文即可）' },
          since: { type: 'string', description: '可选：起始日期 YYYY-MM-DD' },
          until: { type: 'string', description: '可选：结束日期 YYYY-MM-DD' },
          limit: { type: 'number', description: '可选：最多几篇主题（默认 5）' },
        },
        required: ['query'],
      },
      // DSH 要求每个工具声明 output（0.2.2-rc.5 起缺失会整条注册失败）。
      output: {
        schema: { type: 'object' },
        render(_args, value) {
          const text = value && typeof value.text === 'string' ? value.text : ''
          return [{ type: 'text', text }]
        },
      },
      async execute(args, exec) {
        const agent = exec?.agent
        const persona = agent ? resolvePersonaSync(agent) : personaId
        const result = buildLookup(persona, String(args?.query ?? ''), {
          since: args?.since,
          until: args?.until,
          limit: Number(args?.limit ?? lookupLimit),
          chars: lookupChars,
          ttlDays: topicTtlDays,
        })
        if (!result.text) return { ok: false, text: 'query 不能为空' }
        return { ok: true, text: result.text }
      },
    })
  }

  return {
    /** Exposed for the roster/panel half and for tests. */
    personaId,
    memoryPath: memoryFile(personaId, 'memory'),
  }
}
