import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { apply } from '../lib/review.js'
import { listTopicsSync } from '../lib/topics.js'

/**
 * 超出每轮上限（maxOps=5）的 op，以前是**静默丢弃**——那是"少忘事"主线里最直接的一处漏。
 * 现在要求：常驻只留前 5 条，多出来的**原文改道写进主题**（存档类，不进索引）。
 */
function fakeHost(reply) {
  const listeners = new Map()
  const ctx = {
    logger: { warn() {}, info() {} },
    on(event, handler) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(handler)
      return () => {}
    },
    effect(fn) {
      fn()
      return () => {}
    },
    get: (name) => (name === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'p', model: 'm' }) } : undefined),
    llm: {
      stream() {
        return (async function* () {
          yield { type: 'text-delta', text: reply }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      },
    },
  }
  return { ctx, listeners }
}

async function withTempHome(fn) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-persona-kit-cap-redirect-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  await mkdir(path.join(home, 'personas', 'tester', 'memory'), { recursive: true })
  try {
    await fn(home)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 300))

test('ops beyond the per-round cap are redirected into a topic instead of being dropped', async () => {
  await withTempHome(async (home) => {
    const fillers = '甲乙丙丁戊己庚'
    const facts = Array.from({ length: 7 }, (_, index) => ({ text: `事实${index}`, kind: 'lesson' }))
    const ops = facts.map((_, index) => ({
      from: index,
      target: 'memory',
      action: 'add',
      content: `第${index}条判据：${fillers[index]}类场景要这样做。`,
    }))
    const host = fakeHost(JSON.stringify({ facts, ops }))
    apply(host.ctx, { personaId: 'tester' })
    const { listeners } = host

    const emit = (name, ...args) => Promise.all((listeners.get(name) ?? []).map((handler) => handler(...args)))
    await emit('session/event', { id: 's1' }, { type: 'user/message', message: { content: [{ type: 'text', text: '记一下' }] } })
    await emit('agent/turn-stopping', { agent: { id: 's1' }, turn: 3 })
    await tick()

    const memory = await readFile(path.join(home, 'personas', 'tester', 'memory', 'memory.md'), 'utf8')
    const saved = memory.split('\n').filter((line) => line.startsWith('第'))
    assert.equal(saved.length, 5, '常驻只收前 5 条')

    const topics = listTopicsSync('tester')
    const redirect = topics.find((topic) => topic.slug.startsWith('截断改道-'))
    assert.ok(redirect, `超出上限的应改道成主题，实际主题：${topics.map((t) => t.slug).join(',')}`)
    assert.match(redirect.body, /第5条判据/, '第 6 条（索引 5）要出现在主题里')
    assert.match(redirect.body, /第6条判据/, '第 7 条（索引 6）也要在')

    const log = (await readFile(path.join(home, 'personas', 'tester', 'review', 'log.jsonl'), 'utf8')).trim().split('\n').pop()
    const record = JSON.parse(log)
    assert.equal(record.redirectedByCap.length, 2, '两条超限的都要记账')
    assert.equal(record.redirectedByCap[0].chars > 0, true)
  })
})
