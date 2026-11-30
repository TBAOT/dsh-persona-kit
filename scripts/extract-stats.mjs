/**
 * 复盘抽取统计：从 review/log.jsonl 算出"抽多少、落多少、为什么没落、落的是不是过程记录"。
 *
 *   pnpm extract-stats                      # 默认角色：「验证角色」
 *   pnpm extract-stats --persona=论文
 *   pnpm extract-stats --since=2026-11-30   # 只看某天之后（默认全部）
 *
 * 口径说明：
 * - `facts` 只有 0.41.0 起才有，所以"抽取"那几行只统计有 facts 的轮次；
 * - "落库"= applied 里 target 为 user/memory 的条数（topic 不算常驻）；
 * - "过程记录"是**启发式判定**（含版本号 / 「改成」「加了」/ 绝对路径 / 命令），只用于看趋势，不当作精确分类。
 */
import { readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const arg = (name) => process.argv.find((item) => item.startsWith(`--${name}=`))?.split('=')[1]
const persona = arg('persona') ?? '验证角色'
const since = arg('since') ?? ''
const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
const file = path.join(home, 'personas', persona, 'review', 'log.jsonl')

const lines = readFileSync(file, 'utf8').trim().split('\n').filter(Boolean)
const records = lines
  .map((line) => {
    try {
      return JSON.parse(line)
    } catch {
      return null
    }
  })
  .filter(Boolean)
  .filter((record) => !since || String(record.at ?? '') >= since)

const PROCESS_HINT = [
  /\d+\.\d+\.\d+/, // 版本号
  /改成|加了|新增了|挪到|重写了/, // 过程动词
  /[A-Za-z]:\\/, // 绝对路径
  /\bpnpm\b|\bnode\b|\bgit\b/, // 命令
  /\d+ 项测试|\d+ 条测试/, // 测试条数
]
const looksLikeProcess = (text) => PROCESS_HINT.some((pattern) => pattern.test(String(text ?? '')))

const applied = records.flatMap((record) => record.applied ?? [])
const resident = applied.filter((item) => item.target === 'user' || item.target === 'memory')
const topics = applied.filter((item) => item.target === 'topic')
const rejected = records.flatMap((record) => record.rejected ?? [])
const withFacts = records.filter((record) => Array.isArray(record.facts))
const factsTotal = withFacts.reduce((sum, record) => sum + record.facts.length, 0)
const opsTotal = withFacts.reduce((sum, record) => sum + (Array.isArray(record.ops) ? record.ops.length : 0), 0)
const factOnlyRounds = withFacts.filter((record) => record.facts.length > 0 && (record.ops ?? []).length === 0)
const orphans = records.reduce((sum, record) => sum + Number(record.orphanOps ?? 0), 0)
// 被改道进主题的条目（版本号 / 超长）：这数字是"常驻没被过程记录污染"的证据。
const redirects = records.flatMap((record) => record.redirectedToTopic ?? [])
const redirectReasons = new Map()
for (const item of redirects) redirectReasons.set(item.reason, (redirectReasons.get(item.reason) ?? 0) + 1)

// 写入内容的过程记录占比：用 ops 的 content（常驻条目）判定
const residentContents = withFacts
  .flatMap((record) => (record.ops ?? []).filter((op) => op?.target === 'user' || op?.target === 'memory'))
  .map((op) => String(op.content ?? ''))
const processLike = residentContents.filter(looksLikeProcess)

const rejectReasons = new Map()
for (const item of rejected) {
  const key = item.reason ?? (String(item.error ?? '').includes('超过单条') ? 'entry-too-long' : 'other')
  rejectReasons.set(key, (rejectReasons.get(key) ?? 0) + 1)
}

const pct = (a, b) => (b > 0 ? `${Math.round((a / b) * 100)}%` : '—')

console.log(`角色「${persona}」${since ? `（${since} 之后）` : ''}`)
console.log(`日志 ${records.length} 轮｜写入 ${applied.length} 次（常驻 ${resident.length} · 主题 ${topics.length}）｜被拒 ${rejected.length} 次`)
if (rejectReasons.size) {
  console.log(`被拒原因：${[...rejectReasons.entries()].map(([key, count]) => `${key}×${count}`).join('、')}`)
}
if (redirects.length) {
  console.log(`改道写主题：${redirects.length} 次（${[...redirectReasons.entries()].map(([key, count]) => `${key}×${count}`).join('、')}）`)
}

console.log('')
if (!withFacts.length) {
  console.log('抽取段（facts）：这段时间没有记录（0.41.0 起才有），先攒几轮再看。')
} else {
  console.log(`抽取段（${withFacts.length} 轮有 facts）`)
  console.log(`  抽到 facts：${factsTotal} 条（平均 ${(factsTotal / withFacts.length).toFixed(1)}/轮）`)
  console.log(`  落库 ops：${opsTotal} 条（落库率 ${pct(opsTotal, factsTotal)}）`)
  console.log(`  抽到但没落库：${factOnlyRounds.length} 轮`)
  console.log(`  op 指不回 fact（orphanOps）：${orphans} 条`)
  if (factOnlyRounds.length) {
    const whys = factOnlyRounds.map((record) => String(record.why ?? '').trim()).filter(Boolean)
    for (const why of whys.slice(0, 5)) console.log(`    · why: ${why.slice(0, 80)}`)
  }
  console.log(`  写入常驻里的「过程记录」占比（启发式）：${pct(processLike.length, residentContents.length)}（${processLike.length}/${residentContents.length}）`)
  for (const text of processLike.slice(0, 5)) console.log(`    ✗ ${String(text).slice(0, 70)}`)

  // 老数据会把比例拉高：拦截机制上线后写的东西才代表现状，所以单列最近几条。
  console.log('  最近 5 条常驻写入（看拦截后是否变干净）：')
  for (const op of withFacts.flatMap((record) => record.ops ?? []).filter((op) => op?.target === 'user' || op?.target === 'memory').slice(-5)) {
    const text = String(op.content ?? '').replace(/\s+/g, ' ')
    console.log(`    ${looksLikeProcess(text) ? '✗' : '✓'} ${text.slice(0, 66)}`)
  }
}

console.log('')
console.log('按天分布（常驻写入 / 被拒）：')
const byDay = new Map()
for (const record of records) {
  const day = String(record.at ?? '').slice(0, 10) || 'unknown'
  const bucket = byDay.get(day) ?? { resident: 0, rejected: 0, facts: 0 }
  for (const item of record.applied ?? []) if (item.target === 'user' || item.target === 'memory') bucket.resident += 1
  bucket.rejected += (record.rejected ?? []).length
  bucket.facts += Array.isArray(record.facts) ? record.facts.length : 0
  byDay.set(day, bucket)
}
for (const [day, bucket] of [...byDay.entries()].sort()) {
  console.log(`  ${day}  常驻 +${bucket.resident}  被拒 ${bucket.rejected}  facts ${bucket.facts}`)
}
