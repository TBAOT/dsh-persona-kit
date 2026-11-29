/**
 * 从一句中文里认出"说的是哪段时间"。
 *
 * 主题正文按天分段（`## 2026-11-29`），所以时间问题应该落到**段落**上，而不是整篇主题。
 * 这里的输出只用于"加权 + 过滤"，认不出来就返回 null——宁可不加权，也不要瞎猜。
 */
const DAY = 86400000
/** 用本地年月日，避免 toISOString 的 UTC 偏移把日期挪一天。 */
const iso = (date) => {
  const local = new Date(date)
  return `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, '0')}-${String(local.getDate()).padStart(2, '0')}`
}
const startOfDay = (date) => {
  const copy = new Date(date)
  copy.setHours(0, 0, 0, 0)
  return copy
}

/** 周一为一周的开始（和中文习惯一致）。 */
const startOfWeek = (date) => {
  const copy = startOfDay(date)
  const day = copy.getDay() === 0 ? 7 : copy.getDay()
  return new Date(copy.getTime() - (day - 1) * DAY)
}

export function parseTimeRange(text, now = new Date()) {
  const query = String(text ?? '')
  if (!query.trim()) return null
  const today = startOfDay(now)
  const make = (since, until, label) => ({ since: iso(since), until: iso(until), label })

  if (/前天/.test(query)) return make(new Date(today.getTime() - 2 * DAY), new Date(today.getTime() - 2 * DAY), '前天')
  if (/昨天|昨日/.test(query)) return make(new Date(today.getTime() - DAY), new Date(today.getTime() - DAY), '昨天')
  if (/今天|今日/.test(query)) return make(today, today, '今天')

  const recent = /最近\s*(\d+)\s*(天|日|周|星期|个月|月)/.exec(query)
  if (recent) {
    const n = Math.max(1, Number(recent[1]))
    const unit = recent[2]
    const span = unit.includes('周') || unit.includes('星期') ? n * 7 : unit.includes('月') ? n * 30 : n
    return make(new Date(today.getTime() - (span - 1) * DAY), today, `最近 ${n} ${unit}`)
  }

  if (/上周|上个星期|上星期/.test(query)) {
    const thisWeek = startOfWeek(today)
    return make(new Date(thisWeek.getTime() - 7 * DAY), new Date(thisWeek.getTime() - DAY), '上周')
  }
  if (/本周|这周|这个星期|本星期/.test(query)) return make(startOfWeek(today), today, '本周')

  if (/上个月|上月/.test(query)) {
    const first = new Date(today.getFullYear(), today.getMonth() - 1, 1)
    const last = new Date(today.getFullYear(), today.getMonth(), 0)
    return make(first, last, '上个月')
  }
  if (/本月|这个月/.test(query)) {
    return make(new Date(today.getFullYear(), today.getMonth(), 1), today, '本月')
  }

  if (/去年/.test(query)) {
    const year = today.getFullYear() - 1
    return make(new Date(year, 0, 1), new Date(year, 11, 31), '去年')
  }
  if (/今年/.test(query)) return make(new Date(today.getFullYear(), 0, 1), today, '今年')

  const ym = /(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(query)
  if (ym) {
    const year = Number(ym[1])
    const month = Number(ym[2])
    if (month >= 1 && month <= 12) {
      if (ym[3]) {
        const day = Number(ym[3])
        const exact = new Date(year, month - 1, day)
        return make(exact, exact, ym[0])
      }
      return make(new Date(year, month - 1, 1), new Date(year, month, 0), `${year}-${String(month).padStart(2, '0')}`)
    }
  }

  const monthOnly = /(\d{1,2})\s*月/.exec(query)
  if (monthOnly) {
    const month = Number(monthOnly[1])
    if (month >= 1 && month <= 12) {
      // 没说年份：如果这个月还没到，就当作去年
      const year = month > today.getMonth() + 1 ? today.getFullYear() - 1 : today.getFullYear()
      return make(new Date(year, month - 1, 1), new Date(year, month, 0), `${year} 年 ${month} 月`)
    }
  }

  return null
}

/** 主题正文里的日期段落：`## 2026-11-29`。 */
export function bodySections(body) {
  const text = String(body ?? '')
  const out = []
  const pattern = /^##\s*(\d{4}-\d{2}-\d{2})[^\n]*$/gm
  const marks = [...text.matchAll(pattern)]
  if (!marks.length) return [{ date: null, text: text.trim() }]
  const head = text.slice(0, marks[0].index).trim()
  if (head) out.push({ date: null, text: head })
  marks.forEach((mark, index) => {
    const from = mark.index + mark[0].length
    const to = index + 1 < marks.length ? marks[index + 1].index : text.length
    out.push({ date: mark[1], text: text.slice(from, to).trim() })
  })
  return out
}

/** 日期是否落在区间内（含端点）。 */
export function inRange(date, range) {
  if (!range || !date) return false
  return date >= range.since && date <= range.until
}
