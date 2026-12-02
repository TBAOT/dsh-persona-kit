import assert from 'node:assert/strict'
import test from 'node:test'
import { applyRethink, splitOverlong } from '../lib/store.js'

/**
 * 真机事故（2026-12-02 18:24）：整理轮 4 批全部成功（69 → 56 条），
 * 最后却因为**一条 121 字**被整轮否决：
 *
 *   "这条 121 字，超过单条 120 字上限…"
 *
 * 为一行超长否决一整轮，代价太大。改法是按句读把它拆成两条（一条一个事实本来就允许）。
 */
test('a 121-character line is split at the punctuation instead of failing the round', () => {
  const line = `${'甲'.repeat(60)}；${'乙'.repeat(59)}。`
  assert.ok(line.length > 120)

  const pieces = splitOverlong(line, 120)
  assert.equal(pieces.length, 2)
  assert.ok(pieces.every((piece) => piece.length <= 120), '拆完每段都要 ≤120')

  const before = ['一'.repeat(30), '二'.repeat(30), '三'.repeat(30)]
  const result = applyRethink(before, line, 5000, { entryMaxChars: 120 })
  assert.equal(result.ok, true, `不该因为一行超长否决整轮：${result.error ?? ''}`)
  assert.equal(result.entries.length, 2)
})

test('a line with no usable punctuation still fails loudly', () => {
  const noStops = '丙'.repeat(200)
  const result = applyRethink(['一'.repeat(30)], noStops, 5000, { entryMaxChars: 120 })
  assert.equal(result.ok, false, '拆不动就要报错，不能硬切句子')
  assert.match(result.error, /120/)
})
