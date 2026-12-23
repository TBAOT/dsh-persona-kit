import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { apply } from '../lib/memory.js'
import { writeTopic } from '../lib/topics.js'

/**
 * 2026-12-22 审出来的真问题：快照冻结在首步，freshBlockFor 只追加新增、不撤销旧的。
 * 同一会话里一条事实被改写或删掉后，系统提示词里的旧快照还在、新文本又在「本会话新写入」里，
 * 模型会同时看到两个版本。这条用例锁住：旧文本要从 section 消失 + 本会话作废块要说清楚。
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
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-persona-kit-inv-'))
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

test('a removed entry disappears from the frozen section and is listed as 已作废', async () => {
  await withTempHome(async () => {
    await writeTopic('tester', { slug: '规则', summary: '一条固定规则', content: '规则正文。' })
    const host = fakeHost()
    apply(host.ctx, { personaId: 'tester' })
    const tool = host.tools.get('memory')
    const agent = { id: 'session-inv-1' }
    await tool.execute({ target: 'memory', operations: [{ action: 'add', content: '规则：旧说法（一周一次）' }] }, { agent })

    const section = host.sections.get('persona:memory')
    assert.match(section.text({ agent }), /旧说法/, '快照首步能看到这条')

    // 同一会话里删掉旧说法、换上新的
    await tool.execute({ target: 'memory', operations: [{ action: 'remove', old_text: '旧说法' }] }, { agent })
    await tool.execute({ target: 'memory', operations: [{ action: 'add', content: '规则：新说法（一周一节课）' }] }, { agent })

    assert.ok(!section.text({ agent }).includes('旧说法'), '被删的旧文本不能再出现在系统提示词里')
    assert.ok(!section.text({ agent }).includes('新说法'), '新文本不在冻结 section 里，走「本会话新写入」块')

    const handler = (host.listeners.get('agent/pre-step') ?? [])[0]
    assert.equal(typeof handler, 'function')
    await handler({ agent, turn: 1, step: 1 }, async () => ({ kind: 'enter', messages: [{ role: 'user', content: '现在按哪条规则？' }] }))
    const block = host.contexts.get('persona:recall').text({ agent })
    assert.match(block, /本会话新写入的记忆/, '新说法要在新增块里')
    assert.match(block, /新说法/)
    assert.match(block, /本会话已作废/, '旧说法要被明确标成已作废')
    assert.match(block, /旧说法/)
    assert.match(block, /已删除/, '要给出作废原因')
  })
})

test('a fresh session after the change sees only the new text and no 作废 block', async () => {
  await withTempHome(async () => {
    await writeTopic('tester', { slug: '规则', summary: '一条固定规则', content: '规则正文。' })
    const host = fakeHost()
    apply(host.ctx, { personaId: 'tester' })
    const tool = host.tools.get('memory')
    const agent = { id: 'session-inv-1' }
    await tool.execute({ target: 'memory', operations: [{ action: 'add', content: '规则：旧说法（一周一次）' }] }, { agent })
    host.sections.get('persona:memory').text({ agent }) // 建快照
    await tool.execute({ target: 'memory', operations: [{ action: 'remove', old_text: '旧说法' }, { action: 'add', content: '规则：新说法（一周一节课）' }] }, { agent })

    const fresh = { id: 'session-inv-2' }
    assert.match(host.sections.get('persona:memory').text({ agent: fresh }), /新说法/)
    assert.ok(!host.sections.get('persona:memory').text({ agent: fresh }).includes('旧说法'))
    const handler = (host.listeners.get('agent/pre-step') ?? [])[0]
    await handler({ agent: fresh, turn: 1, step: 1 }, async () => ({ kind: 'enter', messages: [{ role: 'user', content: '现在按哪条规则？' }] }))
    const block = host.contexts.get('persona:recall').text({ agent: fresh })
    assert.ok(!block.includes('本会话已作废'), '新会话没有差异，不该出现作废块')
    assert.ok(!block.includes('本会话新写入'), '新会话没有差异，不该出现新增块')
  })
})
