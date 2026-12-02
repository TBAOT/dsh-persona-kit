/**
 * 从 Hermes 的一个 profile 导入"工作记忆 + 技能"到 DSH 的某个角色。
 *
 *   node scripts/import-hermes.mjs --profile=sales --persona=思博机器人            # 预演（默认，不写盘）
 *   node scripts/import-hermes.mjs --profile=sales --persona=思博机器人 --apply    # 真写（先备份到 trash）
 *
 * 迁移规则（不是照搬，是按我们自己的记忆模型落位）：
 *   - MEMORY.md 的每个 `## 小节`（`§` 分隔）→ 一篇主题，原文保留；
 *   - 小节里的句子拆成 ≤120 字的条目，只把**判据/约定**放常驻，过程记录留在主题里；
 *   - USER.md → 用户画像候选（人工挑，别把接口约定塞进画像）；
 *   - SOUL.md → 一篇「角色定位」主题；
 *   - 技能：按**每个 SKILL.md 所在目录**为单位复制；跳过没有 description 的、跳过与平台技能重名的；
 *     一律排除 .git / node_modules / .hub 等脏目录。
 *
 * 幂等：主题走 writeTopic（内容已存在会 skipped），常驻走 applyOperations（相似会合并）。
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseFrontmatter } from '../lib/skills.js'
import { applyOperations, entryHash, parseEntries, readEntriesSync, writeEntries } from '../lib/store.js'
import { writeTopic, listTopicsSync } from '../lib/topics.js'
import { looksLikeProcess } from '../lib/extract.js'
import { similarity } from '../lib/store.js'

/** DSH 自带的平台技能名：与它们重名的私有技能会被"层内同名"规则吃掉，所以不迁。 */
export const PLATFORM_SKILLS = [
  'caveman',
  'diagnose-windows-sandbox-acl',
  'dsh-doc',
  'frontend-design',
  'office',
  'office-docx',
  'office-pptx',
  'office-xlsx',
  'webapp-testing',
]

const ENTRY_MAX = 120
const DIRTY = new Set(['.git', 'node_modules', '.hub', '.locks', '.github', '.claude-plugin', '.codex-plugin', '.agents'])

/** 按 `§` 行切段，并读出 `## 标题`。 */
export function chunkSections(text) {
  return String(text ?? '')
    .split(/\r?\n§\r?\n/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => ({
      heading: /^##\s+(.+)$/m.exec(part)?.[1]?.trim() ?? '',
      body: part,
      chars: part.replace(/\s+/g, '').length,
    }))
}

