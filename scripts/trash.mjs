/**
 * 回收站命令行：列清单、彻底删除。
 *
 * 面板里也有同样的动作，但命令行在**不重启 DSH 的情况下**也能用——
 * 宿主换新版后新路由才有，命令行读的是磁盘本身。
 *
 *   pnpm trash                       # 列出回收站里所有条目
 *   pnpm trash --purge=<name>        # 彻底删除一条（必须先在清单里）
 *
 * 只删 `listTrash()` 认得出来的目录（`<日期>-persona-<id>` 且有 `.persona-entry.json`），
 * 脚本/升级留下的备份目录不会被匹配，也删不了。
 */
import { existsSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { listTrash, purgeTrash, trashRoot } from '../lib/trash.js'

const arg = (name) => process.argv.find((item) => item.startsWith(`--${name}=`))?.split('=')[1]
const purge = arg('purge')

const root = trashRoot(process.env)

if (!existsSync(root)) {
  console.log(`没有回收站目录：${root}`)
  process.exit(0)
}

const listed = listTrash(process.env)
const known = new Set(listed.map((item) => item.name))
const others = readdirSync(root).filter((name) => {
  if (known.has(name)) return false
  try {
    return statSync(path.join(root, name)).isDirectory()
  } catch {
    return false
  }
})

if (purge) {
  const result = await purgeTrash(purge, { env: process.env })
  if (result.removed) {
    console.log(`已永久删除：${result.path}`)
    process.exit(0)
  }
  console.error(`没删：${result.reason}`)
  if (!known.has(purge)) {
    console.error('  名字必须出现在 `pnpm trash` 的清单里（备份目录不在此列）。')
  }
  process.exit(1)
}

console.log(`回收站：${root}`)
console.log(`\n面板可见（可恢复 / 可彻底删除）：${listed.length} 条`)
for (const item of listed) {
  console.log(`  ${item.name}`)
  console.log(`    角色 ${item.id}${item.entry?.name ? `（${item.entry.name}）` : ''} · 删除于 ${item.deletedAt}`)
  console.log(`    路径 ${item.path}`)
}
console.log(`\n脚本 / 升级备份（面板不显示，只能人工清）：${others.length} 个`)
for (const name of others) {
  console.log(`  ${path.join(root, name)}`)
}
console.log('\n彻底删除一条：pnpm trash --purge=<name>')
