import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { apply } from '../lib/review.js'

/**
 * 真机证据（2026-12-02 15:37，0.62.0 分批版）：
 *
 * ```json
 * {"status":"failed","reason":"empty-output","batch":1,"of":2,"size":35,
 *  "chars":0,"finishReason":"max-tokens"}
 * ```
 *
 * 5400 token 的预算**全被思考吃掉**，一个字都没吐。这种情况下拆批没用（拆的是输出，
 * 不是推理），必须**加倍预算再试**。
 */
function fakeHost() {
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
        const system = String(options?.messages?.[0]?.content?.[0]?.text ?? '')
        const prompt = String(options?.messages?.[1]?.content?.[0]?.text ?? '')
        const numbered = prompt.split('\n').filter((line) => /^\d+\.\s/.test(line))
        const isConsolidate = system.includes('把它重写成更少、更干净的条目')
        calls.push({ size: numbered.length, maxTokens: options.maxTokens, isConsolidate, retryHint: prompt.includes('预算被思考耗尽') })
        // 只在**整理轮**里复现"预算全烧在思考里"：低于 20000 就只回 finish。
        if (isConsolidate && (options.maxTokens ?? 0) < 20000) {
          return (async function* () {
            yield { type: 'finish', reason: { kind: 'max-tokens' } }
          })()
        }
        if (!isConsolidate) {
          return (async function* () {
            yield { type: 'text-delta', text: JSON.stringify({ ops: [] }) }
            yield { type: 'finish', reason: { kind: 'stop' } }
          })()
        }
        const bodies = numbered.map((line) => line.replace(/^\d+\.\s(\[重要\d\]\s)?/, '').slice(0, 12))
        const payload = JSON.stringify({ entries: bodies })
        return (async function* () {
          yield { type: 'text-delta', text: payload }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      },
    },
  }
  return { ctx, listeners, calls }
}

async function withTempHome(fn) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-persona-kit-budget-'))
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

const tick = () => new Promise((resolve) => setTimeout(resolve, 500))

test('a budget burned by thinking is retried with a bigger budget, not split', async () => {
  await withTempHome(async (home) => {
    const host = fakeHost()
    apply(host.ctx, { personaId: 'tester', memoryLimit: 450, userLimit: 200 })

    const entries = Array.from({ length: 24 }, (_, index) => `第${index}条判据：${'甲乙丙丁戊己庚辛壬癸'[index % 10]}类场景要这样做。`)
    const file = path.join(home, 'personas', 'tester', 'memory', 'memory.md')
    await writeFile(file, `<!-- dsh-persona-kit v1 target=memory -->\n${entries.join('\n§\n')}\n`, 'utf8')

    const emit = (name, ...args) => Promise.all((listeners.get(name) ?? []).map((handler) => handler(...args)))
    const { listeners } = host
    await emit('session/event', { id: 's1' }, { type: 'user/message', message: { content: [{ type: 'text', text: '这轮先这样' }] } })
    await emit('agent/turn-stopping', { agent: { id: 's1' }, turn: 13 })
    await tick()

    // 第一次整理调用预算不够（被"思考"吃掉），第二次应当带着更大的预算 + 提示重试。
    const consolidations = host.calls.filter((call) => call.isConsolidate)
    assert.ok(consolidations.length >= 2, `应当有一次预算不够 + 一次重试，实际 ${consolidations.length} 次`)
    assert.ok(consolidations[1].maxTokens > consolidations[0].maxTokens, '重试要给更大的预算')
    assert.equal(consolidations[1].retryHint, true, '重试要告诉模型：上次预算被思考吃光了')

    const metrics = (await readFile(path.join(home, 'personas', 'tester', 'review', 'metrics.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    const written = metrics.find((row) => row.kind === 'consolidate' && row.status === 'written')
    assert.ok(written, `加倍预算后应当成功，实际：${JSON.stringify(metrics.filter((row) => row.kind === 'consolidate'))}`)
  })
})
