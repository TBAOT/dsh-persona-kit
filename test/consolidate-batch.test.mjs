import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { apply } from '../lib/review.js'

/**
 * 真机事故：69 条 / 4544 字时，整理轮一次性重写整档 → 模型**一个字都没吐**
 * （`empty-output`，maxTokens 已经放到 8000）。
 *
 * 修法是把整档拆成每批 35 条分别重写。这条测试用一个"条目太多就不吐字"的假宿主
 * 复现当时的失败条件，断言分批之后仍然能整理成功。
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
        const prompt = String(options?.messages?.[1]?.content?.[0]?.text ?? '')
        const numbered = prompt.split('\n').filter((line) => /^\d+\.\s/.test(line))
        calls.push({ size: numbered.length, maxTokens: options.maxTokens })
        // 复现真机：一次给太多条，模型直接不吐字（只有 finish）。
        if (numbered.length > 45) {
          return (async function* () {
            yield { type: 'finish', reason: { kind: 'length' } }
          })()
        }
        // 否则把这一批压到约 3/4（模拟真实的"合并同义、删被推翻的"），总量仍要过 2/3 这道闸。
        const kept = numbered
          .filter((_, index) => index % 4 !== 0)
          .map((line) => line.replace(/^\d+\.\s(\[重要\d\]\s)?/, ''))
        const payload = JSON.stringify({ entries: kept })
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
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-persona-kit-batch-'))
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

const tick = () => new Promise((resolve) => setTimeout(resolve, 400))

test('a slice too big for one call is consolidated in batches instead of failing', async () => {
  await withTempHome(async (home) => {
    const host = fakeHost()
    apply(host.ctx, { personaId: 'tester', memoryLimit: 1200, userLimit: 200 })

    // 60 条 × 约 18 字 = 1080 字 = 90% × 1200：刚好够格整理，压到 3/4 后回到上限内
    const entries = Array.from({ length: 60 }, (_, index) => `第${index}条判据：${'甲乙丙丁戊己庚辛壬癸'[index % 10]}类场景要这样做。`)
    const file = path.join(home, 'personas', 'tester', 'memory', 'memory.md')
    await writeFile(file, `<!-- dsh-persona-kit v1 target=memory -->\n${entries.join('\n§\n')}\n`, 'utf8')

    const emit = (name, ...args) => Promise.all((listeners.get(name) ?? []).map((handler) => handler(...args)))
    const { listeners } = host
    await emit('session/event', { id: 's1' }, { type: 'user/message', message: { content: [{ type: 'text', text: '这轮先这样' }] } })
    await emit('agent/turn-stopping', { agent: { id: 's1' }, turn: 9 })
    await tick()

    // 第一次调用是复盘（ops 为空），后面才是整理轮——应当分成两批，每批 ≤45 条。
    const consolidations = host.calls.filter((call) => call.size > 0)
    assert.ok(consolidations.length >= 2, `条目太多时应当分批，实际调用 ${consolidations.length} 次`)
    assert.ok(consolidations.every((call) => call.size <= 20), '每一批都不能超过 20 条这一档')

    const metrics = (await readFile(path.join(home, 'personas', 'tester', 'review', 'metrics.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    const written = metrics.find((row) => row.kind === 'consolidate' && row.status === 'written')
    assert.ok(written, `整理应当成功，实际记录：${JSON.stringify(metrics.filter((row) => row.kind === 'consolidate'))}`)
    assert.equal(metrics.filter((row) => row.kind === 'consolidate' && row.status === 'batch').length >= 2, true, '每一批都要留痕')

    const after = (await readFile(file, 'utf8')).split('\n').filter((line) => line.startsWith('第'))
    assert.ok(after.length < entries.length, '整理后条数要变少')
    assert.ok(after.length >= Math.ceil(entries.length * 2 / 3), '条数不得少于原来的三分之二')
  })
})
