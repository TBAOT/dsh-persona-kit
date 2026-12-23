import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { applyOperations, entryHash, evictCandidates, readEntries, writeEntries } from '../lib/store.js'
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

test('evictCandidates: only the notes tier offers victims; the user tier never does', () => {
  const meta = {
    entries: {
      [entryHash('旧笔记')]: { target: 'memory', createdAt: '2026-12-01T00:00:00.000Z' },
      [entryHash('旧偏好')]: { target: 'user', createdAt: '2026-01-01T00:00:00.000Z' },
    },
  }
  assert.deepEqual(evictCandidates('user', ['旧偏好'], meta), [], '画像档偏好停用不等于失效，不能自动移出')
  assert.equal(evictCandidates('memory', ['旧笔记'], meta).length, 1, '笔记档仍是可移出的')
})

test('a full user-profile tier redirects the new entry instead of evicting an old preference', () => {
  const entries = ['每天六点前发日报']
  const out = applyOperations(['每天六点前发日报'], [{ action: 'add', content: '别在句尾写反问句' }], 10, {
    routeThreshold: 0.5,
    entryMaxChars: 120,
    addOverflow: 'evict',
    candidates: evictCandidates('user', entries, {}),
  })
  assert.equal(out.ok, true)
  assert.equal(out.evicted.length, 0, '画像档不许自动移出')
  assert.equal(out.redirects.length, 1, '新内容应改道主题，而不是抢画像的位置')
  assert.deepEqual(out.entries, entries, '原画像条目不被动')
})

test('evictCandidates never offers importance 4–5 entries and prefers low importance', () => {
  const meta = {
    entries: {
      [entryHash('a')]: { target: 'memory', createdAt: '2026-01-01T00:00:00Z', importance: 5 },
      [entryHash('b')]: { target: 'memory', createdAt: '2020-01-01T00:00:00Z' },
      [entryHash('c')]: { target: 'memory', createdAt: '2025-01-01T00:00:00Z', importance: 2 },
    },
  }
  const list = evictCandidates('memory', ['a', 'b', 'c'], meta)
  assert.equal(list.some((item) => item.text === 'a'), false, '5 分判据不能被自动移出')
  assert.equal(list[0].text, 'b', '没打分（最低）的先于 2 分')
  assert.deepEqual(list.map((item) => item.text), ['b', 'c'])
})

test('when every candidate is importance 4–5 there is no eviction victim', () => {
  const meta = { entries: { [entryHash('a')]: { target: 'memory', createdAt: '2020-01-01T00:00:00Z', importance: 4 } } }
  assert.deepEqual(evictCandidates('memory', ['a'], meta), [])
})
