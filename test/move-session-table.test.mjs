import assert from 'node:assert/strict'
import test from 'node:test'
import { assertWorkspaceTable } from '../scripts/move-session.mjs'

/**
 * 真机事故：move-session 曾把 workspace.updatedAt 写成 Date.now() 的数字，
 * DSH 下次启动校验整张表失败 → workspaceController 服务 unavailable。
 * 这条测试锁住"写盘前必须检查类型"。
 */
const good = () => ({
  w1: { path: 'C:\\a', title: 'a', sessionIds: ['s1'], createdAt: '2026-11-17T09:56:55.781Z', updatedAt: '2026-11-17T09:56:55.781Z' },
  w2: { path: 'C:\\b', title: 'b', sessionIds: [], createdAt: '2026-11-18T09:37:40.855Z', updatedAt: '2026-12-01T04:49:16.622Z' },
})

test('a well-formed workspace table passes', () => {
  assert.doesNotThrow(() => assertWorkspaceTable(good()))
})

test('a numeric updatedAt is rejected instead of being written to disk', () => {
  const table = good()
  table.w2.updatedAt = 1796100556622
  assert.throws(() => assertWorkspaceTable(table), /updatedAt 必须是 ISO 字符串/)
})

test('a non-ISO string is rejected too', () => {
  const table = good()
  table.w2.createdAt = '2026/11/18'
  assert.throws(() => assertWorkspaceTable(table), /createdAt 必须是 ISO 字符串/)
})

test('sessionIds must stay a string array', () => {
  const table = good()
  table.w1.sessionIds = ['s1', 42]
  assert.throws(() => assertWorkspaceTable(table), /sessionIds 必须是字符串数组/)
})
