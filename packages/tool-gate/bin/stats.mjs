#!/usr/bin/env node
/**
 * 看一眼闸门到底省了多少：读 ~/.dsh/tool-gate/log.jsonl。
 *   node bin/stats.mjs [--days=7]
 */
import { existsSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
const file = path.join(home, 'tool-gate', 'log.jsonl')
const days = Number((process.argv.find((item) => item.startsWith('--days=')) ?? '').split('=')[1] ?? 0)

if (!existsSync(file)) {
  console.log(`还没有记录：${file}`)
  console.log('（闸门默认只度量；装好后正常用一段时间再看）')
  process.exit(0)
}

const since = days > 0 ? Date.now() - days * 86400000 : 0
const rows = readFileSync(file, 'utf8')
  .trim()
  .split('\n')
  .map((line) => {
    try {
      return JSON.parse(line)
    } catch {
      return null
    }
  })
  .filter(Boolean)
  .filter((row) => (since ? Date.parse(row.at ?? '') >= since : true))

let compressed = 0
let measured = 0
let saved = 0
let measuredWouldSave = 0
const byTool = new Map()
for (const row of rows) {
  if (row.mode === 'compress') {
    compressed += 1
    saved += Number(row.saved ?? 0)
  } else {
    measured += 1
    // 度量模式下 before 就是这条的原始大小；按默认「头 3000 + 尾 1500」估算可省
    measuredWouldSave += Math.max(0, Number(row.before ?? 0) - 4500)
  }
  const item = byTool.get(row.tool ?? 'unknown') ?? { count: 0, chars: 0 }
  item.count += 1
  item.chars += Number(row.before ?? 0)
  byTool.set(row.tool ?? 'unknown', item)
}

console.log(`记录 ${rows.length} 条${days ? `（近 ${days} 天）` : ''}`)
console.log(`已压缩：${compressed} 条，省 ${(saved / 1e3).toFixed(0)}K 字符`)
console.log(`仅度量：${measured} 条，按默认阈值本可省约 ${(measuredWouldSave / 1e3).toFixed(0)}K 字符`)
if (byTool.size) {
  console.log('\n体积最大的 5 个工具：')
  for (const [name, item] of [...byTool.entries()].sort((left, right) => right[1].chars - left[1].chars).slice(0, 5)) {
    console.log(`  ${name}: ${item.count} 条 / ${(item.chars / 1e3).toFixed(0)}K 字符`)
  }
}
if (compressed === 0 && measured > 0) {
  console.log('\n提示：现在只度量。确认要省这些字符，就把 maxChars 设成 8000 打开压缩。')
}
