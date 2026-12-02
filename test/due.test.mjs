import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { collectDueItems, nextDue, overdueDays, parseCadence, parseDate, renderDueBlock } from '../lib/due.js'
import { writeEntries } from '../lib/store.js'
import { writeTopic } from '../lib/topics.js'

/**
 * 到期项是"通用提醒"原语：插件只认 due（日期）与 cadence（周期），
 * 不认识"家长沟通"或"缴费"。这三条测试锁住计算、渲染上限与"没有就不占提示词"。
 */
async function withPersona(fn) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-due-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  await mkdir(path.join(home, 'personas', '甲', 'memory'), { recursive: true })
  await mkdir(path.join(home, 'personas', '甲', 'topics'), { recursive: true })
  try {
    await fn(home)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

test('dates and cadences are validated, not trusted', () => {
  assert.equal(parseDate('2026-12-15'), '2026-12-15')
  assert.equal(parseDate('2026/12/15'), null)
  assert.equal(parseDate('明天'), null)
  assert.equal(parseCadence('Quarterly'), 'quarterly')
  assert.equal(parseCadence('每天'), '')
})

test('next due comes from an explicit date, otherwise from last contact + cadence', () => {
  assert.equal(nextDue({ due: '2026-12-01', cadence: 'quarterly', lastContact: '2026-01-01' }), '2026-12-01')
  assert.equal(nextDue({ cadence: 'quarterly', lastContact: '2026-09-10' }), '2026-12-09')
  assert.equal(nextDue({ cadence: 'monthly', lastContact: 'bad' }), null, '没有有效上次接触就算不出来')
  assert.equal(nextDue({}), null, '两个字段都没有就不参与')
  assert.equal(overdueDays('2026-12-01', '2026-12-04'), 3)
  assert.equal(overdueDays('2026-12-05', '2026-12-04'), -1)
})

test('the block is capped, and empty when nothing is due', () => {
  assert.equal(renderDueBlock([]), '', '没有到期项时一个字都不加')
  const items = Array.from({ length: 6 }, (_, index) => ({ name: `事项${index}`, overdue: index, cadence: 'quarterly' }))
  const block = renderDueBlock(items)
  assert.equal(block.split('\n').length, 4, '标题 + 最多 3 行')
  assert.ok(block.length <= 200)
  const huge = [{ name: '很长'.repeat(200), overdue: 1 }]
  assert.equal(renderDueBlock(huge), '', '超长宁可不显示，也不截断成半句')
})

test('entries and topics with due/cadence both surface, sorted by how late they are', async () => {
  await withPersona(async () => {
    await writeEntries('甲', 'memory', ['给李妈妈做季度沟通，上次是九月。'])
    const { refreshMeta, readMetaSync, entryHash } = await import('../lib/store.js')
    const text = '给李妈妈做季度沟通，上次是九月。'
    await refreshMeta('甲', {
      at: new Date().toISOString(),
      reasons: { [entryHash(text)]: { cadence: 'quarterly', due: '2026-12-01' } },
    })
    assert.equal(readMetaSync('甲').entries[entryHash(text)].cadence, 'quarterly', 'due/cadence 要落进 meta')

    await writeTopic('甲', { slug: '年度评审', summary: '年度评审', keywords: '评审', content: '每年一次。', extra: { cadence: 'yearly' } })

    const items = collectDueItems('甲', { today: '2026-12-05' })
    assert.ok(items.length >= 1)
    assert.equal(items[0].name.includes('李妈妈'), true, '逾期的条目排前面')
    assert.equal(renderDueBlock(items).includes('逾期'), true)
  })
})
