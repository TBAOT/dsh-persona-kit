import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { deriveKeywords } from '../lib/aliases.js'
import { listTopicsSync, writeTopic } from '../lib/topics.js'

async function withTempHome(fn) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-persona-kit-alias-'))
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

test('a brand-new topic without explicit keywords gets derived ones', async () => {
  await withTempHome(async () => {
    // 这就是复盘轮新开主题的写法：只有 slug + summary + 正文
    await writeTopic('t', { slug: 'deploy-window', summary: '发布窗口与回滚', content: '周四 18:00 之后不发版。' })
    const topic = listTopicsSync('t').find((item) => item.slug === 'deploy-window')
    assert.ok((topic.keywords ?? []).length > 0, `新主题必须有别名，实际 ${JSON.stringify(topic.keywords)}`)
    assert.ok(topic.keywords.includes('deploy') || topic.keywords.includes('发布窗口'), '别名要从 slug/摘要里来')
  })
})

test('explicit keywords win, and a later overwrite keeps them', async () => {
  await withTempHome(async () => {
    await writeTopic('t', { slug: 'kw', summary: '别名测试', keywords: '甲,乙', content: '第一段。' })
    assert.deepEqual(listTopicsSync('t').find((item) => item.slug === 'kw').keywords, ['甲', '乙'])

    // 复盘轮再追加一段（不带 keywords）：不得把已有别名冲掉
    await writeTopic('t', { slug: 'kw', summary: '别名测试', content: '第二段。' })
    assert.deepEqual(listTopicsSync('t').find((item) => item.slug === 'kw').keywords, ['甲', '乙'])
  })
})

test('derived keywords skip filler words and over-long chunks', () => {
  const words = deriveKeywords({ slug: 'x-y', summary: '这个 我们可以 长句子超过六个字就别当别名了' }, 6)
  for (const word of words) {
    assert.ok(!['这个', '我们可以'].includes(word), `不该收口语：${word}`)
    assert.ok(word.length <= 6 || !/[\u4e00-\u9fa5]/.test(word), `中文别名过长：${word}`)
  }
})
