import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { apply } from '../lib/memory.js'
import { buildLookup } from '../lib/lookup.js'
import { resetRecall } from '../lib/recall.js'
import { refreshMeta, writeEntries } from '../lib/store.js'
import { writeTopic } from '../lib/topics.js'

/**
 * S4：可见性统一（2026-12-22 代码核对发现的三处不一致）。
 * 规则：status: archived 与「移出-*」「截断改道-*」主题不被任何自动入口注入；
 * memory_lookup 也要和自动注入用同一套可见性（常驻走 visibleEntries，主题排除归档）。
 * 归档主题仍可被面板/文件打开——只是不进自动召回与 lookup。
 */

function fakeHost() {
  const tools = new Map()
  const sections = new Map()
  const contexts = new Map()
  const listeners = new Map()
  const ctx = {
    logger: { warn() {}, info() {} },
    on(event, handler) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(handler)
      return () => {}
    },
    effect(fn) {
      const dispose = fn()
      return () => (typeof dispose === 'function' ? dispose() : undefined)
    },
    tools: {
      register(definition) {
        tools.set(definition.name, definition)
        return () => {}
      },
    },
    systemPrompt: {
      section(section) {
        sections.set(section.name, section)
        return () => {}
      },
      context(entry) {
        contexts.set(entry.name, entry)
        return () => {}
      },
    },
  }
  return { ctx, tools, sections, contexts, listeners }
}

async function withTempHome(fn) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-persona-kit-vis-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    await fn(home)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  }
}

test('lookup skips archived, 移出 and 截断改道 topics', async () => {
  await withTempHome(async () => {
    await writeTopic('甲', { slug: 'live-rule', summary: '发布窗口规则', keywords: '发布,窗口', content: '发布窗口：周四 18:00 之后不发版。' })
    await writeTopic('甲', { slug: 'archived-rule', summary: '发布窗口旧规则', keywords: '发布,窗口', content: '发布窗口：周三发版。', extra: { status: 'archived' } })
    await writeTopic('甲', { slug: '移出-2026-11-01-abc123', summary: '发布窗口摘录', keywords: '发布,窗口', content: '发布窗口：旧正文摘录。' })
    await writeTopic('甲', { slug: '截断改道-2026-11-01', summary: '发布窗口改道', keywords: '发布,窗口', content: '发布窗口：改道正文。' })

    const out = buildLookup('甲', '发布窗口', { limit: 5, chars: 1200 })
    assert.match(out.text, /live-rule/, '活主题要能查到')
    assert.ok(!out.text.includes('archived-rule'), 'status=archived 的不进 lookup')
    assert.ok(!out.text.includes('移出-'), '移出-* 的不进 lookup')
    assert.ok(!out.text.includes('截断改道-'), '截断改道-* 的不进 lookup')
  })
})

test('lookup no longer returns expired resident entries', async () => {
  await withTempHome(async () => {
    await writeEntries('甲', 'memory', ['发布窗口：过期的那条旧口径。'])
    await refreshMeta('甲', { at: '2020-01-01T00:00:00Z', ttlDays: { memory: 1 } })

    const out = buildLookup('甲', '发布窗口', { limit: 3, chars: 600 })
    assert.ok(!out.text.includes('过期的那条旧口径'), '过期常驻不该被 lookup 捞出来')
  })
})

test('auto recall skips archived and 移出 topics too', async () => {
  await withTempHome(async () => {
    await writeTopic('tester', { slug: 'live-rule', summary: '发布窗口规则', keywords: '发布,窗口', content: '发布窗口：周四 18:00 之后不发版。' })
    await writeTopic('tester', { slug: 'archived-rule', summary: '发布窗口旧规则', keywords: '发布,窗口', content: '发布窗口：周三发版。', extra: { status: 'archived' } })
    await writeTopic('tester', { slug: '移出-2026-11-01-abc123', summary: '发布窗口摘录', keywords: '发布,窗口', content: '发布窗口：旧正文摘录。' })

    const host = fakeHost()
    resetRecall()
    apply(host.ctx, { personaId: 'tester' })
    const handler = (host.listeners.get('agent/pre-step') ?? [])[0]
    const agent = { id: 'session-vis' }
    await handler({ agent, turn: 1, step: 1 }, async () => ({ kind: 'enter', messages: [{ role: 'user', content: '发布窗口怎么安排的？' }] }))
    const block = host.contexts.get('persona:recall').text({ agent })
    assert.match(block, /live-rule/, '活主题要被召回')
    assert.ok(!block.includes('archived-rule'), '归档主题不进自动召回')
    assert.ok(!block.includes('移出-'), '移出主题不进自动召回')
  })
})
