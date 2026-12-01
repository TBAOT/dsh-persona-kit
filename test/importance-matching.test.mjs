import assert from 'node:assert/strict'
import test from 'node:test'
import { applyOperations, entryHash } from '../lib/store.js'

/**
 * 0.59 的 importance 靠"把 op 对回条目"来落 meta。这里检查它在**容易错配**的情形下是否还准：
 * 两条条目共享很长的前缀、或 content 只是某个片段时，不能把重要性记到别人头上。
 */
test('importance lands on the entry the op actually wrote, not on a neighbour with the same prefix', () => {
  const shared = '发布窗口：周四 18:00 之后不发版，'
  const first = `${shared}节假日除外。`
  const second = `${shared}紧急修复可例外，但要拉群。`

  const { entries, notes } = applyOperations([first], [
    { target: 'memory', action: 'add', content: second, why: '上次事故就在这里', importance: 5 },
  ], 5000, { entryMaxChars: 120 })

  assert.equal(entries.length, 2)
  const wrong = notes[entryHash(first)]
  const right = notes[entryHash(second)]
  assert.equal(wrong?.importance, undefined, '不能记到前缀相同的第一条上')
  assert.equal(right?.importance, 5, '要记在真正写入的那条上')
})

test('an ambiguous fragment is skipped (and counted) instead of guessing', () => {
  const a = '发布窗口：周四 18:00 之后不发版。'
  const b = '提醒：紧急修复可例外，但周四 16:00 后要拉群。'
  // patch 之后 '16:00' 会同时出现在两条里：对不回唯一一条，就该跳过。
  const { notes, notesSkipped } = applyOperations([a, b], [
    { target: 'memory', action: 'patch', old_text: '周四 18:00', content: '周四 16:00', importance: 4, why: '改早了' },
  ], 5000, { entryMaxChars: 120 })

  assert.equal(Object.keys(notes).length, 0, '歧义片段不应写进任何条目')
  assert.equal(notesSkipped, 1, '跳过要计数，否则这事永远看不见')
})

test('a patch still records importance on the patched entry', () => {
  const before = '发布窗口：周四 18:00 之后不发版。'
  const { entries, notes } = applyOperations([before], [
    { target: 'memory', action: 'patch', old_text: '周四 18:00', content: '周四 16:00', importance: 4, why: '改早了' },
  ], 5000, { entryMaxChars: 120 })

  const patched = entries.find((entry) => entry.includes('周四 16:00'))
  assert.ok(patched, `patch 应当生效，实际 ${JSON.stringify(entries)}`)
  assert.equal(notes[entryHash(patched)]?.importance, 4, 'patch 的重要性要落在被改的那条上')
})
