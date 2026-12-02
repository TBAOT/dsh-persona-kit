/**
 * 把"已完成事项的历史记录"标成 `status: archived`：
 * 面板里照旧能看到，但**不再进提示词索引**，把索引预算让给每天要查的主题。
 *
 *   node scripts/archive-topics.mjs --persona=验证角色             # 预演：列出将归档哪些、能省多少
 *   node scripts/archive-topics.mjs --persona=验证角色 --apply     # 真写（先备份）
 *   node scripts/archive-topics.mjs --persona=验证角色 --apply --restore=slug1,slug2   # 反悔
 *
 * 只改 front matter 的 status 行，正文一字不动。
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { listTopicsSync, renderTopicIndex } from '../lib/topics.js'

/** 历史记录型主题：项目做完了、数字过期了、留档价值大于检索价值。 */
export const HISTORICAL = [
  /^会话摘要-/,
  /^memory-(gaps|cleanup|optimization|kit-roadmap|kit-0-|policy-plan|library-gaps|system-gaps|eval|positioning)/,
  /^panel-(sample|backlog|redesign|two-level|fact-list)/,
  /^repo-/,
  /^dsh-home-backup/,
  /^dsh-trash-backup/,
  /^archive-persona-cleanup/,
  /^demo-role/,
  /^plan-0/,
  /^legacy-session-corpus$/,
  /^记忆方案文档$/,
  /^迁移脚本$/,
  /^v0\d/,
  /^0-\d\d-/,
]

/** 明确要留着的：虽然看起来像历史记录，但仍在被引用/仍在议题上。 */
export const KEEP = new Set([
  'memory-eval',
  '记忆方案文档',
  'memory-positioning',
  '0-52-索引与归档',
  'memory-write-reject-policy',
  'memory-storage-layout',
])

export const isHistorical = (slug) => !KEEP.has(String(slug ?? '')) && HISTORICAL.some((pattern) => pattern.test(String(slug ?? '')))

const arg = (name) => process.argv.find((item) => item.startsWith(`--${name}=`))?.split('=')[1]
const flag = (name) => process.argv.includes(`--${name}`)
const localIso = () => new Date().toLocaleString('sv-SE').replace(' ', 'T')

function main() {
  const persona = arg('persona') ?? '验证角色'
  const apply = flag('apply')
  const restore = arg('restore')?.split(',').map((item) => item.trim()).filter(Boolean) ?? []
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  const topicsDir = path.join(home, 'personas', persona, 'topics')
  if (!existsSync(topicsDir)) {
    console.error(`没有主题目录：${topicsDir}`)
    process.exit(1)
  }

  const topics = listTopicsSync(persona)
  const targets = restore.length
    ? topics.filter((topic) => restore.includes(topic.slug))
    : topics.filter((topic) => isHistorical(topic.slug) && String(topic.status ?? '') !== 'archived')

  const before = renderTopicIndex(topics, 6000).length
  const after = renderTopicIndex(
    topics.map((topic) =>
      targets.some((item) => item.slug === topic.slug) && !restore.length ? { ...topic, status: 'archived' } : topic,
    ),
    6000,
  ).length

  console.log(`角色「${persona}」｜主题 ${topics.length} 篇｜索引 ${before} 字符`)
  console.log(restore.length ? `将取消归档 ${targets.length} 篇：` : `将归档 ${targets.length} 篇（历史记录型）：`)
  for (const topic of targets) console.log(`  · ${topic.slug}｜${topic.summary || '(无摘要)'}`)
  console.log(`归档后索引预计 ${after} 字符（省 ${before - after}）`)

  if (!apply) {
    console.log('\n（预演，没有改任何文件。确认后加 --apply）')
    return
  }
  if (!targets.length) return

  const stamp = localIso().slice(0, 19).replace(/[:T]/g, '-')
  const backup = path.join(home, 'trash', `${stamp}-topics-before-archive`)
  mkdirSync(backup, { recursive: true })

  for (const topic of targets) {
    const file = path.join(topicsDir, `${topic.slug}.md`)
    if (!existsSync(file)) continue
    copyFileSync(file, path.join(backup, `${topic.slug}.md`))
    const text = readFileSync(file, 'utf8')
    const next = restore.length ? setStatus(text, '') : setStatus(text, 'archived')
    if (next !== text) writeFileSync(file, next, 'utf8')
  }
  console.log(`已处理 ${targets.length} 篇｜备份在 ${backup}`)
  const now = renderTopicIndex(listTopicsSync(persona), 6000).length
  console.log(`索引现在 ${now} 字符`)
}

/** 在 front matter 里设置/清除 status 行（没有 front matter 就补一个）。 */
export function setStatus(text, status) {
  const source = String(text ?? '').replace(/^\uFEFF/, '')
  if (!source.startsWith('---')) {
    return status ? `---\nstatus: ${status}\n---\n${source}` : source
  }
  const end = source.indexOf('\n---', 3)
  if (end < 0) return source
  const head = source.slice(3, end)
  const body = source.slice(end)
  const lines = head.split(/\r?\n/).filter((line) => !/^status\s*:/.test(line))
  if (status) lines.push(`status: ${status}`)
  return `---${lines.join('\n')}${body}`
}

main()
