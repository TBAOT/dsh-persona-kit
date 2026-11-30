import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'

const root = path.resolve(import.meta.dirname, '..')

/** 收集 README 与 docs/ 下所有相对 .md 链接，确认目标真的存在。 */
function brokenLinks() {
  const files = [path.join(root, 'README.md'), path.join(root, 'README.en.md')]
  for (const name of readdirSync(path.join(root, 'docs'))) {
    if (name.endsWith('.md')) files.push(path.join(root, 'docs', name))
  }
  const broken = []
  for (const file of files) {
    if (!existsSync(file)) continue
    const text = readFileSync(file, 'utf8')
    for (const match of text.matchAll(/\]\(([^)]+\.md)(?:#[^)]*)?\)/g)) {
      const target = match[1]
      if (/^https?:/.test(target) || target.startsWith('/')) continue
      const resolved = path.resolve(path.dirname(file), target)
      if (!existsSync(resolved)) broken.push(`${path.relative(root, file)} → ${target}`)
    }
  }
  return broken
}

test('every relative markdown link in README and docs points at a real file', () => {
  const broken = brokenLinks()
  assert.deepEqual(broken, [], `死链：\n${broken.join('\n')}`)
})
