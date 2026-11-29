import assert from 'node:assert/strict'
import { mkdtemp, rm, mkdir } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { apply as applyMemory } from '../lib/memory.js'
import { resetRecall } from '../lib/recall.js'
import { resetCompat } from '../lib/compat.js'
import { writeTopic } from '../lib/topics.js'

async function withTempHome(fn) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-persona-kit-lookup-tool-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  await mkdir(path.join(home, 'personas'), { recursive: true })
  try {
    await fn(home)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  }
}

function hostWithTools() {
  const tools = new Map()
  const ctx = {
    logger: { warn() {}, info() {} },
    on: () => () => {},
    effect: (fn) => {
      const dispose = fn()
      return () => (typeof dispose === 'function' ? dispose() : undefined)
    },
    tools: { register: (tool) => (tools.set(tool.name, tool), () => {}) },
    systemPrompt: { section: () => () => {}, context: () => () => {} },
    llm: { stream: () => {} },
    get: () => undefined,
  }
  return { ctx, tools }
}

test('the memory plugin registers memory_lookup and it returns dated snippets', async () => {
  await withTempHome(async () => {
    resetCompat()
    resetRecall()
    await writeTopic('查看', {
      slug: 'deploy',
      summary: '发布窗口与回滚',
      keywords: '发布',
      content: '## 2026-11-20\n\n周四 18:00 之后不发版。',
      updated: '2026-11-20',
    })

    const { ctx, tools } = hostWithTools()
    applyMemory(ctx, { personaId: '查看' })

    const lookup = tools.get('memory_lookup')
    assert.ok(lookup, '应当注册 memory_lookup 工具')
    const result = await lookup.execute({ query: '发布窗口' }, {})
    assert.equal(result.ok, true)
    assert.match(result.text, /deploy/)
    assert.match(result.text, /2026-11-20/)
  })
})

test('lookup can be switched off', async () => {
  await withTempHome(async () => {
    resetCompat()
    resetRecall()
    const { ctx, tools } = hostWithTools()
    applyMemory(ctx, { personaId: '查看', lookup: false })
    assert.equal(tools.has('memory_lookup'), false)
  })
})
