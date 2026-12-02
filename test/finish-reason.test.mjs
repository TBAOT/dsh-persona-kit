import assert from 'node:assert/strict'
import test from 'node:test'
import { describeFinish } from '../lib/review.js'

/**
 * 真机事故：整理轮失败日志里写成 `finishReason: "[object Object]"`，
 * 等于什么都没记——排查时看不出是被截断（length）还是正常结束但没输出（stop）。
 */
test('a finish reason object is flattened to its kind', () => {
  assert.equal(describeFinish({ kind: 'stop' }), 'stop')
  assert.equal(describeFinish({ reason: 'length' }), 'length')
  assert.equal(describeFinish('stop'), 'stop')
  assert.equal(describeFinish(null), null)
  assert.equal(describeFinish(undefined), null)
  assert.equal(describeFinish(''), null)
})

test('an unknown object still yields readable text instead of [object Object]', () => {
  const value = describeFinish({ unexpected: { nested: true } })
  assert.ok(typeof value === 'string' && value.length > 0)
  assert.equal(value.includes('[object Object]'), false)
})
