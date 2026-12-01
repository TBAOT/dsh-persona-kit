/**
 * 抽取质量统计：读 `review/log.jsonl`，回答"抽了多少、落了多少、为什么没落、拦住了多少"。
 *
 * 只读，不写任何文件。`pnpm extract-stats` 打印它，`pnpm health` 每次顺带打一行摘要——
 * 验收不该等人提醒才做。
 */
import { existsSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const PROCESS_HINT = [
  /\d+\.\d+\.\d+/, // 版本号
  /改成|加了|新增了|挪到|重写了/, // 过程动词
  /[A-Za-z]:\\/, // 绝对路径
  /\bpnpm\b|\bnode\b|\bgit\b/, // 命令
  /\d+ 项测试|\d+ 条测试/, // 测试条数
]

/** 启发式：像"我们改了什么"的过程记录，而不是判据。只用于看趋势，不当作精确分类。 */
export function looksLikeProcess(text) {
  return PROCESS_HINT.some((pattern) => pattern.test(String(text ?? '')))
}

const readRecords = (file) => {
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line)
      } catch {
        return null
      }
    })
    .filter(Boolean)
}

/** @returns 统计对象；调用方决定怎么打印 */
export function collectStats(persona, options = {}) {
  const home = options.home ?? process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh')
  const since = String(options.since ?? '')
  const records = readRecords(path.join(home, 'personas', persona, 'review', 'log.jsonl')).filter(
    (record) => !since || String(record.at ?? '') >= since,
  )

  const applied = records.flatMap((record) => record.applied ?? [])
  const resident = applied.filter((item) => item.target === 'user' || item.target === 'memory')
  const topics = applied.filter((item) => item.target === 'topic')
  const rejected = records.flatMap((record) => record.rejected ?? [])
  const withFacts = records.filter((record) => Array.isArray(record.facts))
  const facts = withFacts.reduce((sum, record) => sum + record.facts.length, 0)
  const ops = withFacts.reduce((sum, record) => sum + (Array.isArray(record.ops) ? record.ops.length : 0), 0)
  const orphans = records.reduce((sum, record) => sum + Number(record.orphanOps ?? 0), 0)
  const redirects = records.flatMap((record) => record.redirectedToTopic ?? [])
  const residentContents = withFacts
    .flatMap((record) => (record.ops ?? []).filter((op) => op?.target === 'user' || op?.target === 'memory'))
    .map((op) => String(op.content ?? ''))
  // 每轮落了几条：这个分布比"落库率"更能说明问题。
  // 顶到上限的轮次里，分母包含"想写但被截断"的事实——不算判断失误。
  const opsDistribution = new Map()
  for (const record of withFacts) {
    const count = (record.ops ?? []).length
    opsDistribution.set(count, (opsDistribution.get(count) ?? 0) + 1)
  }
  const cappedRounds = records.filter((record) => record.cappedOps).length
  const maxOpsSeen = withFacts.reduce((top, record) => Math.max(top, (record.ops ?? []).length), 0)
  // 被每轮上限截掉的尾巴：判据 vs 细节。这决定"该升上限还是该逼它写主题"。
  const droppedOps = records.flatMap((record) => record.cappedOps?.dropped ?? [])
  const droppedJudgement = droppedOps.filter((item) => !looksLikeProcess(item.preview)).length

  const byReason = (list, key) => {
    const map = new Map()
    for (const item of list) {
      const name = key(item)
      map.set(name, (map.get(name) ?? 0) + 1)
    }
    return [...map.entries()].sort((left, right) => right[1] - left[1])
  }

  return {
    rounds: records.length,
    applied: applied.length,
    resident: resident.length,
    topics: topics.length,
    rejected: rejected.length,
    rejectReasons: byReason(rejected, (item) =>
      item.reason ?? (String(item.error ?? '').includes('超过单条') ? 'entry-too-long' : 'other'),
    ),
    factRounds: withFacts.length,
    facts,
    ops,
    orphanOps: orphans,
    redirects: redirects.length,
    redirectReasons: byReason(redirects, (item) => String(item.reason ?? 'unknown')),
    processLike: residentContents.filter(looksLikeProcess).length,
    residentWrites: residentContents.length,
    recentResident: residentContents.slice(-5),
    opsDistribution: [...opsDistribution.entries()].sort((left, right) => left[0] - right[0]),
    cappedRounds,
    maxOpsSeen,
    droppedOps: droppedOps.length,
    droppedJudgement,
    droppedSamples: droppedOps.slice(-6).map((item) => item.preview),
    factOnlyRounds: withFacts.filter((record) => record.facts.length > 0 && (record.ops ?? []).length === 0).length,
  }
}

/** 一行摘要，供 `pnpm health` 用。 */
export function formatExtractionLine(stats) {
  if (!stats.factRounds) return '抽取质量：还没有 facts 记录（0.41 起才有），再跑几轮再看'
  const rate = stats.facts ? Math.round((stats.ops / stats.facts) * 100) : 0
  const redirects = stats.redirectReasons.length
    ? `（${stats.redirectReasons.map(([key, count]) => `${key}×${count}`).join('、')}）`
    : ''
  const process = stats.residentWrites ? Math.round((stats.processLike / stats.residentWrites) * 100) : 0
  return `抽取质量：${stats.factRounds} 轮 / ${stats.facts} facts / 落库 ${rate}% / 编造 ${stats.orphanOps} / 改道 ${stats.redirects}${redirects} / 过程记录占常驻写入 ${process}%`
}
