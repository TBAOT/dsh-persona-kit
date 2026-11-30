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
import { deriveKeywords } from '../lib/aliases.js'
import { listTopicsSync, replaceTopic, topicsDir } from '../lib/topics.js'

const arg = (name) => process.argv.find((item) => item.startsWith(`--${name}=`))?.split('=')[1]
const persona = arg('persona') ?? '验证角色'
const applyList = (arg('apply') ?? '').split(',').map((item) => item.trim()).filter(Boolean)

/** 与 writeTopic 共用同一套推导（lib/aliases.js），保证脚本与运行时口径一致。 */
export const suggestAliases = (topic, limit = 6) => deriveKeywords(topic, limit)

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
  console.log(`主题目录：${path.join(topicsDir(persona), '')}`)
}
