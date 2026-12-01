import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { apply } from '../lib/memory.js'
import { resetRecall } from '../lib/recall.js'
import { readMetaSync } from '../lib/store.js'

/**
 * 0.59 只在**复盘轮**里能标 importance；工具写入（`memory` 工具）的 importance 被 schema 丢掉了，
 * 两条写入通道行为不一致。这条测试锁住"工具写入也要落 importance/why"。
 */
function hostWithTools() {
  const tools = new Map()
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
    systemPrompt: { section: () => () => {}, context: () => () => {} },
    get: () => undefined,
  }
  return { ctx, tools, listeners }
}

async function withTempHome(fn) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-persona-kit-tool-importance-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  await mkdir(path.join(home, 'personas'), { recursive: true })
  try {
    await fn(home)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

test('the memory tool records importance and why, same as the review path', async () => {
  await withTempHome(async () => {
    resetRecall()
    const { ctx, tools } = hostWithTools()
    apply(ctx, { personaId: 'tester' })

    const tool = tools.get('memory')
    assert.ok(tool, '应当注册 memory 工具')
    const agent = { id: 'session-imp' }
    const content = '发布窗口：周四 18:00 之后不发版。'

    const result = await tool.execute(
      {
        target: 'memory',
        operations: [{ action: 'add', content, importance: 5, why: '上次事故就在这个时间点', apply: '排期评审时' }],
      },
      { agent },
    )
    assert.equal(result.ok, true, result.text)

    const meta = readMetaSync('tester')
    const record = Object.values(meta.entries ?? {}).find((item) => String(item.preview ?? '').startsWith('发布窗口'))
    assert.equal(record?.importance, 5, '工具写入的重要性必须落进 meta，否则整理轮保护不了它')
    assert.equal(record?.why, '上次事故就在这个时间点')
    assert.equal(record?.apply, '排期评审时')
  })
})

test('the tool schema advertises importance so the model can pass it', async () => {
  await withTempHome(async () => {
    resetRecall()
    const { ctx, tools } = hostWithTools()
    apply(ctx, { personaId: 'tester' })
    const schema = tools.get('memory').parameters
    const properties = schema?.properties?.operations?.items?.properties ?? {}
    assert.ok(properties.importance, 'schema 里要有 importance，否则模型根本传不进来')
    assert.ok(properties.why)
    assert.ok(properties.apply)
  })
})
