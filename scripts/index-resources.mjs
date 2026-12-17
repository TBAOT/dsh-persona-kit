/**
 * 资源索引：把角色绑定的资料目录**列成一篇"资料地图"主题**，只列文件名与用途，不读正文。
 *
 *   pnpm index-resources --persona=思博机器人            # 预演：列出将写入什么
 *   pnpm index-resources --persona=思博机器人 --apply    # 真写（覆盖同一篇，幂等）
 *
 * 目录来自 policy.json（人拥有）：
 *   "resources": [{ "path": "C:/work/AI Brain/编程/思博教育", "title": "教研资料", "hint": "教案/板书/政策" }]
 *
 * 生成的主题带 `generated: true`：可被覆盖重建，且不参与"近似重复主题"告警。
 */
import { existsSync, readdirSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readPolicySync } from '../lib/policy.js'
import { replaceTopic, writeTopic, listTopicsSync } from '../lib/topics.js'

const arg = (name) => process.argv.find((item) => item.startsWith(`--${name}=`))?.split('=')[1]
const flag = (name) => process.argv.includes(`--${name}`)
const MAX_CHARS = 4000

/** 一个子目录下（递归）有多少个文件：15-教案 里套着按课名的目录，只数一层会报"1 个文件"。 */
export function countFilesDeep(dir) {
  let entries = []
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return 0
  }
  let count = 0
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
    if (entry.isDirectory()) count += countFilesDeep(path.join(dir, entry.name))
    else if (entry.isFile()) count += 1
  }
  return count
}

/** 扫描一个目录：顶层文件 + 一级子目录（子目录**递归**数文件、举 3 个直接子项名）。 */
export function scanResourceRoot(root, { maxFiles = 80 } = {}) {
  const result = { files: [], dirs: [], total: 0, truncated: false }
  if (!existsSync(root)) return { ...result, missing: true }
  let entries = []
  try {
    entries = readdirSync(root, { withFileTypes: true })
  } catch {
    return { ...result, missing: true }
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
    const full = path.join(root, entry.name)
    if (entry.isDirectory()) {
      let children = []
      try {
        children = readdirSync(full, { withFileTypes: true }).filter(
          (item) => !item.name.startsWith('.') && item.name !== 'node_modules',
        )
      } catch {
        children = []
      }
      const count = countFilesDeep(full)
      result.dirs.push({
        name: entry.name,
        count,
        sample: children.slice(0, 3).map((item) => (item.isDirectory() ? `${item.name}/` : item.name)),
      })
      result.total += count
    } else if (entry.isFile()) {
      let size = 0
      try {
        size = statSync(full).size
      } catch {
        size = 0
      }
      result.files.push({ name: entry.name, size })
      result.total += 1
    }
  }
  result.files.sort((left, right) => left.name.localeCompare(right.name))
  result.dirs.sort((left, right) => left.name.localeCompare(right.name))
  if (result.total > maxFiles) result.truncated = true
  return result
}

/** 把扫描结果渲染成主题正文（≤ MAX_CHARS）。 */
export function renderResourceMap(resource, scan) {
  const lines = [`## ${resource.title}`, '']
  if (resource.hint) lines.push(`用途：${resource.hint}`, '')
  lines.push(`目录：${resource.path}`, '')
  if (scan.missing) {
    lines.push('（目录不存在或不可访问）')
    return lines.join('\n')
  }
  if (scan.files.length) {
    lines.push('### 顶层文件')
    for (const file of scan.files) {
      const kb = file.size ? `（${Math.max(1, Math.round(file.size / 1024))}KB）` : ''
      lines.push(`- ${file.name}${kb}`)
    }
    lines.push('')
  }
  if (scan.dirs.length) {
    lines.push('### 子目录')
    for (const dir of scan.dirs) {
      const sample = dir.sample.length ? `：${dir.sample.join('、')}${dir.count > 3 ? ' …' : ''}` : ''
      lines.push(`- ${dir.name}/（${dir.count} 个文件）${sample}`)
    }
    lines.push('')
  }
  lines.push(`共 ${scan.total} 个文件${scan.truncated ? '（已超过 maxFiles，列表可能不全）' : ''}`)
  const text = lines.join('\n')
  return text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS)}\n…（已截断）` : text
}

/** 读角色的资源目录配置。 */
export function resourcesOf(persona) {
  const { policy } = readPolicySync(persona)
  const list = Array.isArray(policy?.resources) ? policy.resources : []
  return list
    .map((item) => ({
      path: String(item?.path ?? '').trim(),
      title: String(item?.title ?? '').trim() || path.basename(String(item?.path ?? '')),
      hint: String(item?.hint ?? '').trim(),
      maxFiles: Number(item?.maxFiles ?? 80),
    }))
    .filter((item) => item.path)
}

async function main() {
  const persona = arg('persona') ?? '验证角色'
  const apply = flag('apply')
  const resources = resourcesOf(persona)
  if (!resources.length) {
    console.log(`角色「${persona}」没有配置 resources（policy.json）。`)
    console.log('示例：{"resources":[{"path":"C:/work/xxx","title":"教研资料","hint":"教案/板书"}]}')
    return
  }

  const existing = new Set(listTopicsSync(persona).map((topic) => topic.slug))
  for (const resource of resources) {
    const scan = scanResourceRoot(resource.path, { maxFiles: resource.maxFiles })
    const body = renderResourceMap(resource, scan)
    const slug = `资料地图-${resource.title}`
    console.log(`\n== ${resource.title} ==`)
    console.log(`路径：${resource.path}${scan.missing ? '（不存在）' : `｜${scan.total} 个文件`}`)
    console.log(`主题：${slug}${existing.has(slug) ? '（已存在，将覆盖）' : '（新建）'}｜正文 ${body.length} 字`)
    if (!apply) {
      console.log('--- 预览前 12 行 ---')
      console.log(body.split('\n').slice(0, 12).join('\n'))
      continue
    }
    const summary = `${resource.title}：${scan.total} 个文件在哪、怎么用`
    const result = existing.has(slug)
      ? await replaceTopic(persona, { slug, body, summary, keywords: resource.title, extra: { generated: 'true' } }, process.env)
      : await writeTopic(
          persona,
          { slug, summary, keywords: resource.title, content: body, maxChars: MAX_CHARS, extra: { generated: 'true' } },
          process.env,
        )
    console.log(result.ok ? `✓ 已写入 ${result.slug ?? slug}` : `✗ ${result.error}`)
  }
  if (!apply) console.log('\n（预演，没有写任何文件。确认后加 --apply）')
}

await main()
