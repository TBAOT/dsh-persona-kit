import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { apply } from '../lib/review.js'

/**
 * 真机证据（2026-12-02 15:16）：整理轮只吐出 1923 字就被截断，JSON 断在半句上 → `unparsable`。
 *
 * 修法不只是"分成 20 条一批"，还要在**某一批仍被截断时对半再拆重试**：
 * 一批输出超长不代表其他批也不行，整轮放弃太亏。
 */
function fakeHost({ truncateAbove }) {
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
      stream(options) {
        const prompt = String(options?.messages?.[1]?.content?.[0]?.text ?? '')
        const numbered = prompt.split('\n').filter((line) => /^\d+\.\s/.test(line))
        const bodies = numbered.map((line) => line.replace(/^\d+\.\s(\[重要\d\]\s)?/, ''))
        if (bodies.length > truncateAbove) {
          // 复现"输出被截断"：只有半截 JSON。
          const half = JSON.stringify({ entries: bodies.slice(0, Math.ceil(bodies.length / 2)) })
          return (async function* () {
            yield { type: 'text-delta', text: half.slice(0, Math.floor(half.length * 0.7)) }
            yield { type: 'finish', reason: { kind: 'length' } }
          })()
        }
        const payload = JSON.stringify({ entries: bodies.map((body) => body.slice(0, 12)) })
        return (async function* () {
          yield { type: 'text-delta', text: payload }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      },
    },
  }
  return { ctx, listeners }
}

async function withTempHome(fn) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-persona-kit-split-'))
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

test('a truncated batch is split in half and retried instead of failing the whole round', async () => {
  await withTempHome(async (home) => {
    // 只要一次给超过 8 条就会被截断：20 条一批必然触发对半拆。
    const host = fakeHost({ truncateAbove: 8 })
    apply(host.ctx, { personaId: 'tester', memoryLimit: 700, userLimit: 200 })

    const entries = Array.from({ length: 40 }, (_, index) => `第${index}条判据：${'甲乙丙丁戊己庚辛壬癸'[index % 10]}类场景要这样做。`)
    const file = path.join(home, 'personas', 'tester', 'memory', 'memory.md')
    await writeFile(file, `<!-- dsh-persona-kit v1 target=memory -->\n${entries.join('\n§\n')}\n`, 'utf8')

    const emit = (name, ...args) => Promise.all((listeners.get(name) ?? []).map((handler) => handler(...args)))
    const { listeners } = host
    await emit('session/event', { id: 's1' }, { type: 'user/message', message: { content: [{ type: 'text', text: '这轮先这样' }] } })
    await emit('agent/turn-stopping', { agent: { id: 's1' }, turn: 11 })
    await tick()

    const metrics = (await readFile(path.join(home, 'personas', 'tester', 'review', 'metrics.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    const batchRows = metrics.filter((row) => row.kind === 'consolidate' && row.status === 'batch')
    assert.ok(batchRows.some((row) => row.split === true), '被截断的那一批应当标记为已拆分重试')
    const written = metrics.find((row) => row.kind === 'consolidate' && row.status === 'written')
    assert.ok(written, `拆半重试后应当整理成功，实际：${JSON.stringify(metrics.filter((row) => row.kind === 'consolidate'))}`)

    const after = (await readFile(file, 'utf8')).split('\n').filter((line) => line.startsWith('第'))
    assert.equal(after.length, entries.length, '整理只改措辞、不该丢条目（这批没有可合并的重复）')
    assert.ok(after[0].length <= 13, '内容应当来自模型的重写结果（被压短了）')
  })
})