/** 段落里可以进常驻的句子：≤120 字、不是过程记录。 */
export function residentCandidates(sections, { max = ENTRY_MAX } = {}) {
  const out = []
  for (const section of sections) {
    for (const raw of section.body.split(/\n+/)) {
      const line = raw.replace(/^[-*]\s*/, '').replace(/^##\s+.*$/, '').trim()
      // 短判据是真实存在的（「先备份再删」这种），门槛别设太高；8 字以下多半是标签。
      if (line.length < 8 || line.length > max) continue
      if (looksLikeProcess(line)) continue
      out.push({ content: line, section: section.heading || '(无标题)' })
    }
  }
  return out
}

/** 递归找出所有 SKILL.md 所在目录。 */
export function scanSkills(root, depth = 0) {
  if (depth > 4 || !existsSync(root)) return []
  let items = []
  try {
    items = readdirSync(root, { withFileTypes: true })
  } catch {
    return []
  }
  const found = []
  if (items.some((item) => item.isFile() && item.name === 'SKILL.md')) {
    const file = path.join(root, 'SKILL.md')
    const { meta } = parseFrontmatter(readFileSync(file, 'utf8'))
    found.push({
      dir: root,
      rel: '',
      name: String(meta.name ?? '').trim(),
      description: String(meta.description ?? '').trim(),
      whenToUse: String(meta.whenToUse ?? '').trim(),
    })
  }
  for (const item of items) {
    if (!item.isDirectory() || DIRTY.has(item.name)) continue
    const next = path.join(root, item.name)
    for (const child of scanSkills(next, depth + 1)) {
      found.push({ ...child, rel: path.relative(root, child.dir) })
    }
  }
  return found
}

/** 迁移哪些技能：缺 description 的不要，与平台同名的不要。 */
export function selectSkills(skills, { platform = PLATFORM_SKILLS } = {}) {
  const keep = []
  const skipped = []
  for (const skill of skills) {
    const name = skill.name || path.basename(skill.dir)
    if (!skill.description) {
      skipped.push({ name, reason: '没有 description' })
      continue
    }
    if (platform.includes(name)) {
      skipped.push({ name, reason: '与平台技能重名' })
      continue
    }
    keep.push({ ...skill, name })
  }
  return { keep, skipped }
}

/**
 * 新旧主题的冲突检测：题面/摘要/正文相似度 ≥0.5 就算"讲同一件事"。
 * 只报告、不删除——旧主题里可能有新文档没有的内容，留给人决定。
 */
export function findTopicConflicts(sections, existingTopics, { threshold = 0.5 } = {}) {
  const conflicts = []
  for (const section of sections) {
    let best = { score: 0, slug: '' }
    for (const topic of existingTopics) {
      const score = similarity(section.body, `${topic.slug} ${topic.summary ?? ''} ${topic.body ?? ''}`)
      if (score > best.score) best = { score, slug: topic.slug }
    }
    if (best.score >= threshold) {
      conflicts.push({ heading: section.heading || '(无标题)', slug: best.slug, score: Number(best.score.toFixed(2)) })
    }
  }
  return conflicts
}

const arg = (name) => process.argv.find((item) => item.startsWith(`--${name}=`))?.split('=')[1]

function hermesProfile(profile) {
  return path.join(process.env.LOCALAPPDATA ?? '', 'Hermes', 'profiles', profile)
}

function localIso() {
  return new Date().toLocaleString('sv-SE').replace(' ', 'T')
}

async function main() {
  const apply = process.argv.includes('--apply')
  const profile = arg('profile') ?? 'sales'
  const persona = arg('persona') ?? '思博机器人'
  const src = hermesProfile(profile)
  if (!existsSync(src)) {
    console.error(`找不到 Hermes profile：${src}`)
    process.exit(1)
  }

  const read = (rel) => {
    const file = path.join(src, rel)
    return existsSync(file) ? readFileSync(file, 'utf8') : ''
  }
  const memSections = chunkSections(read('memories/MEMORY.md'))
  const userSections = chunkSections(read('memories/USER.md'))
  const soul = read('SOUL.md')

  const residents = residentCandidates(memSections)
  const userCandidates = residentCandidates(userSections)
  const { keep, skipped } = selectSkills(scanSkills(path.join(src, 'skills')))

  console.log(`== 导入计划：Hermes「${profile}」→ DSH 角色「${persona}」 ==`)
  console.log(`主题 ${memSections.length} 篇 + 角色定位 ${soul ? 1 : 0} 篇`)
  for (const section of memSections) console.log(`  · ${section.heading || '(无标题)'}｜${section.chars} 字`)
  console.log(`常驻候选 ${residents.length} 条（已排除过程记录与 >${ENTRY_MAX} 字的行）`)
  console.log(`用户画像候选 ${userCandidates.length} 条`)
  console.log(`技能：迁 ${keep.length} 个｜跳过 ${skipped.length} 个`)
  for (const item of skipped) console.log(`  ✗ ${item.name}（${item.reason}）`)

  // 新旧冲突：只报告，不自动删——旧主题里可能有新文档没有的内容。
  const existingTopics = listTopicsSync(persona)
  const conflicts = findTopicConflicts(memSections, existingTopics)
  console.log(`\n与现有 ${existingTopics.length} 篇主题的重叠：${conflicts.length} 处`)
  for (const item of conflicts) console.log(`  ⚠ 新「${item.heading}」≈ 旧「${item.slug}」（相似度 ${item.score}）→ 两份都会留下，你可以在面板里删掉多余的那篇`)

  const existingMemory = readEntriesSync(persona, 'memory')
  const preview = applyOperations(
    existingMemory,
    residents.map((item) => ({ target: 'memory', action: 'add', content: item.content, why: `从 Hermes ${profile} 的「${item.section}」迁入`, apply: '备课与教学工作时' })),
    5000,
    { entryMaxChars: ENTRY_MAX },
  )
  const existingUser = readEntriesSync(persona, 'user')
  const previewUser = applyOperations(
    existingUser,
    userCandidates.map((item) => ({ target: 'user', action: 'add', content: item.content })),
    2000,
    { entryMaxChars: ENTRY_MAX },
  )
  console.log(`\n常驻预演：接受后 ${preview.usage.used}/5000 字（${Math.round(preview.usage.used / 50)}%）｜改道 ${preview.redirects?.length ?? 0}｜合并 ${preview.merges?.length ?? 0}`)
  console.log(`画像预演：接受后 ${previewUser.usage.used}/2000 字（${Math.round(previewUser.usage.used / 20)}%）`)
  if (previewUser.usage.used > 1800) console.log('⚠ 画像接近上限：建议先人工删减候选再 --apply')

  if (!apply) {
    console.log('\n（预演，没有写任何文件。确认后加 --apply）')
    return
  }

  // 备份：动数据之前先把这位角色的记忆目录整份拷进 trash。
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  const personaDir = path.join(home, 'personas', persona)
  const stamp = localIso().slice(0, 19).replace(/[:T]/g, '-')
  const backup = path.join(home, 'trash', `${stamp}-hermes-import-${persona}`)
  if (existsSync(personaDir)) {
    mkdirSync(backup, { recursive: true })
    for (const sub of ['memory', 'topics']) {
      const from = path.join(personaDir, sub)
      if (existsSync(from)) cpSync(from, path.join(backup, sub), { recursive: true })
    }
    console.log(`\n已备份到 ${backup}`)
  }

  const topicResults = []
  for (const section of memSections) {
    const title = section.heading || `Hermes 记忆段 ${topicResults.length + 1}`
    // 正文里去掉那行 `## 标题`：它已经进了 slug 和 summary，重复出现只是噪音。
    const body = section.body.replace(/^##\s+.+\r?\n?/, '').trim()
    // 摘要取标题（≤28 字），别再拿正文前 28 字糊上去——那样摘要会以 "## " 开头。
    const summary = (section.heading || body.replace(/\s+/g, ' ').slice(0, 28)).slice(0, 28)
    const written = await writeTopic(persona, {
      slug: `博思-${title.replace(/[（）()：:，,、\s]+/g, '-').slice(0, 24)}`,
      summary,
      keywords: `博思,备课,${profile}`,
      content: body,
    })
    topicResults.push({ title, ...written })
  }
  if (soul) {
    topicResults.push({
      title: '角色定位',
      ...(await writeTopic(persona, {
        slug: '博思-角色定位',
        summary: 'Hermes SOLO 设定的角色定位与工作方式',
        keywords: '角色,定位,备课,教学',
        content: soul,
      })),
    })
  }
  console.log(`主题写入：成功 ${topicResults.filter((item) => item.ok).length}／${topicResults.length}（已存在会 skipped）`)

  const nextMemory = applyOperations(
    readEntriesSync(persona, 'memory'),
    residents.map((item) => ({ target: 'memory', action: 'add', content: item.content, why: `从 Hermes ${profile} 的「${item.section}」迁入`, apply: '备课与教学工作时' })),
    5000,
    { entryMaxChars: ENTRY_MAX },
  )
  if (nextMemory.ok) await writeEntries(persona, 'memory', nextMemory.entries)
  const nextUser = applyOperations(
    readEntriesSync(persona, 'user'),
    userCandidates.map((item) => ({ target: 'user', action: 'add', content: item.content })),
    2000,
    { entryMaxChars: ENTRY_MAX },
  )
  if (nextUser.ok) await writeEntries(persona, 'user', nextUser.entries)

  let copied = 0
  const skillsTarget = path.join(personaDir, 'skills')
  mkdirSync(skillsTarget, { recursive: true })
  for (const skill of keep) {
    const to = path.join(skillsTarget, skill.name)
    if (existsSync(to)) continue
    cpSync(skill.dir, to, {
      recursive: true,
      filter: (file) => !DIRTY.has(path.basename(file)),
    })
    copied += 1
  }
  console.log(`技能复制：${copied} 个 → ${skillsTarget}`)

  const log = path.join(home, 'personas', persona, 'review')
  mkdirSync(log, { recursive: true })
  writeFileSync(
    path.join(log, 'import-hermes.jsonl'),
    `${JSON.stringify({ at: localIso(), profile, persona, topics: topicResults.length, residents: nextMemory.entries.length, user: nextUser.entries.length, skills: copied, skippedSkills: skipped })}\n`,
    { encoding: 'utf8', flag: 'a' },
  )
  console.log('\n完成。重开 DSH 后确认：角色「思博机器人」的记忆与技能是否都在。')
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (invokedDirectly) await main()
