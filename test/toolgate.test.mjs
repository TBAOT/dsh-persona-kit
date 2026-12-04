import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { compressText, installToolGate, shouldCompress, summarizeGate } from '../lib/toolgate.js'

/**
 * 工具输出闸门是"省上下文"的原语，但它改的是**模型看到的内容**，所以边界必须写死：
 *   - 小输出不动；
 *   - 报错输出不动；
 *   - 只有"大且非报错"才压，且原文必须落盘；
 *   - 落盘失败就不压（宁可多花 token，不丢数据）。
 */
async function withHome(fn) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-toolgate-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    await fn(home)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(home, { recursive: true, force: true })
  }
}

/** 假宿主：把 tools/post-execute 的 listener 抓住，手动调。 */
function fakeHost() {
  const listeners = new Map()
  const ctx = {
    logger: { warn() {}, info() {} },
    on(event, handler) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(handler)
      return () => {}
    },
  }
  return { ctx, listeners }
}

const bigText = 'x'.repeat(20000)

test('compression keeps head and tail and says how much was dropped', () => {
  const out = compressText(bigText, { threshold: 8000, head: 3000, tail: 1500, note: 'C:/tmp/a.txt' })
  assert.ok(out.length < bigText.length / 3)
  assert.ok(out.startsWith('x'.repeat(100)))
  assert.match(out, /已省略 15500 字符/)
  assert.match(out, /C:\/tmp\/a\.txt/)
  assert.equal(compressText('短文本', { threshold: 8000 }), null)
})

test('errors and excluded tools are never compressed', () => {
  assert.equal(shouldCompress({ text: bigText, isError: true, threshold: 8000 }), false)
  assert.equal(shouldCompress({ text: `${bigText} TypeError: boom`, threshold: 8000 }), false)
  assert.equal(shouldCompress({ text: `${bigText} exit code: 1`, threshold: 8000 }), false)
  assert.equal(shouldCompress({ text: bigText, toolName: 'memory', threshold: 8000 }), false)
  assert.equal(shouldCompress({ text: bigText, threshold: 8000 }), true)
})

test('measure mode logs what it would save, and passes the result through untouched', async () => {
  await withHome(async (home) => {
    const { ctx, listeners } = fakeHost()
    installToolGate(ctx, { persona: '甲', measure: true, maxChars: 0 })
    const handler = listeners.get('tools/post-execute')[0]
    const result = { isError: false, content: [{ type: 'text', text: bigText }] }
    const decision = await handler({ name: 'run_shell', agent: { id: 'session-abc' } }, result, async () => ({ kind: 'accept' }))
    assert.deepEqual(decision, { kind: 'accept' }, '度量模式必须原样放行')

    const log = await readFile(path.join(home, 'personas', '甲', 'review', 'tool-gate.jsonl'), 'utf8')
    const row = JSON.parse(log.trim())
    assert.equal(row.mode, 'measure')
    assert.equal(row.before, bigText.length)
    assert.equal(row.saved, 0)
  })
})

test('compression mode writes the original to disk and returns compressed content', async () => {
  await withHome(async (home) => {
    const { ctx, listeners } = fakeHost()
    installToolGate(ctx, { persona: '甲', maxChars: 8000, head: 2000, tail: 800 })
    const handler = listeners.get('tools/post-execute')[0]
    const result = { isError: false, content: [{ type: 'text', text: bigText }] }
    const decision = await handler({ name: 'run_shell', agent: { id: 'session-abc' } }, result, async () => ({ kind: 'accept' }))

    assert.equal(decision.kind, 'accept')
    const text = decision.content[0].text
    assert.ok(text.length < bigText.length / 3)
    assert.match(text, /已省略/)

    const rows = (await readFile(path.join(home, 'personas', '甲', 'review', 'tool-gate.jsonl'), 'utf8')).trim().split('\n')
    const row = JSON.parse(rows[0])
    assert.equal(row.mode, 'compress')
    assert.ok(row.saved > 10000)
    assert.equal(existsSync(row.path), true, '原文必须落盘，否则不许压缩')
    assert.equal((await readFile(row.path, 'utf8')).length, bigText.length)
  })
})

test('a block decision and error results pass through untouched', async () => {
  await withHome(async () => {
    const { ctx, listeners } = fakeHost()
    installToolGate(ctx, { persona: '甲', maxChars: 100 })
    const handler = listeners.get('tools/post-execute')[0]
    const blocked = await handler({ name: 'run_shell' }, { isError: true, content: [] }, async () => ({ kind: 'block', feedback: [] }))
    assert.equal(blocked.kind, 'block')
    const errorResult = await handler(
      { name: 'run_shell' },
      { isError: true, content: [{ type: 'text', text: bigText }] },
      async () => ({ kind: 'accept' }),
    )
    assert.deepEqual(errorResult, { kind: 'accept' }, '报错结果不压')
  })
})

test('the summary counts compressions separately from measurements', () => {
  assert.deepEqual(summarizeGate([{ mode: 'measure' }, { mode: 'compress', saved: 900 }, { mode: 'compress', saved: 100 }]), {
    compressed: 2,
    measured: 1,
    saved: 1000,
  })
})
