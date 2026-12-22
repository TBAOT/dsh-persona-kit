import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { REVIEW_SYSTEM_PROMPT } from '../lib/review.js'
import { applyOperations, entryHash, readMetaSync, refreshMeta, writeEntries } from '../lib/store.js'

async function withTempHome(fn) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-persona-kit-reason-'))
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

test('why/apply travel from the op into meta, not into the entry text', async () => {
  await withTempHome(async () => {
    const content = '发布窗口：周四 18:00 之后不发版。'
    const { ok, entries, notes } = applyOperations([], [
      { target: 'memory', action: 'add', content, why: '上次线上事故就是这个时间点触发的', apply: '排期与发布评审时', importance: 5 },
    ], 5000, { entryMaxChars: 120 })

    assert.equal(ok, true)
    assert.deepEqual(entries, [content], '正文只留判据，理由不进正文')
    assert.ok(notes[entryHash(content)], '应带上条目的理由记录')

    await writeEntries('甲', 'memory', entries)
    await refreshMeta('甲', { at: new Date().toISOString(), reasons: notes })

    const meta = readMetaSync('甲')
    const record = meta.entries[entryHash(content)]
    assert.equal(record.why, '上次线上事故就是这个时间点触发的')
    assert.equal(record.apply, '排期与发布评审时')
    assert.equal(record.importance, 5, '重要性也要落到 meta：整理轮据此决定先压谁')
    assert.equal(record.preview.startsWith('发布窗口'), true)
  })
})

test('importance outside 1–5 is ignored instead of corrupting meta', async () => {
  await withTempHome(async () => {
    const content = '一条普通判据。'
    const { notes } = applyOperations(
      [],
      [{ target: 'memory', action: 'add', content, why: '因为', importance: 9 }],
      5000,
      { entryMaxChars: 120 },
    )
    assert.equal(notes[entryHash(content)].importance, undefined)
  })
})

test('a second write keeps the earlier reason instead of erasing it', async () => {
  await withTempHome(async () => {
    const content = '不要给 @deepseek-ai/* 加依赖。'
    await writeEntries('甲', 'memory', [content])
    await refreshMeta('甲', { at: new Date().toISOString(), reasons: { [entryHash(content)]: { why: '会让宿主升级被锁死' } } })

    // 再刷新一次 meta（没带 reasons）：旧的理由必须留着
    await refreshMeta('甲', { at: new Date().toISOString() })
    assert.equal(readMetaSync('甲').entries[entryHash(content)].why, '会让宿主升级被锁死')
  })
})

test('a later review can attach importance to an entry that already existed', async () => {
  await withTempHome(async () => {
    const content = '不改文字，只补重要性。'
    await writeEntries('甲', 'memory', [content])
    await refreshMeta('甲', { at: new Date().toISOString() })
    assert.equal(readMetaSync('甲').entries[entryHash(content)].importance, undefined)

    // 已存在的条目：旧的 before 分支不合并 importance，这个分会静默丢掉
    // （2026-12-22 实测：92 条活跃里只有 9 条带分）。
    await refreshMeta('甲', {
      at: new Date(Date.now() + 1000).toISOString(),
      reasons: { [entryHash(content)]: { importance: 4 } },
    })
    assert.equal(readMetaSync('甲').entries[entryHash(content)].importance, 4)
  })
})

test('the review prompt demands why and apply for resident writes', () => {
  assert.match(REVIEW_SYSTEM_PROMPT, /`why`/, '提示里要要求 why')
  assert.match(REVIEW_SYSTEM_PROMPT, /`apply`/, '提示里要要求 apply')
  assert.match(REVIEW_SYSTEM_PROMPT, /不占正文配额/, '要说明存进 meta')
  assert.match(REVIEW_SYSTEM_PROMPT, /importance/, '提示里要要求 importance')
})
