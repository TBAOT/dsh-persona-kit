import assert from 'node:assert/strict'
import test from 'node:test'
import { suggestAliases } from '../scripts/suggest-aliases.mjs'

test('aliases come from the slug and the short phrases of the summary', () => {
  const list = suggestAliases({
    slug: 'letta-memfs',
    summary: 'Letta MemFS 记忆约束：根目录索引、文件字数上限、冲突修复',
    body: '正文不参与，别名只要短词。',
  })
  assert.ok(list.includes('letta'), 'slug 分段要进候选')
  assert.ok(list.includes('memfs'))
  assert.ok(list.some((word) => word.includes('记忆')), '摘要里的短词也要进候选')
  assert.equal(list.length <= 6, true, '最多 6 条')
})

test('aliases skip noise: numbers, filler words and long compounds', () => {
  const list = suggestAliases(
    { slug: 'x', summary: '这个 2026 我们可以 是一个 与其它 的 东西' },
    6,
  )
  for (const word of list) {
    assert.equal(/^\d+$/.test(word), false, `不该收纯数字：${word}`)
    assert.equal(['这个', '我们', '可以', '是一个'].includes(word), false, `不该收口语：${word}`)
    assert.equal(/[与和]/.test(word), false, `不该收并列长词：${word}`)
  }
})
