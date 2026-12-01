import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { apply, LOG_ROTATE_BYTES, needsRotation, REVIEW_SYSTEM_PROMPT } from '../lib/review.js'

function fakeHost(responseText) {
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
      const dispose = fn()
      return () => (typeof dispose === 'function' ? dispose() : undefined)
    },
    get(name) {
      if (name === 'agentDefaultModel') {
        return { currentSelection: () => ({ provider: 'fake', model: 'fake-model' }) }
      }
      return undefined
    },
    llm: {
      stream(options) {
        calls.push(options)
        const queued = Array.isArray(responseText) ? responseText.shift() : { text: responseText, finishKind: 'stop' }
        const item = queued ?? { text: '', finishKind: 'stop' }
        return (async function* generate() {
          yield { type: 'text-delta', text: item.text }
          if (item.usage) yield { type: 'usage', usage: item.usage }
          // The Host's contract is `finish` with a FinishReason object, not a bare string.
          yield { type: 'finish', reason: { kind: item.finishKind ?? 'stop' } }
        })()
      },
    },
  }
  return { ctx, listeners, calls }
}

async function withTempHome(fn) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-persona-kit-review-'))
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

/** Poll until the background review has written the file, instead of guessing a delay. */
async function waitForFile(file, timeoutMs = 4000) {
  const started = Date.now()
  for (;;) {
    try {
      return await readFile(file, 'utf8')
    } catch {
      if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${file}`)
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
  }
}
const emit = (listeners, name, ...args) => Promise.all((listeners.get(name) ?? []).map((handler) => handler(...args)))

// The review is fire-and-forget, so its writes land after `turn-stopping` resolves.
// CI runners (especially Windows + Node 20) are slow enough that a short fixed
// sleep raced the audit write, so give the background work a real window.
const tick = () => new Promise((resolve) => setTimeout(resolve, 250))

function feedTurn(host, sessionId = 'session-1') {
  const session = { id: sessionId }
  return emit(host.listeners, 'session/event', session, {
    type: 'user/message',
    message: { content: [{ type: 'text', text: '以后别用 npm，用 pnpm' }] },
  })
}

test('a turn produces memory edits through the model', async () => {
  await withTempHome(async (home) => {
    const reply = JSON.stringify({ ops: [{ target: 'memory', action: 'add', content: '项目用 pnpm 而不是 npm' }] })
    const host = fakeHost(reply)
    apply(host.ctx, { personaId: 'tester' })
    await feedTurn(host)
    await emit(host.listeners, 'agent/turn-stopping', { agent: { id: 'session-1' }, turn: 1 })
    await tick()

    assert.equal(host.calls.length, 1)
    const file = path.join(home, 'personas', 'tester', 'memory', 'memory.md')
    const text = await readFile(file, 'utf8')
    assert.match(text, /项目用 pnpm 而不是 npm/)

    const log = await readFile(path.join(home, 'personas', 'tester', 'review', 'log.jsonl'), 'utf8')
    assert.match(log, /"ok":true/)
    assert.match(log, /"applied"/)
  })
})

test('the consolidation prompt points at entries nobody touched for months', async () => {
  await withTempHome(async (home) => {
    // 绑定工作区，否则本轮会落到未认领池，整理轮读的是 default 的条目
    const workspace = path.join(home, 'proj')
    await mkdir(workspace, { recursive: true })
    await mkdir(path.join(home, 'personas'), { recursive: true })
    await writeFile(
      path.join(home, 'personas', 'index.json'),
      JSON.stringify({ version: 1, personas: [{ id: 'tester', name: 'tester', workspaces: [workspace], limits: { user: 1375, memory: 200 } }] }),
      'utf8',
    )
    const memoryDir = path.join(home, 'personas', 'tester', 'memory')
    await mkdir(memoryDir, { recursive: true })
    const old = `很久以前写下、再没动过的条目：${'补充说明'.repeat(44)}`
    await writeFile(path.join(memoryDir, 'memory.md'), `<!-- dsh-persona-kit v1 target=memory -->\n${old}\n`, 'utf8')
    const { entryHash, refreshMeta } = await import('../lib/store.js')
    await refreshMeta('tester', { at: '2026-01-01T00:00:00Z' })

    // 第一次调用是复盘（返回无改动），第二次是整理轮
    const host = fakeHost([
      { text: JSON.stringify({ ops: [] }), finishKind: 'stop' },
      { text: JSON.stringify({ entries: [old] }), finishKind: 'stop' },
    ])
    apply(host.ctx, { personaId: 'tester', memoryLimit: 120 })
    await emit(host.listeners, 'session/event', { id: 'session-stale' }, {
      type: 'user/message',
      message: { content: [{ type: 'text', text: '这条早就写过了，随便聊聊' }] },
    })
    await emit(host.listeners, 'agent/turn-stopping', {
      agent: { id: 'session-stale', session: { header: { cwd: workspace } } },
      turn: 2,
    })
    await tick()
    await tick()

    const prompts = host.calls.map((call) => (call.messages ?? []).map((message) => (message.content ?? []).map((block) => block.text ?? '').join('')).join('\n'))
    const consolidation = prompts.find((text) => text.includes('最久没被处理过的条目'))
    assert.ok(consolidation, `整理轮提示里应当带上陈旧条目，实际调用 ${host.calls.length} 次`)
    assert.match(consolidation, /天未动/)
    assert.match(consolidation, new RegExp(entryHash(old).slice(0, 6)))
  })
})

test('a compaction summary lands in the topic library, once per hour', async () => {
  await withTempHome(async (home) => {
    const host = fakeHost('{"ops":[]}')
    apply(host.ctx, { personaId: 'tester' })
    const text = '这一轮把发布流程、回滚检查项和周末热修规则都过了一遍，结论是周四 18:00 之后不发版，热修要两人确认。'
    const session = { id: 'session-compact' }
    const event = {
      type: 'compaction/summary',
      data: { compactionId: 'c1', summary: [{ type: 'text', text }], shadowedTokenCount: 1234 },
    }
    await emit(host.listeners, 'session/event', session, event)
    await tick()

    const dir = path.join(home, 'personas', 'tester', 'topics')
    const files = await readdir(dir).catch(() => [])
    const digest = files.find((name) => name.startsWith('会话摘要-'))
    assert.ok(digest, `应写出一篇会话摘要，实际文件：${files.join(', ')}`)
    const body = await readFile(path.join(dir, digest), 'utf8')
    assert.match(body, /source|来源/)
    assert.match(body, /session-compact/)
    assert.match(body, /1234 token/)

    // 同一 session 一小时内再来一次压缩：不再写
    await emit(host.listeners, 'session/event', session, event)
    await tick()
    const after = await readFile(path.join(dir, digest), 'utf8')
    assert.equal(after.split(text).length - 1, 1, '同一段摘要只写一次')
  })
})

test('a short compaction summary is ignored', async () => {
  await withTempHome(async (home) => {
    const host = fakeHost('{"ops":[]}')
    apply(host.ctx, { personaId: 'tester' })
    await emit(host.listeners, 'session/event', { id: 'session-short' }, {
      type: 'compaction/summary',
      data: { summary: [{ type: 'text', text: '太短了' }] },
    })
    await tick()
    const files = await readdir(path.join(home, 'personas', 'tester', 'topics')).catch(() => [])
    assert.deepEqual(files.filter((name) => name.startsWith('会话摘要-')), [])
  })
})

test('a consolidation pass that keeps an entry refreshes its lastTouchedAt', async () => {
  await withTempHome(async (home) => {
    const memoryDir = path.join(home, 'personas', 'tester', 'memory')
    await mkdir(memoryDir, { recursive: true })
    const old = `很久以前写下、再没动过的条目：${'补充说明'.repeat(24)}`
    await writeFile(path.join(memoryDir, 'memory.md'), `<!-- dsh-persona-kit v1 target=memory -->\n${old}\n`, 'utf8')
    const { entryHash, readMetaSync, refreshMeta } = await import('../lib/store.js')
    await refreshMeta('tester', { at: '2026-01-01T00:00:00Z' })
    assert.equal(readMetaSync('tester').entries[entryHash(old)].lastTouchedAt, '2026-01-01T00:00:00Z')

    const host = fakeHost([
      { text: JSON.stringify({ ops: [] }), finishKind: 'stop' },
      { text: JSON.stringify({ entries: [old] }), finishKind: 'stop' },
    ])
    apply(host.ctx, { personaId: 'tester', memoryLimit: 120 })
    await emit(host.listeners, 'session/event', { id: 'session-touch' }, {
      type: 'user/message',
      message: { content: [{ type: 'text', text: '这条保留，别删' }] },
    })
    await emit(host.listeners, 'agent/turn-stopping', { agent: { id: 'session-touch' }, turn: 4 })
    await tick()
    await tick()

    const touched = readMetaSync('tester').entries[entryHash(old)].lastTouchedAt
    assert.notEqual(touched, '2026-01-01T00:00:00Z', '被整理轮保留下来的条目要算作处理过')
  })
})

test('a contradicting fact supersedes the old entry through the review path', async () => {
  await withTempHome(async (home) => {
    const memoryDir = path.join(home, 'personas', 'tester', 'memory')
    await mkdir(memoryDir, { recursive: true })
    const oldText = '发布窗口：周四 18:00 之后不发版'
    await writeFile(
      path.join(memoryDir, 'memory.md'),
      `<!-- dsh-persona-kit v1 target=memory -->\n${oldText}\n`,
      'utf8',
    )

    // 条目通常已经有 meta（失效链靠它记录旧 hash），先对齐一次
    const { entryHash, refreshMeta } = await import('../lib/store.js')
    await refreshMeta('tester')

    // 模型返回一条 add，并指明它推翻了旧条目（用 hash 前缀定位）
    const reply = JSON.stringify({
      ops: [{ target: 'memory', action: 'add', content: '发布窗口改成周四 20:00 之后不发版', supersedes: entryHash(oldText).slice(0, 6) }],
    })
    const host = fakeHost(reply)
    apply(host.ctx, { personaId: 'tester' })
    await emit(host.listeners, 'session/event', { id: 'session-sup' }, {
      type: 'user/message',
      message: { content: [{ type: 'text', text: '发布窗口改了，以后周四 20:00 之后不发版' }] },
    })
    await emit(host.listeners, 'agent/turn-stopping', { agent: { id: 'session-sup' }, turn: 3 })
    await tick()

    const text = await readFile(path.join(memoryDir, 'memory.md'), 'utf8')
    assert.match(text, /20:00/)
    assert.equal(text.includes(oldText), false, '旧条目不能和新事实并存')

    const meta = JSON.parse(await readFile(path.join(memoryDir, 'meta.json'), 'utf8'))
    const chain = Object.values(meta.entries ?? {}).find((item) => item.status === 'superseded')
    assert.ok(chain, 'meta 里要留下失效记录')
    assert.match(String(chain.supersededBy ?? ''), /^[0-9a-f]{12}$/)
  })
})

test('the workspace decides which persona gets the turn, and the log says so', async () => {
  await withTempHome(async (home) => {
    const workspace = path.join(home, 'proj')
    await mkdir(workspace, { recursive: true })
    await mkdir(path.join(home, 'personas'), { recursive: true })
    await writeFile(
      path.join(home, 'personas', 'index.json'),
      JSON.stringify({ version: 1, personas: [{ id: '甲', name: '甲', workspaces: [workspace] }] }),
      'utf8',
    )

    const reply = JSON.stringify({ ops: [{ target: 'memory', action: 'add', content: '项目用 pnpm' }] })
    const host = fakeHost(reply)
    apply(host.ctx, { personaId: 'default' })
    await emit(host.listeners, 'session/event', { id: 'session-cwd' }, {
      type: 'user/message',
      message: { content: [{ type: 'text', text: '以后别用 npm，用 pnpm' }] },
    })
    await emit(host.listeners, 'agent/turn-stopping', {
      agent: { id: 'session-cwd', session: { header: { cwd: path.join(workspace, 'src') } } },
      turn: 1,
    })
    await tick()

    const text = await readFile(path.join(home, 'personas', '甲', 'memory', 'memory.md'), 'utf8')
    assert.match(text, /项目用 pnpm/)
    const log = await readFile(path.join(home, 'personas', '甲', 'review', 'log.jsonl'), 'utf8')
    assert.match(log, /"via":"cwd"/)
    assert.match(log, /"persona":"甲"/)
    assert.equal(existsSync(path.join(home, 'personas', 'default', 'memory', 'memory.md')), false)
  })
})

test('an unbound workspace goes to the pool, and the log records why', async () => {
  await withTempHome(async (home) => {
    const reply = JSON.stringify({ ops: [{ target: 'memory', action: 'add', content: '这条属于未认领池' }] })
    const host = fakeHost(reply)
    apply(host.ctx, { personaId: 'default' })
    await emit(host.listeners, 'session/event', { id: 'session-pool' }, {
      type: 'user/message',
      message: { content: [{ type: 'text', text: '随便聊聊' }] },
    })
    await emit(host.listeners, 'agent/turn-stopping', {
      agent: { id: 'session-pool', session: { header: { cwd: path.join(home, 'nowhere') } } },
      turn: 1,
    })
    await tick()

    const log = await readFile(path.join(home, 'personas', 'default', 'review', 'log.jsonl'), 'utf8')
    assert.match(log, /"via":"pool"/)
    assert.match(log, /"persona":"default"/)
  })
})

test('a reloaded instance still reviews the turn it missed', async () => {
  await withTempHome(async (home) => {
    // A previous instance persisted the digest before the plugin was reloaded.
    const dir = path.join(home, 'storages', 'persona-buffers')
    await mkdir(dir, { recursive: true })
    await writeFile(
      path.join(dir, 'session-1.json'),
      JSON.stringify([{ role: 'user', text: '以后别用 npm，用 pnpm' }]),
      'utf8',
    )

    const host = fakeHost(JSON.stringify({ ops: [{ target: 'memory', action: 'add', content: '项目用 pnpm' }] }))
    apply(host.ctx, { personaId: 'tester' })
    // No session/event for this instance: the turn's messages come from disk.
    await emit(host.listeners, 'agent/turn-stopping', { agent: { id: 'session-1' }, turn: 1 })
    await tick()

    assert.equal(host.calls.length, 1)
    assert.match(host.calls[0].messages[1].content[0].text, /pnpm/)
    const log = await waitForFile(path.join(home, 'personas', 'tester', 'review', 'log.jsonl'))
    assert.match(log, /"status":"written"/)
  })
})

test('disabled review writes nothing', async () => {
  await withTempHome(async (home) => {
    const host = fakeHost(JSON.stringify({ ops: [] }))
    apply(host.ctx, { personaId: 'tester', enabled: false })
    await feedTurn(host)
    await emit(host.listeners, 'agent/turn-stopping', { agent: { id: 'session-1' }, turn: 1 })
    await tick()
    assert.equal(host.calls.length, 0)
    await assert.rejects(stat(path.join(home, 'personas', 'tester', 'memory', 'memory.md')))
  })
})

test('dry run records ops but writes no memory', async () => {
  await withTempHome(async (home) => {
    const reply = JSON.stringify({ ops: [{ target: 'user', action: 'add', content: '偏好简洁' }] })
    const host = fakeHost(reply)
    apply(host.ctx, { personaId: 'tester', dryRun: true })
    await feedTurn(host)
    await emit(host.listeners, 'agent/turn-stopping', { agent: { id: 'session-1' }, turn: 1 })
    await tick()

    await assert.rejects(stat(path.join(home, 'personas', 'tester', 'memory', 'user.md')))
    const log = await readFile(path.join(home, 'personas', 'tester', 'review', 'log.jsonl'), 'utf8')
    assert.match(log, /"dryRun":true/)
  })
})

test('malformed model output is recorded, not applied', async () => {
  await withTempHome(async (home) => {
    const host = fakeHost('这是一段解释而不是 JSON')
    apply(host.ctx, { personaId: 'tester' })
    await feedTurn(host)
    await emit(host.listeners, 'agent/turn-stopping', { agent: { id: 'session-1' }, turn: 1 })
    await tick()

    const log = await readFile(path.join(home, 'personas', 'tester', 'review', 'log.jsonl'), 'utf8')
    assert.match(log, /"status":"failed"/)
    assert.match(log, /parse-failed/)
  })
})

test('everyTurns skips intermediate turns', async () => {
  await withTempHome(async () => {
    const reply = JSON.stringify({ ops: [{ target: 'memory', action: 'add', content: 'x' }] })
    const host = fakeHost(reply)
    apply(host.ctx, { personaId: 'tester', everyTurns: 3 })
    for (let turn = 1; turn <= 2; turn += 1) {
      await feedTurn(host)
      await emit(host.listeners, 'agent/turn-stopping', { agent: { id: 'session-1' }, turn })
      await tick()
    }
    assert.equal(host.calls.length, 0)
    await feedTurn(host)
    await emit(host.listeners, 'agent/turn-stopping', { agent: { id: 'session-1' }, turn: 3 })
    await tick()
    assert.equal(host.calls.length, 1)
  })
})

test('an over-limit edit is redirected to a topic and recorded, not silently dropped', async () => {
  await withTempHome(async (home) => {
    // 0.44 起：超单条上限的常驻写入不再整条被拒，而是原文改道写主题（事不丢）。
    const reply = JSON.stringify({ ops: [{ target: 'user', action: 'add', content: 'x'.repeat(200) }] })
    const host = fakeHost(reply)
    apply(host.ctx, { personaId: 'tester', userLimit: 150 })
    await feedTurn(host)
    await emit(host.listeners, 'agent/turn-stopping', { agent: { id: 'session-1' }, turn: 1 })
    await tick()

    const log = await readFile(path.join(home, 'personas', 'tester', 'review', 'log.jsonl'), 'utf8')
    assert.match(log, /"redirectedToTopic"/, '要记下这次改道')
    assert.match(log, /"target":"topic"/, '内容应当落到主题库')
  })
})

test('a nearly full memory asks the model to consolidate instead of adding', async () => {
  await withTempHome(async (home) => {
    const dir = path.join(home, 'personas', 'tester', 'memory')
    await mkdir(dir, { recursive: true })
    await writeFile(
      path.join(dir, 'memory.md'),
      `<!-- dsh-persona-kit v1 target=memory -->\n${'x'.repeat(1200)}\n`,
      'utf8',
    )

    const host = fakeHost(JSON.stringify({ ops: [] }))
    apply(host.ctx, { personaId: 'tester', memoryLimit: 1300 })
    await feedTurn(host)
    await emit(host.listeners, 'agent/turn-stopping', { agent: { id: 'session-1' }, turn: 1 })
    await tick()

    const prompt = host.calls[0].messages[1].content[0].text
    assert.match(prompt, /空间提醒/)
    assert.match(prompt, /优先用 patch/)
  })
})

test('the same turn is reviewed once, and the write leaves a traceable hash', async () => {
  await withTempHome(async (home) => {
    const reply = JSON.stringify({ ops: [{ target: 'memory', action: 'add', content: '项目用 pnpm' }] })
    const host = fakeHost(reply)
    apply(host.ctx, { personaId: 'tester' })
    await feedTurn(host)
    await emit(host.listeners, 'agent/turn-stopping', { agent: { id: 'session-1' }, turn: 7 })
    await tick()
    // A replayed hook for the same turn must not reach the model again.
    await emit(host.listeners, 'agent/turn-stopping', { agent: { id: 'session-1' }, turn: 7 })
    await tick()

    assert.equal(host.calls.length, 1)
    const memory = await readFile(path.join(home, 'personas', 'tester', 'memory', 'memory.md'), 'utf8')
    assert.equal(memory.split('§').length, 1)

    const evidence = await readFile(path.join(home, 'personas', 'tester', 'review', 'evidence.jsonl'), 'utf8')
    const line = JSON.parse(evidence.trim().split('\n')[0])
    assert.equal(line.turn, 7)
    assert.match(line.events[0].hash, /^[0-9a-f]{12}$/)

    const log = await readFile(path.join(home, 'personas', 'tester', 'review', 'log.jsonl'), 'utf8')
    assert.match(log, /duplicate-turn/)
  })
})

test('the audit log rotates once it passes the size limit', () => {
  assert.equal(needsRotation(0), false)
  assert.equal(needsRotation(LOG_ROTATE_BYTES - 1), false)
  assert.equal(needsRotation(LOG_ROTATE_BYTES), true)
  assert.equal(needsRotation(LOG_ROTATE_BYTES * 4), true)
})

test('a written turn leaves per-entry metadata and one metric line', async () => {
  await withTempHome(async (home) => {
    const reply = JSON.stringify({ ops: [{ target: 'memory', action: 'add', content: '项目用 pnpm' }] })
    const host = fakeHost(reply)
    apply(host.ctx, { personaId: 'tester' })
    await feedTurn(host)
    await emit(host.listeners, 'agent/turn-stopping', { agent: { id: 'session-1' }, turn: 3 })
    await tick()

    const meta = JSON.parse(await waitForFile(path.join(home, 'personas', 'tester', 'memory', 'meta.json')))
    assert.equal(Object.keys(meta.entries).length, 1)
    assert.equal(Object.values(meta.entries)[0].turn, 3)

    const metrics = await waitForFile(path.join(home, 'personas', 'tester', 'review', 'metrics.jsonl'))
    const line = JSON.parse(metrics.trim().split('\n').pop())
    assert.equal(line.turn, 3)
    assert.equal(line.resident[0].target, 'memory')
  })
})
test('a torn JSON tail is salvaged instead of losing the whole turn', async () => {
  await withTempHome(async (home) => {
    const torn = '{"ops":[{"target":"memory","action":"add","content":"第一条救回来的"},{"target":"memory","action":"add","content":"这条被截断'
    const host = fakeHost([{ text: torn, finishKind: 'max-tokens' }])
    apply(host.ctx, { personaId: 'tester' })
    await feedTurn(host)
    await emit(host.listeners, 'agent/turn-stopping', { agent: { id: 'session-1' }, turn: 5 })
    await tick()

    const memory = await readFile(path.join(home, 'personas', 'tester', 'memory', 'memory.md'), 'utf8')
    assert.match(memory, /第一条救回来的/)

    const metrics = JSON.parse((await waitForFile(path.join(home, 'personas', 'tester', 'review', 'metrics.jsonl'))).trim().split('\n').pop())
    assert.equal(metrics.status, 'written')
    assert.equal(metrics.salvaged, 1)
  })
})

test('a truncated output is retried once with a bigger budget', async () => {
  await withTempHome(async (home) => {
    const host = fakeHost([
      { text: '{"ops":[{"target":"memory","action":"add","content":', finishKind: 'max-tokens' },
      { text: '{"ops":[{"target":"memory","action":"add","content":"重试成功"}]}', finishKind: 'stop' },
    ])
    apply(host.ctx, { personaId: 'tester' })
    await feedTurn(host)
    await emit(host.listeners, 'agent/turn-stopping', { agent: { id: 'session-1' }, turn: 6 })
    await tick()

    assert.equal(host.calls.length, 2)
    assert.ok(host.calls[1].maxTokens > host.calls[0].maxTokens)
    const memory = await readFile(path.join(home, 'personas', 'tester', 'memory', 'memory.md'), 'utf8')
    assert.match(memory, /重试成功/)
  })
})

test('an unparseable answer still leaves a metric line', async () => {
  await withTempHome(async (home) => {
    const host = fakeHost([{ text: '这不是 JSON', finishKind: 'stop' }])
    apply(host.ctx, { personaId: 'tester' })
    await feedTurn(host)
    await emit(host.listeners, 'agent/turn-stopping', { agent: { id: 'session-1' }, turn: 7 })
    await tick()

    const metrics = JSON.parse((await waitForFile(path.join(home, 'personas', 'tester', 'review', 'metrics.jsonl'))).trim().split('\n').pop())
    assert.equal(metrics.status, 'failed')
    assert.equal(metrics.reason, 'parse-failed')
  })
})
test('a full resident tier moves the stalest entry out instead of refusing the write', async () => {
  await withTempHome(async (home) => {
    const dir = path.join(home, 'personas', 'tester', 'memory')
    await mkdir(dir, { recursive: true })
    const oldText = '规则'.repeat(400)
    await writeFile(path.join(dir, 'memory.md'), `<!-- dsh-persona-kit v1 target=memory -->\n${oldText}\n`, 'utf8')

    const host = fakeHost([{ text: JSON.stringify({ ops: [{ target: 'memory', action: 'add', content: '一条新规则' }] }), finishKind: 'stop' }])
    apply(host.ctx, { personaId: 'tester', routeThreshold: 0.01 })
    await feedTurn(host)
    await emit(host.listeners, 'agent/turn-stopping', { agent: { id: 'session-1' }, turn: 9 })
    await tick()

    // 新事实写进去了，旧条目被移出（不是整条被拒）
    const memory = await readFile(path.join(dir, 'memory.md'), 'utf8')
    assert.match(memory, /一条新规则/, '新事实要进常驻')
    assert.equal(memory.includes(oldText.slice(0, 40)), false, '最久没被处理的那条要被移出')

    // 移出的原文进了主题，名字里带"移出-"，可搬回
    const topics = await readdir(path.join(home, 'personas', 'tester', 'topics'))
    assert.equal(topics.filter((name) => name.startsWith('移出-')).length, 1, '被移出的要落成主题')

    const metrics = JSON.parse((await waitForFile(path.join(home, 'personas', 'tester', 'review', 'metrics.jsonl'))).trim().split('\n').pop())
    assert.notEqual(metrics.status, 'rejected', '满了不该再整条拒绝')
  })
})

test("addOverflow:'reject' still refuses and names the stalest entries", async () => {
  await withTempHome(async (home) => {
    const dir = path.join(home, 'personas', 'tester', 'memory')
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, 'memory.md'), `<!-- dsh-persona-kit v1 target=memory -->\n${'规则'.repeat(400)}\n`, 'utf8')

    const host = fakeHost([{ text: JSON.stringify({ ops: [{ target: 'memory', action: 'add', content: '一条新规则' }] }), finishKind: 'stop' }])
    apply(host.ctx, { personaId: 'tester', routeThreshold: 0.01, addOverflow: 'reject' })
    await feedTurn(host)
    await emit(host.listeners, 'agent/turn-stopping', { agent: { id: 'session-1' }, turn: 9 })
    await tick()

    const log = await readFile(path.join(home, 'personas', 'tester', 'review', 'log.jsonl'), 'utf8')
    assert.match(log, /"reason":"threshold"/, '显式 reject 时要记下"被阈值拒绝"')
    assert.match(log, /最久没被处理的条目/, '回执要带候选，模型才知道合并谁')
    const metrics = JSON.parse((await waitForFile(path.join(home, 'personas', 'tester', 'review', 'metrics.jsonl'))).trim().split('\n').pop())
    assert.equal(metrics.status, 'rejected')
  })
})

test("addOverflow:'topic' still routes the add into the library when asked explicitly", async () => {
  await withTempHome(async (home) => {
    const dir = path.join(home, 'personas', 'tester', 'memory')
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, 'memory.md'), `<!-- dsh-persona-kit v1 target=memory -->\n${'规则'.repeat(400)}\n`, 'utf8')

    const host = fakeHost([{ text: JSON.stringify({ ops: [{ target: 'memory', action: 'add', content: '一条新规则' }] }), finishKind: 'stop' }])
    apply(host.ctx, { personaId: 'tester', routeThreshold: 0.01, addOverflow: 'topic' })
    await feedTurn(host)
    await emit(host.listeners, 'agent/turn-stopping', { agent: { id: 'session-1' }, turn: 9 })
    await tick()

    const log = await readFile(path.join(home, 'personas', 'tester', 'review', 'log.jsonl'), 'utf8')
    assert.match(log, /"redirected":true/)
    const topicFiles = await readdir(path.join(home, 'personas', 'tester', 'topics'))
    assert.equal(topicFiles.length, 1)
  })
})
test('a bare acknowledgement skips the review and says why', async () => {
  await withTempHome(async (home) => {
    const host = fakeHost([{ text: '{"ops":[]}', finishKind: 'stop' }])
    apply(host.ctx, { personaId: 'tester' })
    await emit(host.listeners, 'session/event', { id: 'session-1' }, { type: 'user/message', message: { content: [{ type: 'text', text: '嗯' }] } })
    await emit(host.listeners, 'agent/turn-stopping', { agent: { id: 'session-1' }, turn: 11 })
    await tick()

    assert.equal(host.calls.length, 0, '不该为一句「嗯」调用模型')
    const metrics = JSON.parse((await waitForFile(path.join(home, 'personas', 'tester', 'review', 'metrics.jsonl'))).trim().split('\n').pop())
    assert.equal(metrics.status, 'skipped')
    assert.equal(metrics.reason, 'trivial')
  })
})
test('a tight tier is rewritten by the background pass, not by the chat turn', async () => {
  await withTempHome(async (home) => {
    const host = fakeHost([
      { text: '{"ops":[]}', finishKind: 'stop' },                              // the review itself
      { text: '{"entries":["新条目甲","新条目乙"]}', finishKind: 'stop' },     // the consolidation pass
    ])
    apply(host.ctx, { personaId: 'tester', memoryLimit: 100, userLimit: 200 })
    // Fill the tier past 90% (2 × 48 chars + separators > 90).
    const dir = path.join(home, 'personas', 'tester', 'memory')
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, 'memory.md'), `<!-- dsh-persona-kit v1 target=memory -->\n${'甲'.repeat(48)}\n§\n${'乙'.repeat(48)}\n`, 'utf8')

    await feedTurn(host)
    await emit(host.listeners, 'agent/turn-stopping', { agent: { id: 'session-1' }, turn: 4 })
    await tick()

    assert.equal(host.calls.length, 2, '多出来的一次调用就是后台整理')
    const text = await readFile(path.join(dir, 'memory.md'), 'utf8')
    assert.match(text, /新条目甲/)
    assert.match(text, /新条目乙/)
    const metrics = (await waitForFile(path.join(home, 'personas', 'tester', 'review', 'metrics.jsonl')))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    const consolidate = metrics.find((item) => item.kind === 'consolidate')
    assert.ok(consolidate, '整理轮必须留下一条 metric')
    assert.equal(consolidate.status, 'written')
    assert.equal(consolidate.from, 2)
    assert.equal(consolidate.to, 2)
  })
})

test('a read-only tier is skipped by the reviewer, and says so in the log', async () => {
  await withTempHome(async (home) => {
    const reply = JSON.stringify({ ops: [{ target: 'memory', action: 'add', content: '这条不该被写进去' }] })
    const host = fakeHost(reply)
    apply(host.ctx, { personaId: 'tester' })
    const dir = path.join(home, 'personas', 'tester', 'memory')
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, 'policy.json'), JSON.stringify({ version: 1, readOnly: ['memory'] }), 'utf8')
    await writeFile(path.join(dir, 'memory.md'), '<!-- dsh-persona-kit v1 target=memory -->\n原有条目\n', 'utf8')

    await feedTurn(host)
    await emit(host.listeners, 'agent/turn-stopping', { agent: { id: 'session-1' }, turn: 6 })
    await tick()

    const text = await readFile(path.join(dir, 'memory.md'), 'utf8')
    assert.equal(text.includes('这条不该被写进去'), false, '只读档不能被复盘写入')
    const log = await waitForFile(path.join(home, 'personas', 'tester', 'review', 'log.jsonl'))
    assert.match(log, /read-only/)
  })
})

test('token usage reported by the stream lands in the metrics', async () => {
  await withTempHome(async (home) => {
    const host = fakeHost([{
      text: '{"ops":[]}',
      finishKind: 'stop',
      // The Host's TokenUsage is camelCase — the old snake_case fixture is exactly
      // why this test passed while every live metric read 0/0.
      usage: { inputTokens: 1200, outputTokens: 40, cacheReadTokens: 900 },
    }])
    apply(host.ctx, { personaId: 'tester' })
    await feedTurn(host)
    await emit(host.listeners, 'agent/turn-stopping', { agent: { id: 'session-1' }, turn: 12 })
    await tick()

    const metrics = JSON.parse((await waitForFile(path.join(home, 'personas', 'tester', 'review', 'metrics.jsonl'))).trim().split('\n').pop())
    assert.deepEqual(metrics.tokens, { in: 1200, out: 40, cacheRead: 900 })
    assert.equal(metrics.usageMissing, false)
  })
})

test('a stream without a usage chunk says so instead of reporting zeros silently', async () => {
  await withTempHome(async (home) => {
    const host = fakeHost([{ text: '{"ops":[]}', finishKind: 'stop' }])
    apply(host.ctx, { personaId: 'tester' })
    await feedTurn(host)
    await emit(host.listeners, 'agent/turn-stopping', { agent: { id: 'session-1' }, turn: 13 })
    await tick()

    const metrics = JSON.parse((await waitForFile(path.join(home, 'personas', 'tester', 'review', 'metrics.jsonl'))).trim().split('\n').pop())
    assert.deepEqual(metrics.tokens, { in: 0, out: 0, cacheRead: 0 })
    assert.equal(metrics.usageMissing, true)
    assert.match(String(metrics.recall.outcome), /unknown|disabled/)
  })
})

/** 让 review 跑一轮：喂一条用户消息，然后触发 turn-stopping，并等到日志落盘。 */
async function runOneTurn(host, { sessionId = 'session-extract', turn = 3, text: userText = '把发布窗口改成周四 18:00 之后不发版' } = {}) {
  await emit(host.listeners, 'session/event', { id: sessionId }, {
    type: 'user/message',
    message: { content: [{ type: 'text', text: userText }] },
  })
  const before = host.calls.length
  await emit(host.listeners, 'agent/turn-stopping', { agent: { id: sessionId }, turn })
  // review 是 fire-and-forget：等它调用过模型、再把写盘的时间留够，否则下一轮读不到上一轮的结果。
  for (let i = 0; i < 80 && host.calls.length === before; i += 1) await tick()
  await new Promise((resolve) => setTimeout(resolve, 300))
}

test('the judge prompt keeps the "what not to store" rules executable', () => {
  // 提示词文案本身也是行为契约：这三条塌了，"严落库"就退化成口号。
  assert.match(REVIEW_SYSTEM_PROMPT, /CHANGELOG 与 docs 里都查得到/, '第三问要有可执行版本')
  assert.match(REVIEW_SYSTEM_PROMPT, /一律不进常驻/, '要明确说出禁止项')
  assert.match(REVIEW_SYSTEM_PROMPT, /版本号与功能清单/, '要给出反例列表')
  assert.match(REVIEW_SYSTEM_PROMPT, /from=<facts 的序号>/, 'op 必须指回 fact')
})

test('the review prompt carries an observation date, the topic index and what this session already wrote', async () => {
  await withTempHome(async (home) => {
    const { writeTopic } = await import('../lib/topics.js')
    await writeTopic('tester', { slug: 'deploy-window', summary: '发布窗口与回滚', keywords: '发布', content: '周四 18:00 之后不发版。' })

    const host = fakeHost([
      { text: JSON.stringify({ facts: [{ text: '发布窗口：周四 18:00 之后不发版', kind: 'decision', when: '2026-11-20' }], ops: [{ from: 0, target: 'memory', action: 'add', content: '发布窗口：周四 18:00 之后不发版' }] }), finishKind: 'stop' },
      { text: JSON.stringify({ facts: [], ops: [], why: '本轮只是进度同步' }), finishKind: 'stop' },
    ])
    apply(host.ctx, { personaId: 'tester' })
    await runOneTurn(host)

    const prompt = host.calls[0].messages[1].content[0].text
    assert.match(prompt, /Observation Date/, '要有观察日期做时间锚')
    assert.match(prompt, /现有主题/, '要把主题索引喂进去，避免盲写重复主题')
    assert.match(prompt, /deploy-window/, '主题索引里要能看到已有主题')
    assert.match(prompt, /本会话已写入/, '要告诉它本会话写过什么')

    // 第二轮：本会话已写清单里应当出现第一条
    await runOneTurn(host, { turn: 4, text: '顺便把评审规则也记一下' })
    const second = host.calls.at(-1).messages[1].content[0].text
    assert.ok(second.includes('本会话已写入') && second.includes('发布窗口'), '第二轮要看到第一轮写过什么')
  })
})

test('an op that does not point back at a fact is dropped and counted', async () => {
  await withTempHome(async (home) => {
    const host = fakeHost([
      {
        text: JSON.stringify({
          facts: [{ text: '用户偏好简短回答', kind: 'preference' }],
          ops: [
            { from: 0, target: 'user', action: 'add', content: '偏好：回答要短' },
            { from: 7, target: 'user', action: 'add', content: '这条指向不存在的事实' },
          ],
        }),
        finishKind: 'stop',
      },
    ])
    apply(host.ctx, { personaId: 'tester' })
    await runOneTurn(host)

    const userFile = path.join(home, 'personas', 'tester', 'memory', 'user.md')
    const written = await readFile(userFile, 'utf8')
    assert.match(written, /回答要短/, '指回 fact 的那条要落库')
    assert.equal(written.includes('指向不存在的事实'), false, '指不回来的 op 要丢掉')

    const log = await readFile(path.join(home, 'personas', 'tester', 'review', 'log.jsonl'), 'utf8')
    assert.match(log, /"orphanOps":1/, '丢掉的 op 要记账')
  })
})

test('when nothing is written the log records the facts it saw and why', async () => {
  await withTempHome(async (home) => {
    const host = fakeHost([
      {
        text: JSON.stringify({
          facts: [{ text: '用户今天只是来同步进度', kind: 'episode' }],
          ops: [],
          why: '一次性进度，不是可复用判据',
        }),
        finishKind: 'stop',
      },
    ])
    apply(host.ctx, { personaId: 'tester' })
    await runOneTurn(host)

    const log = await readFile(path.join(home, 'personas', 'tester', 'review', 'log.jsonl'), 'utf8')
    assert.match(log, /一次性进度，不是可复用判据/, 'why 要落日志')
    assert.match(log, /"facts":\[/, '抽到的 facts 也要留档，方便看"抽到了却没落库"')
  })
})

test('a round that offers more ops than the cap is recorded as capped, not as "judged not worth writing"', async () => {
  await withTempHome(async (home) => {
    const facts = Array.from({ length: 7 }, (_, index) => ({ text: `事实${index}`, kind: 'lesson' }))
    // 内容必须彼此不相似：相似度 ≥0.8 会被合并，那样就测不出上限了。
    const fillers = '甲乙丙丁戊己庚'
    const ops = facts.map((_, index) => ({
      from: index,
      target: 'memory',
      action: 'add',
      content: `第${index}条判据：${fillers[index]}类场景要这样做。`,
    }))
    const host = fakeHost([{ text: JSON.stringify({ facts, ops }), finishKind: 'stop' }])
    apply(host.ctx, { personaId: 'tester' })
    await runOneTurn(host)

    const log = await readFile(path.join(home, 'personas', 'tester', 'review', 'log.jsonl'), 'utf8')
    assert.match(
      log,
      /"cappedOps":\{"offered":7,"kept":5,"dropped":\[/,
      '要记下：给了几条、留了几条、被截掉的尾巴预览',
    )

    const saved = (await readFile(path.join(home, 'personas', 'tester', 'memory', 'memory.md'), 'utf8'))
      .split('\n')
      .filter((line) => line.startsWith('第'))
    assert.equal(saved.length, 5, '默认上限就是 5 条')
  })
})
