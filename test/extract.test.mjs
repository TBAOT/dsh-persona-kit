import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { collectStats, formatExtractionLine, looksLikeProcess } from '../lib/extract.js'

async function withLog(records, fn) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-persona-kit-extract-'))
  const dir = path.join(home, 'personas', '甲', 'review')
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(dir, 'log.jsonl'), records.map((record) => JSON.stringify(record)).join('\n'), 'utf8')
  try {
    await fn(home)
  } finally {
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  }
}

test('stats separate extraction from landing, and count redirects by reason', async () => {
  await withLog(
    [
      {
        at: '2026-11-30T10:00:00+08:00',
        facts: [{ text: '甲' }, { text: '乙' }],
        ops: [{ target: 'memory', action: 'add', content: '发布窗口：周四 18:00 之后不发版' }],
        applied: [{ target: 'memory' }],
      },
      {
        at: '2026-11-30T11:00:00+08:00',
        facts: [{ text: '丙' }],
        ops: [],
        why: '只是进度同步',
        applied: [],
        redirectedToTopic: [
          { target: 'memory', reason: 'version-note' },
          { target: 'memory', reason: 'entry-too-long' },
        ],
        rejected: [{ target: 'topic', error: '内容为空' }],
        orphanOps: 0,
      },
    ],
    async (home) => {
      const stats = collectStats('甲', { home })
      assert.equal(stats.rounds, 2)
      assert.equal(stats.facts, 3)
      assert.equal(stats.ops, 1)
      assert.equal(stats.redirects, 2)
      assert.deepEqual(stats.redirectReasons, [
        ['version-note', 1],
        ['entry-too-long', 1],
      ])
      assert.equal(stats.factOnlyRounds, 1, '抽到没落的轮次要算进去')
      assert.equal(stats.rejected, 1)

      const line = formatExtractionLine(stats)
      assert.match(line, /2 轮 \/ 3 facts/)
      assert.match(line, /落库 33%/)
      assert.match(line, /改道 2/)
    },
  )
})

test('an empty ledger says so instead of printing zeros', () => {
  const line = formatExtractionLine({ factRounds: 0, facts: 0, ops: 0, orphanOps: 0, redirects: 0, redirectReasons: [], processLike: 0, residentWrites: 0 })
  assert.match(line, /还没有 facts 记录/)
})

test('the process heuristic flags version numbers and commands, not plain judgements', () => {
  assert.equal(looksLikeProcess('插件现为 0.45.0'), true)
  assert.equal(looksLikeProcess('命令是 pnpm verify'), true)
  assert.equal(looksLikeProcess('发布窗口：周四 18:00 之后不发版'), false)
  assert.equal(looksLikeProcess('常驻只收判据，不收过程记录'), false)
})

test('the landing rate carries the per-round distribution and cap truncation', async () => {
  // 落库率 50% 看着像"丢了一半"，但分母里含"想写却被每轮上限截掉"的事实。
  // 这里锁住两个新字段：每轮条数分布、顶上限的轮次数。
  await withLog(
    [
      { at: '2026-12-01T10:00:00+08:00', facts: [{}, {}, {}, {}], ops: [{}, {}] },
      { at: '2026-12-01T11:00:00+08:00', facts: [{}, {}, {}], ops: [{}, {}, {}] },
      { at: '2026-12-01T12:00:00+08:00', facts: [{}, {}, {}, {}, {}, {}], ops: [{}, {}, {}, {}, {}], cappedOps: { offered: 7, kept: 5 } },
    ],
    async (home) => {
      const stats = collectStats('甲', { home })
      assert.deepEqual(stats.opsDistribution, [
        [2, 1],
        [3, 1],
        [5, 1],
      ])
      assert.equal(stats.cappedRounds, 1, '顶上限的轮次要单独计数')
      assert.equal(stats.maxOpsSeen, 5)
    },
  )
})
