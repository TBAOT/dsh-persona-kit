/**
 * 给"没有检索别名"的主题提候选别名。
 *
 * 别名只参与打分、不进索引，所以它对召回的收益是"白拿"的：用户换个词问，
 * 主题靠别名也能被捞到。默认 dry-run，只打印建议；`--apply=<slug,slug>` 才写入。
 *
 *   pnpm alias                       # 列所有缺别名的主题与建议
 *   pnpm alias --persona=验证角色
 *   pnpm alias --apply=letta-memfs,recall-root-cause
 */
import path from 'node:path'
import { listTopicsSync, readTopic, replaceTopic, topicsDir } from '../lib/topics.js'

const arg = (name) => process.argv.find((item) => item.startsWith(`--${name}=`))?.split('=')[1]
const persona = arg('persona') ?? '验证角色'
const applyList = (arg('apply') ?? '').split(',').map((item) => item.trim()).filter(Boolean)

const STOP = new Set([
  '一个', '这个', '那个', '我们', '他们', '可以', '就是', '不是', '没有', '已经', '还是', '因为', '所以',
  '现在', '之后', '之前', '一次', '一条', '所有', '需要', '如果', '以及', '并且', '然后', '但是',
  '是一个', '东西', '时候', '自己',
])

/** 从 slug / 摘要里挑候选别名：slug 分段 + 摘要按标点切出的短词。 */
export function suggestAliases(topic, limit = 6) {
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
  for (const part of String(topic.slug ?? '').split(/[-_.]/)) push(part)
  const summary = String(topic.summary ?? '')
  for (const chunk of summary.split(/[：:，,。；;、（）()\s]+/)) {
    push(chunk)
    // 「LongMemEval 数据集下载与 pnpm bench 跑分流程」这类长句，再按中英边界切一刀
    for (const piece of chunk.split(/(?<=[\u4e00-\u9fa5])(?=[A-Za-z])|(?<=[A-Za-z0-9])(?=[\u4e00-\u9fa5])/)) push(piece)
  }
  return out.slice(0, limit)
}

const topics = listTopicsSync(persona)
const missing = topics.filter((topic) => !(topic.keywords ?? []).length)

if (applyList.length) {
  let written = 0
  for (const slug of applyList) {
    const topic = missing.find((item) => item.slug === slug) ?? topics.find((item) => item.slug === slug)
    if (!topic) {
      console.error(`没有这篇主题：${slug}`)
      continue
    }
    const keywords = [...new Set([...(topic.keywords ?? []), ...suggestAliases(topic)])].slice(0, 8)
    const result = await replaceTopic(persona, { slug, body: topic.body, summary: topic.summary, keywords }, process.env)
    if (result.ok) {
      written += 1
      console.log(`✓ ${slug} → ${keywords.join('、')}`)
    } else {
      console.error(`✗ ${slug}：${result.error}`)
    }
  }
  console.log(`\n写入 ${written} 篇。`)
  process.exit(0)
}

console.log(`角色「${persona}」：共 ${topics.length} 篇，缺别名 ${missing.length} 篇${missing.length ? '：' : '。'}`)
for (const topic of missing) {
  console.log(`\n- ${topic.slug}（${topic.chars} 字）`)
  console.log(`  摘要：${String(topic.summary ?? '').slice(0, 40) || '(无摘要)'}`)
  console.log(`  建议：${suggestAliases(topic).join('、') || '(无可提)'}`)
}
if (missing.length) {
  console.log(`\n写入选定主题：pnpm alias --persona=${persona} --apply=slug1,slug2`)
  const dir = path.join(topicsDir(persona), '')
  console.log(`主题目录：${dir}`)
}
