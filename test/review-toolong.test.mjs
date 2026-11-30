import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../lib/review.js'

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
          yield { type: 'text-delta', text: item }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      },
    },
  }
  return { ctx, listeners, calls }
}

async function withTempHome(fn) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-persona-kit-toolong-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  await mkdir(path.join(home, 'personas', 'tester', 'memory'), { recursive: true })
  try {
    await fn(home)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 })
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 120))

test('an over-long resident add is redirected to the topic library instead of being lost', async () => {
  await withTempHome(async (home) => {
    const long = '这条判据很长'.repeat(24) // ≈168 字，超过单条 120 上限
    const host = fakeHost([
      JSON.stringify({
        facts: [{ text: '一条很长的判据', kind: 'lesson' }],
        ops: [{ from: 0, target: 'memory', action: 'add', content: long }],
      }),
    ])
    apply(host.ctx, { personaId: 'tester' })

    await Promise.all(
      (host.listeners.get('session/event') ?? []).map((handler) =>
        handler({ id: 's-toolong' }, { type: 'user/message', message: { content: [{ type: 'text', text: '记一下这条长判据' }] } }),
      ),
    )
    await Promise.all((host.listeners.get('agent/turn-stopping') ?? []).map((handler) => handler({ agent: { id: 's-toolong' }, turn: 3 })))
    await tick()
    await tick()

    const memoryFile = path.join(home, 'personas', 'tester', 'memory', 'memory.md')
    const memory = await readFile(memoryFile, 'utf8').catch(() => '')
    assert.equal(memory.includes(long.slice(0, 20)), false, '超长内容不该硬塞进常驻')

    const { readdir } = await import('node:fs/promises')
    const files = await readdir(path.join(home, 'personas', 'tester', 'topics'))
    assert.ok(files.length >= 1, '应该落成主题文件')
    const body = await readFile(path.join(home, 'personas', 'tester', 'topics', files[0]), 'utf8')
    assert.ok(body.includes('这条判据很长'), '原文要完整保留在主题里')

    const log = await readFile(path.join(home, 'personas', 'tester', 'review', 'log.jsonl'), 'utf8')
    assert.match(log, /"redirectedToTopic"/, '要记下这次改道')
  })
})
