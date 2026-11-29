import assert from 'node:assert/strict'
import test from 'node:test'
import { bodySections, inRange, parseTimeRange } from '../lib/timequery.js'

const NOW = new Date('2026-11-29T10:00:00+08:00')

test('relative days and weeks resolve to the expected window', () => {
  assert.deepEqual(parseTimeRange('今天做了什么', NOW), { since: '2026-11-29', until: '2026-11-29', label: '今天' })
  assert.deepEqual(parseTimeRange('昨天的事', NOW), { since: '2026-11-28', until: '2026-11-28', label: '昨天' })
  // 2026-11-29 是周日：本周 = 11-23（周一）…11-29，上周 = 11-16…11-22
  assert.deepEqual(parseTimeRange('上周改了什么', NOW), { since: '2026-11-16', until: '2026-11-22', label: '上周' })
  assert.deepEqual(parseTimeRange('本周的进展', NOW), { since: '2026-11-23', until: '2026-11-29', label: '本周' })
})

test('months and years resolve, and a future month means last year', () => {
  assert.deepEqual(parseTimeRange('上个月干了啥', NOW), { since: '2026-10-01', until: '2026-10-31', label: '上个月' })
  assert.deepEqual(parseTimeRange('去年升级的事', NOW), { since: '2025-01-01', until: '2025-12-31', label: '去年' })
  assert.deepEqual(parseTimeRange('11 月做的决定', NOW), { since: '2026-11-01', until: '2026-11-30', label: '2026 年 11 月' })
  assert.deepEqual(parseTimeRange('12 月那次', NOW), { since: '2025-12-01', until: '2025-12-31', label: '2025 年 12 月' })
  assert.deepEqual(parseTimeRange('2026-05 的记录', NOW), { since: '2026-05-01', until: '2026-05-31', label: '2026-05' })
  assert.deepEqual(parseTimeRange('2026-11-20 那天', NOW), { since: '2026-11-20', until: '2026-11-20', label: '2026-11-20' })
})

test('recent N days and unparsable queries', () => {
  assert.deepEqual(parseTimeRange('最近 7 天的改动', NOW), { since: '2026-11-23', until: '2026-11-29', label: '最近 7 天' })
  assert.equal(parseTimeRange('怎么发布', NOW), null, '没有时间词就不要猜')
  assert.equal(parseTimeRange('', NOW), null)
})

test('topic bodies split into dated sections', () => {
  const body = ['前言一句。', '## 2026-11-29', '今天的记录。', '## 2026-11-20', '上周的记录。'].join('\n')
  const sections = bodySections(body)
  assert.equal(sections.length, 3)
  assert.equal(sections[0].date, null)
  assert.equal(sections[1].date, '2026-11-29')
  assert.match(sections[1].text, /今天的记录/)
  assert.equal(sections[2].date, '2026-11-20')

  const range = parseTimeRange('上周', NOW)
  assert.equal(inRange('2026-11-20', range), true)
  assert.equal(inRange('2026-11-29', range), false)
})
