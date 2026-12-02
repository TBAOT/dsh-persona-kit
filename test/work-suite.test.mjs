import assert from 'node:assert/strict'
import test from 'node:test'
import { deriveMust } from '../scripts/build-work-suite.mjs'

/**
 * 题库的 must 片段**必须来自角色自己的记忆库**：
 * 这样它测的是"分层之后还取不取得到"，而不是"当初有没有记"。
 */
test('must fragments come from the topic text that actually answers the question', () => {
  const topics = [
    { slug: '博思-博思待遇', summary: '博思待遇', body: '底薪 2500＋绩效 500＋全勤 200，课时费 6 元/小时/孩子，按出勤人数算。' },
    { slug: '博思-当前工作', summary: '当前工作', body: '每周二中心例会；培训期不参加，转正后才上会。' },
  ]
  const must = deriveMust('博思的课时费怎么算', topics, [])
  assert.ok(must.length >= 1, '应当能对上"课时费"那句')
  assert.match(must[0], /课时费/)
})

test('a question unrelated to the library yields no must fragments', () => {
  const topics = [{ slug: 'a', summary: 'a', body: '完全无关的一段内容，讲的是显卡型号与功耗。' }]
  assert.deepEqual(deriveMust('今天晚饭吃什么好呢', topics, []), [])
})
