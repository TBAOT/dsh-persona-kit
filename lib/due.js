/**
 * 到期项（通用原语）：任何"该多久碰一次"的东西都能标 `due` 或 `cadence`，
 * 插件每轮算一次"哪些到期了"，只在**真有到期项时**才注入（≤3 行，≤200 字符）。
 *
 * 插件不认识"家长沟通"——它只认两个字段：
 *   due: 2026-12-15        明确日期，过了就算逾期
 *   cadence: quarterly     周期（weekly|monthly|quarterly|yearly），按上次接触时间推算
 */
import { entryHash, readEntriesSync, readMetaSync } from './store.js'
import { listTopicsSync } from './topics.js'

export const CADENCES = { weekly: 7, monthly: 30, quarterly: 90, yearly: 365 }
export const MAX_DUE_LINES = 3
export const MAX_DUE_CHARS = 200

const iso = (date) => new Date(date).toISOString().slice(0, 10)
const day = 86400000
const todayIso = () => iso(Date.now())

/** 解析 `YYYY-MM-DD`；非法返回 null。 */
export function parseDate(value) {
  const text = String(value ?? '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null
  return Number.isNaN(Date.parse(`${text}T00:00:00Z`)) ? null : text
}

/** 归一化周期：不在表里返回 ''。 */
export function parseCadence(value) {
  const key = String(value ?? '').trim().toLowerCase()
  return CADENCES[key] ? key : ''
}

/** 有 `due` 用 `due`；否则用"上次接触 + cadence"。返回 null 表示不参与到期提醒。 */
export function nextDue({ due, cadence, lastContact } = {}) {
  const explicit = parseDate(due)
  if (explicit) return explicit
  const period = parseCadence(cadence)
  const base = parseDate(lastContact)
  if (!period || !base) return null
  return iso(Date.parse(`${base}T00:00:00Z`) + CADENCES[period] * day)
}

/** 逾期天数：>0 已过期，0 今天，<0 还没到；无法判断返回 null。 */
export function overdueDays(next, today = todayIso()) {
  const target = parseDate(next)
  const now = parseDate(today)
  if (!target || !now) return null
  return Math.round((Date.parse(`${now}T00:00:00Z`) - Date.parse(`${target}T00:00:00Z`)) / day)
}

/** 收集角色的到期项（常驻条目 + 主题），按逾期天数降序。 */
export function collectDueItems(persona, { env = process.env, today = todayIso() } = {}) {
  const items = []
  const meta = readMetaSync(persona, env)
  for (const text of readEntriesSync(persona, 'memory', env)) {
    const record = meta.entries?.[entryHash(text)]
    if (!record) continue
    const next = nextDue({
      due: record.due,
      cadence: record.cadence,
      lastContact: record.lastContact ?? record.lastTouchedAt,
    })
    const overdue = overdueDays(next, today)
    if (overdue === null || overdue < 0) continue
    items.push({ kind: 'entry', name: String(record.preview ?? text).slice(0, 24), next, overdue, cadence: record.cadence ?? '' })
  }
  for (const topic of listTopicsSync(persona, env)) {
    const next = nextDue({ due: topic.due, cadence: topic.cadence, lastContact: topic.updated })
    const overdue = overdueDays(next, today)
    if (overdue === null || overdue < 0) continue
    items.push({ kind: 'topic', name: topic.slug, next, overdue, cadence: topic.cadence ?? '' })
  }
  return items.sort((left, right) => right.overdue - left.overdue)
}

/** 渲染成 ≤3 行、≤200 字符的提示块；没有到期项返回空串（不占提示词）。 */
export function renderDueBlock(items, { limit = MAX_DUE_LINES, maxChars = MAX_DUE_CHARS } = {}) {
  if (!Array.isArray(items) || !items.length) return ''
  const lines = items.slice(0, limit).map((item) => {
    const when = item.overdue === 0 ? '今天到期' : `逾期 ${item.overdue} 天`
    const cadence = item.cadence ? `，${item.cadence}` : ''
    return `- ${item.name}（${when}${cadence}）`
  })
  const text = ['到期项（要不要现在处理由你决定）：', ...lines].join('\n')
  return text.length > maxChars ? '' : text
}
