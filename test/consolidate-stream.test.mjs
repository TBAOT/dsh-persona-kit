import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { apply } from '../lib/review.js'

/**
 * 真机事故（2026-12-01）：整理轮连挂 4 次，日志是 `unparsable / raw: ''`。
 * 根因：它只收集 `text-delta`，而有的路由只发聚合后的 `text` —— 于是拿到空字符串，
 * 整理轮永远不生效，常驻一路从 28 条涨到 60 条。
 *
 * 这条测试用一个**只发 `text`** 的假宿主，锁住"两种分片都要收"。
 */
function fakeHostAggregated(replies) {
  const listeners = new Map()
  const calls = []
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
      stream(options) {
        calls.push(options)
        const item = replies[Math.min(calls.length - 1, replies.length - 1)]
        return (async function* () {
          // 注意：只有 text，没有 text-delta
          yield { type: 'text', text: item.text }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      },
    },
  }
  return { ctx, listeners, calls }
}

async function withTempHome(fn) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-persona-kit-consolidate-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    await fn(home)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

const emit = (listeners, name, ...args) => Promise.all((listeners.get(name) ?? []).map((handler) => handler(...args)))
const tick = () => new Promise((resolve) => setTimeout(resolve, 260))

test('consolidation also reads aggregated `text` chunks', async () => {
  await withTempHome(async (home) => {
    const host = fakeHostAggregated([
      { text: '{"ops":[]}' },
      { text: '{"entries":["合并后的甲","合并后的乙"]}' },
    ])
    apply(host.ctx, { personaId: 'tester', memoryLimit: 100, userLimit: 200 })
    const dir = path.join(home, 'personas', 'tester', 'memory')
    await mkdir(dir, { recursive: true })
    await writeFile(
      path.join(dir, 'memory.md'),
      `<!-- dsh-persona-kit v1 target=memory -->\n${'甲'.repeat(48)}\n§\n${'乙'.repeat(48)}\n`,
      'utf8',
    )

    await emit(host.listeners, 'session/event', { id: 's1' }, {
      type: 'user/message',
      message: { content: [{ type: 'text', text: '这轮先这样' }] },
    })
    await emit(host.listeners, 'agent/turn-stopping', { agent: { id: 's1' }, turn: 4 })
    await tick()

    const text = await readFile(path.join(dir, 'memory.md'), 'utf8')
    assert.match(text, /合并后的甲/, '聚合 text 分片也要被整理轮吃进去')
    assert.match(text, /合并后的乙/)

    const metrics = (await readFile(path.join(home, 'personas', 'tester', 'review', 'metrics.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    const consolidate = metrics.find((item) => item.kind === 'consolidate')
    assert.equal(consolidate?.status, 'written', `整理轮应当成功，实际 ${JSON.stringify(consolidate)}`)
  })
})
