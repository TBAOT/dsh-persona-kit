/**
 * 从 slug / 摘要里推检索别名。
 *
 * 别名只参与召回打分、不进提示词索引，所以它是"白拿"的信号：用户换个词问，主题也有机会被捞到。
 * 复盘轮新开的主题往往没写 keywords——没有它，那篇主题只能靠摘要里的原词命中。
 *
 * 这条规则不引入外部数据，纯文本切分，可预期、可测试。
 */
const STOP = new Set([
  '一个', '这个', '那个', '我们', '他们', '可以', '就是', '不是', '没有', '已经', '还是', '因为', '所以',
  '现在', '之后', '之前', '一次', '一条', '所有', '需要', '如果', '以及', '并且', '然后', '但是',
  '是一个', '东西', '时候', '自己', '我们可以', '你们可以', '他们可以', '之类的', '这么', '那么',
])

/** @returns {string[]} 最多 limit 个候选别名（不含重复、不含口语词） */
export function deriveKeywords(topic, limit = 6) {
  const out = []
  const push = (word) => {
    const text = String(word ?? '').trim()
    if (!text || text.length < 2) return
    const cjk = /[\u4e00-\u9fa5]/.test(text)
    if (cjk ? text.length > 6 : text.length > 15) return
    if (/^\d+$/.test(text) || STOP.has(text)) return
    if (/[与和的了吗是在把给对]$/.test(text)) return
    if (cjk && /[与和]/.test(text)) return
    if (out.includes(text)) return
    out.push(text)
  }
  for (const part of String(topic?.slug ?? '').split(/[-_.]/)) push(part)
  const summary = String(topic?.summary ?? '')
  for (const chunk of summary.split(/[：:，,。；;、（）()\s]+/)) {
    push(chunk)
    // 「LongMemEval 数据集下载与 pnpm bench 跑分流程」这类长句，再按中英边界切一刀
    for (const piece of chunk.split(/(?<=[\u4e00-\u9fa5])(?=[A-Za-z])|(?<=[A-Za-z0-9])(?=[\u4e00-\u9fa5])/)) push(piece)
  }
  return out.slice(0, limit)
}
