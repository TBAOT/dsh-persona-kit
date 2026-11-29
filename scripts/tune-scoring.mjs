/**
 * 评分参数扫描：同一套数据，比较 head/body 权重与长度归一化。
 *
 * 两个数据集同时看，避免拿一个调好、另一个崩掉：
 *   - probe 14 题（真实会话提问，中文，67 篇库）
 *   - LongMemEval 60 题（英文公开集，每题独立语料）
 *
 *   node scripts/tune-scoring.mjs
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { listTopicsSync } from '../lib/topics.js'
import { rankTopics } from '../lib/recall.js'
import { parseRows, scoreRow } from './bench.mjs'

const probeFile = path.resolve('test/probe/questions.json')
const benchFile = path.resolve('bench-data/longmemeval.jsonl')
const benchHome = path.resolve('bench-data/home-longmemeval_s_cleaned-json')

const grid = []
for (const [head, body] of [
  [0.7, 0.3],
  [0.85, 0.15],
  [1, 0],
]) {
  for (const beta of [0, 0.3, 0.6]) grid.push({ headWeight: head, bodyWeight: body, beta })
}

// ── probe ──
const suite = JSON.parse(readFileSync(probeFile, 'utf8'))
const probeTopics = listTopicsSync('验证角色')

function probeHit(options) {
  let hit = 0
  for (const item of suite.questions) {
    const ranked = rankTopics(item.q, probeTopics, 3, options)
    const top = ranked[0]?.topic.slug
    const expected = item.expect == null ? null : Array.isArray(item.expect) ? item.expect : [item.expect]
    if (expected == null) {
      if (!ranked.length || ranked[0].score < 0.35) hit += 1
    } else if (expected.includes(top)) {
      hit += 1
    }
  }
  return hit / suite.questions.length
}

// ── LongMemEval ──
const benchRows = parseRows(readFileSync(benchFile, 'utf8')).rows
process.env.DSH_HOME = benchHome
const benchLibs = new Map()
for (const row of benchRows) benchLibs.set(row.persona, listTopicsSync(row.persona))

function benchStats(options) {
  let hit1 = 0
  let hit5 = 0
  for (const row of benchRows) {
    const topics = benchLibs.get(row.persona) ?? []
    const result = scoreRow(row, topics, { topN: 5, budget: 400, ...options })
    if (result.at1) hit1 += 1
    if (result.atN) hit5 += 1
  }
  return { hit1: hit1 / benchRows.length, hit5: hit5 / benchRows.length }
}

console.log('| head/body | beta | probe | LME hit@1 | LME hit@5 |')
console.log('|---|---|---|---|---|')
for (const options of grid) {
  const p = probeHit(options)
  const b = benchStats(options)
  console.log(
    `| ${options.headWeight}/${options.bodyWeight} | ${options.beta} | ${Math.round(p * 100)}% | ${Math.round(b.hit1 * 100)}% | ${Math.round(b.hit5 * 100)}% |`,
  )
}
