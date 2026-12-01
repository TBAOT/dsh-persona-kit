import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { apply } from '../lib/review.js'
import { entryHash, refreshMeta, writeEntries } from '../lib/store.js'

/**
 * 0.59 的 importance 只有在**整理轮的提示里**真的出现才可能有用。
 * 这条测试抓整理轮发出的那条 user message，检查两条关键事实：
 *   1) 条目前面带了 [重要N]；
 *   2) 系统提示里明确"4–5 分必须留下"。
 * 模型是否照做无法离线验证——那是下一次真实整理要看的事。
 */
function fakeHost(replies) {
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
          yield { type: 'text-delta', text: item.text }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      },
    },
  }
  return { ctx, listeners, calls }
}

async function withTempHome(fn) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-persona-kit-importance-'))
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

const tick = () => new Promise((resolve) => setTimeout(resolve, 300))

test('the consolidation prompt marks entries with [重要N] and forbids dropping 4–5', async () => {
  await withTempHome(async (home) => {
    const host = fakeHost([
      { text: '{"ops":[]}' },
      { text: '{"entries":["发布窗口：周四 16:00 之后不发版。","一条普通环境事实。"]}' },
    ])
    apply(host.ctx, { personaId: 'tester', memoryLimit: 100, userLimit: 200 })

    const dir = path.join(home, 'personas', 'tester', 'memory')
    await mkdir(dir, { recursive: true })
    const critical = `发布窗口：周四 18:00 之后不发版。${'甲'.repeat(30)}`
    const ordinary = `环境：应用装在 C 盘。${'乙'.repeat(35)}`
    // 两条合计 ~90 字 / 上限 100 → 越过 90% 阈值，整理轮才会跑。
    await writeEntries('tester', 'memory', [critical, ordinary])
    await refreshMeta('tester', {
      at: new Date().toISOString(),
      reasons: {
        [entryHash(critical)]: { importance: 5, why: '上次事故就在这个时间点' },
      },
    })

    const emit = (name, ...args) => Promise.all((listeners.get(name) ?? []).map((handler) => handler(...args)))
    const { listeners } = host
    await emit('session/event', { id: 's1' }, { type: 'user/message', message: { content: [{ type: 'text', text: '这轮先这样' }] } })
    await emit('agent/turn-stopping', { agent: { id: 's1' }, turn: 5 })
    await tick()

    const consolidation = host.calls[1]
    assert.ok(consolidation, '应当有一次整理调用')
    const systemText = consolidation.messages[0].content.map((block) => block.text).join('\n')
    const userText = consolidation.messages[1].content.map((block) => block.text).join('\n')

    assert.match(userText, /\[重要5\] 发布窗口/, '高分条目要带 [重要N] 标记')
    assert.equal(userText.includes('[重要1]') || userText.includes('[重要2]'), false, '没标过重要性的条目不该被编一个分数')
    assert.match(systemText, /4–5 分的条目必须留下|4-5 分的条目必须留下/, '提示里要写死"高分必须留"')

    // 整理确实落盘了
    const after = await readFile(path.join(dir, 'memory.md'), 'utf8')
    assert.match(after, /周四 16:00/, '整理结果要写回')
  })
})
