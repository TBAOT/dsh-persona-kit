import { readFileSync } from 'node:fs'
import path from 'node:path'
import { parseRows, scoreRow } from './bench.mjs'
import { listTopicsSync } from '../lib/topics.js'

process.env.DSH_HOME = path.resolve('bench-data/home-longmemeval_s_cleaned-json')
const rows = parseRows(readFileSync('bench-data/longmemeval.jsonl', 'utf8')).rows

const byType = new Map()
let chars = 0
let ms = 0
for (const row of rows) {
  const topics = listTopicsSync(row.persona)
  const result = scoreRow(row, topics, { topN: 5, budget: 400 })
  chars += result.chars
  ms += result.ms
  const key = row.split ?? 'unknown'
  const bucket = byType.get(key) ?? { n: 0, hit1: 0, hit5: 0 }
  bucket.n += 1
  if (result.at1) bucket.hit1 += 1
  if (result.atN) bucket.hit5 += 1
  byType.set(key, bucket)
}

console.log('| 题型 | 题数 | hit@1 | hit@5 |')
console.log('|---|---|---|---|')
for (const [type, bucket] of [...byType.entries()].sort()) {
  console.log(`| ${type} | ${bucket.n} | ${Math.round((bucket.hit1 / bucket.n) * 100)}% | ${Math.round((bucket.hit5 / bucket.n) * 100)}% |`)
}
const total = rows.length
const hit1 = [...byType.values()].reduce((sum, b) => sum + b.hit1, 0)
const hit5 = [...byType.values()].reduce((sum, b) => sum + b.hit5, 0)
console.log(`| **合计** | ${total} | ${Math.round((hit1 / total) * 100)}% | ${Math.round((hit5 / total) * 100)}% |`)
console.log(`\n平均注入 ${Math.round(chars / total)} 字符；平均耗时 ${(ms / total).toFixed(1)}ms`)
