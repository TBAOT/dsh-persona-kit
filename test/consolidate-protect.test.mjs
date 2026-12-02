import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { apply } from '../lib/review.js'
import { entryHash, readEntriesSync, refreshMeta, writeEntries } from '../lib/store.js'

/**
 * 真机验收（2026-12-02 18:44）：整理轮成功把 69 条压到 63 条，
 * 但提示词里明明写了"4–5 分必须留下"，仍丢了 1 条高分条目（12 → 11，保留率 92%）。
 *
 * 所以改成**代码级兜底**：整理结果里找不到对应（相似度 ≥0.5）的高分条目，
 * 就把原文放回去；空间不够时优先挪走低分条目，被挪走的正文进主题，不丢事实。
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
          yield { type: 'text-delta', text: reply() }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      },
    },
  }
  return { ctx, listeners }
}

async function withTempHome(fn) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-persona-kit-protect-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  await mkdir(path.join(home, 'personas', 'tester', 'memory'), { recursive: true })
  await mkdir(path.join(home, 'personas', 'tester', 'topics'), { recursive: true })
  try {
    await fn(home)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 400))

test('a 5-point entry the model dropped is put back instead of being lost', async () => {
  await withTempHome(async () => {
    const critical = '发布窗口：周四 18:00 之后不发版；要发就拉群说明。'
    const ordinary = ['普通事实甲，用来把这一档填到触发整理。', '普通事实乙，同样只是为了撑满容量。']
    const reply = () =>
      JSON.stringify({
        ops: [],
      }, null, 0).replace('{"ops":[]}', JSON.stringify({ ops: [] }))

    const host = fakeHost(reply)
    apply(host.ctx, { personaId: 'tester', memoryLimit: 120, userLimit: 100 })

    // 三条合计刚好越过 90%（120 × 0.9 = 108）
    await writeEntries('tester', 'memory', [critical, ...ordinary])
    await refreshMeta('tester', { at: new Date().toISOString(), reasons: { [entryHash(critical)]: { importance: 5 } } })

    // 整理轮只回两条普通条目——高分那条被"忘掉"了
    const consolidateReply = () => JSON.stringify({ entries: ordinary })
    let call = 0
    host.ctx.llm.stream = () => {
      call += 1
      const payload = call === 1 ? JSON.stringify({ ops: [] }) : consolidateReply()
      return (async function* () {
        yield { type: 'text-delta', text: payload }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    }

    const emit = (name, ...args) => Promise.all((listeners.get(name) ?? []).map((handler) => handler(...args)))
    const { listeners } = host
    await emit('session/event', { id: 's1' }, { type: 'user/message', message: { content: [{ type: 'text', text: '这轮先这样' }] } })
    await emit('agent/turn-stopping', { agent: { id: 's1' }, turn: 21 })
    await tick()

    const after = readEntriesSync('tester', 'memory')
    assert.ok(after.some((entry) => entry.includes('发布窗口')), `5 分条目被放回来了吗？现在是：${JSON.stringify(after)}`)
  })
})
