import { mkdtemp, readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../lib/review.js'

const home = await mkdtemp(path.join(os.tmpdir(), 'capcheck-'))
process.env.DSH_HOME = home

const listeners = new Map()
const facts = Array.from({ length: 7 }, (_, index) => ({ text: `事实${index}`, kind: 'lesson' }))
const fillers = '甲乙丙丁戊己庚'
const ops = facts.map((_, index) => ({
  from: index,
  target: 'memory',
  action: 'add',
  content: `第${index}条判据：${fillers[index]}类场景要这样做。`,
}))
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
      const text = JSON.stringify({ facts, ops })
      return (async function* () {
        yield { type: 'text-delta', text }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  },
}
apply(ctx, { personaId: 'tester' })

const emit = (name, ...args) => Promise.all((listeners.get(name) ?? []).map((handler) => handler(...args)))
await emit('session/event', { id: 's1' }, { type: 'user/message', message: { content: [{ type: 'text', text: '记一下' }] } })
await emit('agent/turn-stopping', { agent: { id: 's1' }, turn: 2 })
await new Promise((resolve) => setTimeout(resolve, 400))

const line = (await readFile(path.join(home, 'personas', 'tester', 'review', 'log.jsonl'), 'utf8')).trim().split('\n').pop()
console.log('含 cappedOps:', line.includes('cappedOps'))
const match = /"cappedOps":\{[^}]*\}/.exec(line)
console.log(match ? match[0] : '(没有)')
const memory = await readFile(path.join(home, 'personas', 'tester', 'memory', 'memory.md'), 'utf8')
console.log('落库条数:', memory.split('\n').filter((row) => row.startsWith('第')).length)
