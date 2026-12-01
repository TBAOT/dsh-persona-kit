/**
 * `pnpm extract-stats` — 复盘抽取质量的报表（只读）。
 *
 *   pnpm extract-stats                     # 默认角色「验证角色」
 *   pnpm extract-stats --persona=论文
 *   pnpm extract-stats --since=2026-11-30  # 只看某天之后
 *
 * 口径：
 * - `facts` 只有 0.41.0 起才有，所以"抽取"几行只统计有 facts 的轮次；
 * - "落库"= applied 里 target 为 user/memory 的条数（topic 不算常驻）；
 * - "过程记录"是启发式判定，只用于看趋势。
 */
import { collectStats, formatExtractionLine, looksLikeProcess } from '../lib/extract.js'

const arg = (name) => process.argv.find((item) => item.startsWith(`--${name}=`))?.split('=')[1]
const persona = arg('persona') ?? '验证角色'
const since = arg('since') ?? ''

const stats = collectStats(persona, { since })
const pct = (a, b) => (b > 0 ? `${Math.round((a / b) * 100)}%` : '—')

console.log(`角色「${persona}」${since ? `（${since} 之后）` : ''}`)
console.log(
  `日志 ${stats.rounds} 轮｜写入 ${stats.applied} 次（常驻 ${stats.resident} · 主题 ${stats.topics}）｜被拒 ${stats.rejected} 次`,
)
if (stats.rejectReasons.length) {
  console.log(`被拒原因：${stats.rejectReasons.map(([key, count]) => `${key}×${count}`).join('、')}`)
}
if (stats.redirects) {
  console.log(`改道写主题：${stats.redirects} 次（${stats.redirectReasons.map(([key, count]) => `${key}×${count}`).join('、')}）`)
}

console.log('')
if (!stats.factRounds) {
  console.log('抽取段（facts）：这段时间没有记录（0.41.0 起才有），先攒几轮再看。')
} else {
  console.log(`抽取段（${stats.factRounds} 轮有 facts）`)
  console.log(`  抽到 facts：${stats.facts} 条（平均 ${(stats.facts / stats.factRounds).toFixed(1)}/轮）`)
  console.log(`  落库 ops：${stats.ops} 条（落库率 ${pct(stats.ops, stats.facts)}）`)
  // 落库率的分母含"想写但被每轮上限截掉"的事实，所以要单独标出顶上限的轮次。
  console.log(
    `  每轮落库条数分布：${stats.opsDistribution.map(([count, rounds]) => `${count} 条×${rounds} 轮`).join('、')}`,
  )
  if (stats.cappedRounds) console.log(`  顶到每轮上限的轮次：${stats.cappedRounds}（这些轮次的"没落库"是被截断，不是判断）`)
  if (stats.droppedOps) {
    const share = Math.round((stats.droppedJudgement / stats.droppedOps) * 100)
    console.log(`  被截掉的尾巴：${stats.droppedOps} 条，其中像判据的 ${stats.droppedJudgement} 条（${share}%）`)
    for (const sample of stats.droppedSamples) console.log(`    · ${sample}`)
    console.log(
      share >= 50
        ? '    → 判据占多数：值得把每轮上限提上去（或让模型优先写判据）'
        : '    → 多为细节：保持上限，逼它把细节写进主题',
    )
  }
  console.log(`  抽到但没落库：${stats.factOnlyRounds} 轮｜op 指不回 fact（orphanOps）：${stats.orphanOps}`)
  console.log(
    `  常驻写入里的「过程记录」占比（启发式）：${pct(stats.processLike, stats.residentWrites)}（${stats.processLike}/${stats.residentWrites}）`,
  )
  // 老数据会把比例拉高：拦截上线后写的东西才代表现状，所以单列最近几条。
  console.log('  最近 5 条常驻写入（看拦截后是否变干净）：')
  for (const text of stats.recentResident) {
    console.log(`    ${looksLikeProcess(text) ? '✗' : '✓'} ${text.replace(/\s+/g, ' ').slice(0, 66)}`)
  }
}
console.log('')
console.log(`一行摘要（pnpm health 也打这句）：${formatExtractionLine(stats)}`)
