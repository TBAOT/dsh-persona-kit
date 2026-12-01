import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  historyArchiveFile,
  readMetaSync,
  refreshMeta,
  storeStatsSync,
  writeEntries,
} from '../lib/store.js'

/**
 * Invalidated entries used to live in `meta.json` forever: 276 tombstones made up 72% of a
 * 205 KB file that every write re-serialised. The history is still worth keeping — it just
 * belongs in an append-only file, not in the map that is read on every turn.
 */
async function withTempHome(fn) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-persona-kit-archive-'))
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

const archivedRows = async (id) => {
  const text = await readFile(historyArchiveFile(id), 'utf8').catch(() => '')
  return text
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
}

test('invalidated entries beyond the newest few move to an append-only archive', async () => {
  await withTempHome(async () => {
    const id = '验证角色'
    await writeEntries(id, 'memory', ['甲', '乙', '丙', '丁'])
    await refreshMeta(id, { at: '2026-01-01T00:00:00Z', historyKeep: 2 })

    await writeEntries(id, 'memory', ['甲', '乙'])
    // 丙、丁 第一次失效：记为 2026-01-02，正好等于保留数，都留在 meta 里
    const second = await refreshMeta(id, { at: '2026-01-02T00:00:00Z', historyKeep: 2 })
    assert.equal(second.archived, 0)

    await writeEntries(id, 'memory', ['甲'])
    // 乙 失效后共 3 条失效记录，最旧的（丙或丁）该搬走
    const third = await refreshMeta(id, { at: '2026-01-03T00:00:00Z', historyKeep: 2 })
    assert.equal(third.archived, 1)

    const meta = readMetaSync(id)
    const states = Object.values(meta.entries).map((record) => record.status).sort()
    assert.deepEqual(states, ['active', 'removed', 'removed'])

    const rows = await archivedRows(id)
    assert.equal(rows.length, 1)
    assert.equal(typeof rows[0].hash, 'string')
    assert.equal(rows[0].status, 'removed')
    assert.match(rows[0].preview, /丙|丁/, '搬走的必须是最旧的那条')
    assert.ok(
      Object.values(meta.entries).some((record) => record.preview === '乙'),
      '最新失效的那条应当留在 meta 里',
    )
  })
})

test('an entry keeps its first invalidation date across refreshes', async () => {
  await withTempHome(async () => {
    const id = '验证角色'
    await writeEntries(id, 'memory', ['甲', '乙'])
    await refreshMeta(id, { at: '2026-02-01T00:00:00Z', historyKeep: 10 })
    await writeEntries(id, 'memory', ['甲'])
    await refreshMeta(id, { at: '2026-02-02T00:00:00Z', historyKeep: 10 })
    const first = Object.values(readMetaSync(id).entries).find((record) => record.status === 'removed')
    assert.equal(first.invalidAt, '2026-02-02T00:00:00Z')

    // 后续写入不应重盖日期：否则所有墓碑都显示"今天失效"，归档也分不出新旧
    await refreshMeta(id, { at: '2026-02-09T00:00:00Z', historyKeep: 10 })
    const again = Object.values(readMetaSync(id).entries).find((record) => record.status === 'removed')
    assert.equal(again.invalidAt, '2026-02-02T00:00:00Z')
  })
})

test('archiving is append-only and does not re-copy what already left meta', async () => {
  await withTempHome(async () => {
    const id = '验证角色'
    await writeEntries(id, 'memory', ['一', '二', '三'])
    await refreshMeta(id, { at: '2026-03-01T00:00:00Z', historyKeep: 1 })
    await writeEntries(id, 'memory', [])
    const moved = await refreshMeta(id, { at: '2026-03-02T00:00:00Z', historyKeep: 1 })
    assert.equal(moved.archived, 2)
    assert.equal((await archivedRows(id)).length, 2)

    const again = await refreshMeta(id, { at: '2026-03-03T00:00:00Z', historyKeep: 1 })
    assert.equal(again.archived, 0)
    assert.equal((await archivedRows(id)).length, 2, '已归档的记录不该再次追加')
  })
})

test('store stats report what the health line prints', async () => {
  await withTempHome(async () => {
    const id = '验证角色'
    await writeEntries(id, 'memory', ['甲', '乙'])
    await refreshMeta(id, { at: '2026-04-01T00:00:00Z', historyKeep: 1 })
    const before = storeStatsSync(id)
    assert.equal(before.active, 2)
    assert.equal(before.inactive, 0)
    assert.equal(before.archived, 0)
    assert.ok(before.bytes > 0)

    await writeEntries(id, 'memory', ['甲'])
    await refreshMeta(id, { at: '2026-04-02T00:00:00Z', historyKeep: 0 })
    const after = storeStatsSync(id)
    assert.equal(after.active, 1)
    assert.equal(after.inactive, 0)
    assert.equal(after.archived, 1)
  })
})
