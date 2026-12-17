import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { mergePolicy, normalizeResources, readPolicySync } from '../lib/policy.js'
import { renderResourceMap, scanResourceRoot } from '../scripts/index-resources.mjs'

/**
 * 资源索引是"通用原语"：任何角色配几个目录就能得到一篇资料地图，
 * 里面**只有文件名与用途**，不搬正文。这里锁住三件事：
 *  1) 扫描只走一层、能数文件、能标记截断；
 *  2) 渲染出的正文包含用途与路径，且不会超长；
 *  3) policy 的合并函数不许把 resources 抹掉（面板点一次"只读"就会触发这条路径）。
 */
test('resources config is sanitised instead of trusted', () => {
  const list = normalizeResources([
    { path: 'C:/a', title: '甲', maxFiles: 999 },
    { path: '   ' },
    null,
    { path: 'C:/b', maxFiles: -3 },
  ])
  assert.equal(list.length, 2)
  assert.equal(list[0].maxFiles, 500, 'maxFiles 上限 500')
  assert.equal(list[1].maxFiles, 80, '非法值回落 80')
  assert.equal(list[1].title, 'b', '没给 title 就用目录名')
})

test('saving from the panel keeps resources that the panel does not manage', () => {
  const before = { readOnly: [], entryMaxChars: 120, topicMaxChars: 4000, limits: null, resources: [{ path: 'C:/x', title: '资料' }] }
  const after = mergePolicy(before, { readOnly: ['memory'] })
  assert.deepEqual(after.readOnly, ['memory'], '面板改的字段要生效')
  assert.equal(after.resources.length, 1, 'resources 不能被抹掉')
  assert.equal(after.resources[0].path, 'C:/x')
})

test('scanning a directory counts files inside subdirectories recursively', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-resources-'))
  try {
    await writeFile(path.join(root, '00-机构.md'), 'x'.repeat(2048), 'utf8')
    await mkdir(path.join(root, '15-教案', 'A课'), { recursive: true })
    await writeFile(path.join(root, '15-教案', 'A课', '逐字稿.md'), 'y', 'utf8')
    await writeFile(path.join(root, '15-教案', 'B课.md'), 'y', 'utf8')
    const scan = scanResourceRoot(root, { maxFiles: 1 })
    assert.equal(scan.files.length, 1)
    assert.equal(scan.dirs.length, 1)
    // 教案按课名套一层目录；只数直接文件会得出"15-教案 1 个文件"（2026-12-17 实测就错在这）。
    assert.equal(scan.dirs[0].count, 2, '子目录要递归数，A课/逐字稿.md 也要算进去')
    assert.equal(scan.total, 3)
    assert.ok(scan.dirs[0].sample.includes('A课/'), '样例要让人看出下面还有课名目录')
    assert.equal(scan.truncated, true, '总数超过 maxFiles 要标记')

    const body = renderResourceMap({ path: root, title: '教研资料', hint: '教案与政策' }, scan)
    assert.match(body, /用途：教案与政策/)
    assert.match(body, /00-机构\.md/)
    assert.match(body, /15-教案\//)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a missing directory renders a readable line instead of throwing', () => {
  const scan = scanResourceRoot(path.join(os.tmpdir(), 'dsh-not-here-' + Date.now()))
  assert.equal(scan.missing, true)
  const body = renderResourceMap({ path: 'C:/nope', title: '空目录' }, scan)
  assert.match(body, /目录不存在/)
})

test('policy.json round-trips resources through the reader', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-policy-res-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    await mkdir(path.join(home, 'personas', '甲', 'memory'), { recursive: true })
    await writeFile(
      path.join(home, 'personas', '甲', 'memory', 'policy.json'),
      JSON.stringify({ version: 1, resources: [{ path: 'C:/x', title: '资料', hint: '教案' }] }),
      'utf8',
    )
    const { policy } = readPolicySync('甲')
    assert.equal(policy.resources.length, 1)
    assert.equal(policy.resources[0].hint, '教案')
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(home, { recursive: true, force: true })
  }
})
