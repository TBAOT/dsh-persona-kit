import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { buildLookup } from '../lib/lookup.js'
import { rankTopics } from '../lib/recall.js'
import { parseTimeRange } from '../lib/timequery.js'
import { writeTopic } from '../lib/topics.js'
import { writeEntries } from '../lib/store.js'

async function withTempHome(fn) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-persona-kit-lookup-'))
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

test('a dated section inside the asked window outranks the same words outside it', () => {
  const topics = [
    {
      slug: 'in-range',
      summary: '面板改动',
      keywords: '面板',
      body: '## 2026-11-20\n\n上周改的是面板。',
    },
    {
      slug: 'out-of-range',
      summary: '面板改动',
      keywords: '面板',
      body: '## 2026-11-29\n\n今天改的是面板。',
    },
  ]
  const range = parseTimeRange('上周改了什么', new Date('2026-11-29T10:00:00+08:00'))
  const ranked = rankTopics('面板', topics, 2, { range })
  assert.equal(ranked[0].topic.slug, 'in-range', '落在区间内的应当排前面')

  const plain = rankTopics('面板', topics, 2)
  assert.equal(plain.length, 2, '不带区间时两篇都还在')
})

test('lookup returns dated snippets from topics and matches resident text', async () => {
  await withTempHome(async () => {
    await writeTopic('甲', {
      slug: 'deploy',
      summary: '发布窗口与回滚',
      keywords: '发布,回滚',
      content: '## 2026-11-20\n\n周四 18:00 之后不发版；出现 5xx 先回滚。',
      updated: '2026-11-20',
    })
    await writeEntries('甲', 'memory', ['发布窗口：周四 18:00 之后不发版。'])

    const hit = buildLookup('甲', '发布窗口', { limit: 3, chars: 600 })
    assert.match(hit.text, /deploy/, '主题命中要出现 slug')
    assert.match(hit.text, /2026-11-20/, '片段要带段落日期')
    assert.match(hit.text, /周四 18:00/, '片段要包含正文')
    assert.match(hit.text, /常驻命中/, '常驻里的原句也要被捞到')

    const miss = buildLookup('甲', '完全无关的词')
    assert.match(miss.text, /没有命中/, '没有命中要说清楚')

    const ranged = buildLookup('甲', '发布窗口', { since: '2026-11-01', until: '2026-11-30' })
    assert.match(ranged.text, /时间范围：2026-11-01 … 2026-11-30/)

    const capped = buildLookup('甲', '发布窗口', { chars: 220 })
    assert.ok(capped.text.length <= 260, `输出要受预算约束，实际 ${capped.text.length}`)
  })
})
