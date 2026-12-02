/**
 * 给实践场景题库打分：**答案级**，不只看检索到没有。
 *
 *   node scripts/score-work-suite.mjs --persona=思博机器人 [--show=5]
 *
 * 判分：一题算"答对"，只有当该题所有 must 片段都出现在**当轮会被注入的内容**里
 * （召回的主题正文片段 + 常驻条目）。只命中主题名不算。
 */
import { existsSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readEntriesSync } from '../lib/store.js'
import { listTopicsSync, renderTopicIndex } from '../lib/topics.js'
import { selectTopics, sliceFor } from '../lib/recall.js'

const arg = (name) => process.argv.find((item) => item.startsWith(`--${name}=`))?.split('=')[1]
const persona = arg('persona') ?? '思博机器人'
const show = Number(arg('show') ?? 5)

function main() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  const suiteFile = path.join(home, 'personas', persona, 'review', 'work-suite.json')
  if (!existsSync(suiteFile)) {
    console.error(`没有题库：${suiteFile}\n先跑 scripts/build-work-suite.mjs`)
    process.exit(1)
  }
  const suite = JSON.parse(readFileSync(suiteFile, 'utf8'))
  const topics = listTopicsSync(persona)
  const resident = [...readEntriesSync(persona, 'user'), ...readEntriesSync(persona, 'memory')]
  const residentText = resident.join('\n')
  const indexText = renderTopicIndex(topics, 6000)

  let answered = 0
  let reachable = 0
  let hit = 0
  let injected = 0
  const failures = []
  for (const item of suite.questions) {
    // 与运行时同一条路径：先选主题，再切片注入。
    const picked = selectTopics(String(item.question ?? ''), topics, { topN: 3, sliceChars: 240 })
    const context = `${picked.block ?? ''}\n${residentText}`
    // 第二口径：agent 拿到路径后还能 `read` 主题全文——那也算"够得着"。
    const pickedSlugs = new Set((picked.picks ?? []).map((topic) => topic.slug ?? topic))
    const fullText = `${topics
      .filter((topic) => pickedSlugs.has(topic.slug))
      .map((topic) => topic.body ?? '')
      .join('\n')}\n${residentText}`
    injected += context.length
    const anyHit = pickedSlugs.size > 0 || item.must.some((needle) => residentText.includes(needle))
    if (anyHit) hit += 1
    const missed = item.must.filter((needle) => !context.includes(needle))
    const unreachable = item.must.filter((needle) => !fullText.includes(needle))
    if (!missed.length) answered += 1
    if (!unreachable.length) reachable += 1
    else failures.push({ item, missed: unreachable, picked: [...pickedSlugs] })
  }

  const total = suite.questions.length
  console.log(`角色「${persona}」｜题库 ${total} 题（来自 Hermes「${suite.profile}」真实提问）`)
  console.log(`检索命中主题：${hit}/${total}（${Math.round((hit / total) * 100)}%）`)
  console.log(`**答案在注入内容里**：${answered}/${total}（${Math.round((answered / total) * 100)}%）— 严格口径`)
  console.log(`**答案够得着**（含按路径读主题全文）：${reachable}/${total}（${Math.round((reachable / total) * 100)}%）`)
  console.log(`平均注入字符：${Math.round(injected / total)}（含常驻 ${residentText.length} 字）`)
  console.log(`主题索引占用：${indexText.length} 字符`)

  if (failures.length) {
    console.log(`\n没答对的 ${failures.length} 题（前 ${Math.min(show, failures.length)} 条）：`)
    for (const failure of failures.slice(0, show)) {
      console.log(`  ✗ ${failure.item.question.slice(0, 46)}`)
      console.log(`    召回：${failure.picked.join('、') || '(无)'}`)
      console.log(`    缺：${failure.missed[0].slice(0, 40)}…`)
    }
  }
}

main()
