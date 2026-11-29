import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { listTopicsSync, mergeTopics, similarTopics, topicsDir, writeTopic } from '../lib/topics.js'

async function withTempHome(fn) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-persona-kit-merge-'))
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

test('merging keeps both bodies, unions aliases, and archives the source', async () => {
  await withTempHome(async () => {
    await writeTopic('甲', {
      slug: 'keep-me',
      summary: '保留这篇',
      keywords: '保留,甲',
      content: '第一篇的正文：保留。',
    })
    await writeTopic('甲', {
      slug: 'fold-me',
      summary: '要被并掉的',
      keywords: '并掉,乙',
      content: '第二篇的正文：并进来。',
    })

    const result = await mergeTopics('甲', { from: 'fold-me', into: 'keep-me' })
    assert.equal(result.ok, true, result.error)

    const kept = listTopicsSync('甲').find((topic) => topic.slug === 'keep-me')
    assert.match(kept.body, /第一篇的正文/)
    assert.match(kept.body, /第二篇的正文/)
    assert.match(kept.body, /合并自 fold-me/)
    assert.deepEqual(kept.keywords.sort(), ['乙', '保留', '并掉', '甲'].sort())

    const slugs = listTopicsSync('甲').map((topic) => topic.slug)
    assert.equal(slugs.includes('fold-me'), false, '被并的不能再出现在索引里')
    assert.ok(existsSync(path.join(topicsDir('甲'), 'archive')), '归档目录要存在')

    // 日志留痕，方便回溯"谁并了谁"
    const log = await readFile(path.join(process.env.DSH_HOME, 'personas', '甲', 'review', 'log.jsonl'), 'utf8')
    assert.match(log, /"kind":"topic-merge"/)
  })
})

test('merging refuses the obvious mistakes', async () => {
  await withTempHome(async () => {
    await writeTopic('甲', { slug: 'only', summary: '只有一篇', content: '正文。' })
    assert.equal((await mergeTopics('甲', { from: 'only', into: 'only' })).ok, false)
    assert.equal((await mergeTopics('甲', { from: 'only', into: 'missing' })).ok, false)
    assert.equal((await mergeTopics('甲', { from: 'missing', into: 'only' })).ok, false)
  })
})

test('similar topics point at the pair worth merging', async () => {
  const topics = [
    { slug: 'a', summary: 'LongMemEval 数据集下载与 bench 流程', body: '数据集下载 与 跑分 流程', keywords: [] },
    { slug: 'b', summary: 'LongMemEval 跑分工具链', body: '数据集下载 与 跑分 工具链', keywords: [] },
    { slug: 'c', summary: '面板颜色 token', body: '颜色 主题 变量', keywords: [] },
  ]
  const list = similarTopics(topics, 'a', 3)
  assert.equal(list[0].slug, 'b', '最像的应当是 b')
})
