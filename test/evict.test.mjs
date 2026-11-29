import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { entryHash, readEntries, writeEntries } from '../lib/store.js'
import { evictEntry, listEvicted, restoreEntry } from '../lib/evict.js'
import { listTopicsSync, topicsDir } from '../lib/topics.js'

function withTempHome(fn) {
  const home = mkdtempSync(path.join(os.tmpdir(), 'dsh-persona-kit-evict-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  return Promise.resolve(fn(home)).finally(() => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
  })
}

test('evicting moves one entry into a dated topic, verbatim', async () => {
  await withTempHome(async () => {
    const entries = ['第一条：发布窗口周四 18:00', '第二条：连接池默认 20', '第三条：评审两人']
    await writeEntries('甲', 'memory', entries)

    const result = await evictEntry('甲', 'memory', entryHash(entries[1]).slice(0, 6), { now: new Date('2026-11-29T10:00:00Z') })
    assert.equal(result.ok, true, result.error)
    assert.match(result.slug, /^移出-2026-11-29-[0-9a-f]{6}$/)

    const left = await readEntries('甲', 'memory')
    assert.deepEqual(left, [entries[0], entries[2]], '只搬走点名的那一条')

    const topic = listTopicsSync('甲').find((item) => item.slug === result.slug)
    assert.ok(topic, '主题库里要出现这一篇')
    assert.match(topic.body, /第二条：连接池默认 20/, '原文逐字搬过去')
    assert.match(topic.body, /原档：memory/, '记着它从哪一档来')
    assert.deepEqual(listEvicted('甲'), [result.slug])
  })
})

test('restoring puts the text back and removes the topic', async () => {
  await withTempHome(async () => {
    const entries = ['甲条', '乙条']
    await writeEntries('甲', 'memory', entries)
    const moved = await evictEntry('甲', 'memory', '2')
    assert.equal(moved.ok, true, moved.error)

    const back = await restoreEntry('甲', moved.slug)
    assert.equal(back.ok, true, back.error)
    assert.equal(back.target, 'memory')
    assert.deepEqual(await readEntries('甲', 'memory'), entries, '原样回到原位（顺序不保证，内容一致）')
    assert.equal(existsSync(path.join(topicsDir('甲'), `${moved.slug}.md`)), false, '搬回后主题要消失')
  })
})

test('evicting by an unknown hash changes nothing', async () => {
  await withTempHome(async () => {
    await writeEntries('甲', 'memory', ['只有一条'])
    const before = readFileSync(path.join(process.env.DSH_HOME, 'personas', '甲', 'memory', 'memory.md'), 'utf8')
    const result = await evictEntry('甲', 'memory', 'deadbeef')
    assert.equal(result.ok, false)
    const after = readFileSync(path.join(process.env.DSH_HOME, 'personas', '甲', 'memory', 'memory.md'), 'utf8')
    assert.equal(after, before)
  })
})
