import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { listTrash, moveToTrash, purgeTrash } from '../lib/trash.js'

async function withHome(fn) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-persona-trash-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    await fn(home)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  }
}

test('deleting a persona moves its memory into the trash, recoverable', async () => {
  await withHome(async (home) => {
    const dir = path.join(home, 'personas', '甲')
    await mkdir(path.join(dir, 'memory'), { recursive: true })
    await writeFile(path.join(dir, 'memory', 'user.md'), '画像内容', 'utf8')

    const moved = moveToTrash(dir, { kind: 'persona', id: '甲' })
    assert.equal(moved.moved, true)
    assert.equal(existsSync(dir), false, '原目录必须消失，否则又变成孤儿')
    assert.equal(await readFile(path.join(moved.to, 'memory', 'user.md'), 'utf8'), '画像内容')
    assert.match(moved.to, /trash/)
  })
})

test('a second delete with the same name does not overwrite the first copy', async () => {
  await withHome(async (home) => {
    const first = path.join(home, 'personas', '甲')
    await mkdir(first, { recursive: true })
    await writeFile(path.join(first, 'marker.txt'), 'one', 'utf8')
    const movedFirst = moveToTrash(first, { kind: 'persona', id: '甲' })

    await mkdir(first, { recursive: true })
    await writeFile(path.join(first, 'marker.txt'), 'two', 'utf8')
    const movedSecond = moveToTrash(first, { kind: 'persona', id: '甲' })

    assert.notEqual(movedFirst.to, movedSecond.to)
    assert.equal(await readFile(path.join(movedFirst.to, 'marker.txt'), 'utf8'), 'one')
    assert.equal(await readFile(path.join(movedSecond.to, 'marker.txt'), 'utf8'), 'two')
  })
})

test('a missing directory is reported instead of throwing', async () => {
  await withHome(async (home) => {
    const moved = moveToTrash(path.join(home, 'personas', '没有'), { kind: 'persona', id: '没有' })
    assert.equal(moved.moved, false)
    assert.equal(moved.reason, 'source-missing')
  })
})

test('the trash lists persona directories with their index snapshot', async () => {
  await withHome(async (home) => {
    const dir = path.join(home, 'personas', '甲')
    await mkdir(path.join(dir, 'memory'), { recursive: true })
    await writeFile(
      path.join(dir, '.persona-entry.json'),
      JSON.stringify({ version: 1, entry: { id: '甲', name: '甲角色', workspaces: ['C:\\proj'], limits: { user: 800, memory: 900 } } }),
      'utf8',
    )
    moveToTrash(dir, { kind: 'persona', id: '甲' })

    const items = listTrash()
    assert.equal(items.length, 1)
    assert.equal(items[0].id, '甲')
    assert.equal(items[0].entry.name, '甲角色')
    assert.deepEqual(items[0].entry.workspaces, ['C:\\proj'])
  })
})

test('a legacy trash directory without a snapshot still lists', async () => {
  await withHome(async (home) => {
    const legacy = path.join(home, 'trash', '2026-11-01-persona-旧角色')
    await mkdir(legacy, { recursive: true })
    const items = listTrash()
    assert.equal(items.length, 1)
    assert.equal(items[0].entry, null)
    assert.equal(items[0].id, '旧角色')
  })
})

test('purging removes a persona directory the panel listed', async () => {
  await withHome(async (home) => {
    const dir = path.join(home, 'personas', '甲')
    await mkdir(dir, { recursive: true })
    await writeFile(
      path.join(dir, '.persona-entry.json'),
      JSON.stringify({ entry: { id: '甲', name: '甲' }, deletedAt: '2026-11-29T10:00:00Z' }),
      'utf8',
    )
    const moved = moveToTrash(dir, { kind: 'persona', id: '甲' })
    assert.equal(listTrash().length, 1)

    const name = listTrash()[0].name
    const result = await purgeTrash(name)
    assert.equal(result.removed, true, JSON.stringify(result))
    assert.equal(existsSync(moved.to), false, '目录必须真的没了')
    assert.deepEqual(listTrash(), [])
  })
})

test('purging refuses anything the panel would not list', async () => {
  await withHome(async (home) => {
    // 脚本 / 升级留下的备份目录：名字不匹配 <日期>-persona-<id>，面板看不见，也就不能删
    const backup = path.join(home, 'trash', '2026-11-18-header-rename')
    await mkdir(backup, { recursive: true })
    assert.equal((await purgeTrash('2026-11-18-header-rename')).removed, false)
    assert.equal(existsSync(backup), true, '备份目录必须留着')

    // 路径穿越：哪怕名字里带 personas，也不能越过 trash/
    await mkdir(path.join(home, 'personas'), { recursive: true })
    assert.equal((await purgeTrash('../personas')).removed, false)
    assert.equal(existsSync(path.join(home, 'personas')), true)

    assert.equal((await purgeTrash('2026-11-29-persona-不存在')).removed, false)
    assert.equal((await purgeTrash('')).removed, false)
  })
})

test('a listing without a snapshot is not purged', async () => {
  await withHome(async (home) => {
    const dir = path.join(home, 'personas', '乙')
    await mkdir(dir, { recursive: true })
    const moved = moveToTrash(dir, { kind: 'persona', id: '乙' }) // 没有 .persona-entry.json

    const name = path.basename(moved.to)
    const result = await purgeTrash(name)
    assert.equal(result.removed, false)
    assert.equal(result.reason, 'no-snapshot')
    assert.equal(existsSync(moved.to), true)
  })
})
