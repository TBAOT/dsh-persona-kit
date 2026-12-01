import assert from 'node:assert/strict'
import test from 'node:test'
import {
  classify,
  collectUserMessages,
  findRepeatedQuestions,
  isStrongCorrection,
  isSyntheticUserText,
  looksLikeCorrection,
  scanEvents,
} from '../scripts/attribute-failures.mjs'

test('synthetic user messages are not treated as real speech', () => {
  // 会话日志里，注入块与压缩摘要同样记成 user/message；它们不是"人说的"。
  assert.equal(isSyntheticUserText('<system-reminder> x'), true)
  assert.equal(isSyntheticUserText('This is an automatically generated checkpoint condensing'), true)
  assert.equal(isSyntheticUserText('可能相关的主题（需要细节再按 slug 读）'), true)
  assert.equal(isSyntheticUserText('## 本角色私有技能'), true)
  assert.equal(isSyntheticUserText('那我们现在的记忆系统用的什么原理'), false)
})

test('only strong hints may be auto-classified', () => {
  assert.equal(isStrongCorrection('我不是说过发布窗口是周四吗'), true)
  assert.equal(looksLikeCorrection('你确定这个计划可以吗'), true)
  assert.equal(isStrongCorrection('你确定这个计划可以吗'), false, '宽信号不参与分类，只列出来人工筛')
})

test('recall presence decides between "没召回" and "召回了没用上"', () => {
  const library = {
    entries: [],
    topics: [{ slug: 'deploy-window', summary: '发布窗口与回滚', body: '发布窗口：周四 18:00 之后不发版。', chars: 40 }],
  }
  const question = '发布窗口是不是周四 18:00 之后不发版？'
  assert.equal(classify(question, library, []).verdict, 'B', '库里有一模一样的内容 → 没召回')
  assert.equal(classify(question, library, ['deploy-window']).verdict, 'C', '召回了却仍被追问 → 提示或指令问题')

  const unknown = classify('这家餐厅的招牌菜是什么', { entries: [], topics: [] }, ['deploy-window'])
  assert.equal(unknown.verdict, 'A')
})

test('the same question asked in two different sessions is reported', () => {
  const messages = [
    { sessionId: 's1', turn: 3, text: '但是默认口令呢？' },
    { sessionId: 's2', turn: 7, text: '但是默认口令呢？' },
    { sessionId: 's1', turn: 9, text: '发布窗口是周四几点？' },
  ]
  const groups = findRepeatedQuestions(messages)
  assert.equal(groups.length, 1, '只在同一个会话里重复的不算跨会话')
  assert.deepEqual(groups[0].sessions.sort(), ['s1', 's2'])
})

test('a real session event shape is parsed: message text, turn counting, synthetic filtering', () => {
  const events = [
    { type: 'turn/start' },
    // 被纠正的是**上一条**回答，所以它出现在用户纠错之前。
    { type: 'assistant/message', data: { content: [{ type: 'text', text: '抱歉，我确认一下。' }] } },
    { type: 'user/message', data: { content: [{ type: 'text', text: '我不是说过发布窗口是周四吗' }] } },
    { type: 'user/message', data: { content: [{ type: 'text', text: '<system-reminder>噪声' }] } },
  ]
  const candidates = scanEvents(events, 's1')
  assert.equal(candidates.length, 1)
  assert.equal(candidates[0].strong, true)
  assert.equal(candidates[0].turn, 1)
  assert.match(candidates[0].previousAnswer, /抱歉/)

  const all = collectUserMessages(events, 's1')
  assert.equal(all.length, 1, '注入块不算用户消息')
})
