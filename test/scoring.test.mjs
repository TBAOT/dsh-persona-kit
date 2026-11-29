import assert from 'node:assert/strict'
import test from 'node:test'
import { rankTopics, score } from '../lib/recall.js'

const topics = [
  { slug: 'short', summary: '面板颜色', keywords: '', body: '面板颜色：三个变量。' },
  {
    slug: 'long',
    summary: '一大堆东西',
    keywords: '',
    body: `${'面板颜色 变量 面板 颜色 '.repeat(60)} 还有别的主题词。`,
  },
]

test('default weights are unchanged (head 0.7 / body 0.3, no length normalisation)', () => {
  const flat = score('面板颜色', topics[0])
  const explicit = score('面板颜色', topics[0], undefined, { headWeight: 0.7, bodyWeight: 0.3, beta: 0 })
  assert.equal(flat, explicit, '默认必须与显式传参一致，否则老数据不可比')
})

test('head-only scoring ignores the body, so a long catch-all topic drops out', () => {
  const rankedHead = rankTopics('面板颜色', topics, 2, { headWeight: 1, bodyWeight: 0 })
  assert.equal(rankedHead[0].topic.slug, 'short')
  // 长主题的 head 里没有"面板颜色"，只看 head 时它连分都拿不到
  assert.equal(rankedHead.some((item) => item.topic.slug === 'long'), false)
})

test('length normalisation only ever shrinks the body contribution', () => {
  const plain = score('面板颜色', topics[1], undefined, { headWeight: 0.7, bodyWeight: 0.3, beta: 0 })
  const normalised = score('面板颜色', topics[1], undefined, {
    headWeight: 0.7,
    bodyWeight: 0.3,
    beta: 0.6,
    avgLen: 200,
  })
  assert.ok(normalised < plain, '长正文在 beta>0 时应被压缩')
})
