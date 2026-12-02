import assert from 'node:assert/strict'
import test from 'node:test'
import { isArchiveTopic, renderTopicIndex } from '../lib/topics.js'
import { isHistorical, setStatus } from '../scripts/archive-topics.mjs'

/**
 * 索引预算（2026-12-02）：104 篇主题渲染出 4682 字符，接近 6000 上限。
 * 做法不是删主题，而是把"已完成事项的历史记录"标成 `status: archived`：
 * **面板仍可见、提示词索引不再占位**。
 */
test('a topic marked archived leaves the prompt index but stays readable', () => {
  const live = { slug: 'deploy-window', summary: '发布窗口与回滚', status: '', body: 'x', chars: 1 }
  const old = { slug: 'memory-cleanup-2026-11-30', summary: '一次整理后的状态', status: 'archived', body: 'x', chars: 1 }

  assert.equal(isArchiveTopic(old), true, 'status=archived 也要算存档')
  const index = renderTopicIndex([live, old], 6000)
  assert.match(index, /deploy-window/)
  assert.equal(index.includes('memory-cleanup-2026-11-30'), false, '归档主题不该出现在索引里')
})

test('historical slugs are recognised, and the keep-list wins', () => {
  assert.equal(isHistorical('会话摘要-2026-12-01'), true)
  assert.equal(isHistorical('panel-sample-v3'), true)
  assert.equal(isHistorical('hermes-to-dsh-migration'), false)
  assert.equal(isHistorical('memory-eval'), false, 'KEEP 里的一律不归档')
})

test('setStatus writes and removes the status line without touching the body', () => {
  const text = '---\nslug: a\nsummary: 摘要\n---\n\n正文\n'
  const archived = setStatus(text, 'archived')
  assert.match(archived, /status: archived/)
  assert.match(archived, /正文/, '正文不能被改动')
  const restored = setStatus(archived, '')
  assert.equal(restored.includes('status:'), false, '恢复时要删掉这一行')
})
