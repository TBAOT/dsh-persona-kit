import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { apply } from '../lib/skills.js'

async function withTempHome(fn) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-persona-kit-skills-livectx-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    await fn(home)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  }
}

/** 同时记录 section 与 context 的假宿主。 */
function host() {
  const sections = new Map()
  const contexts = new Map()
  const ctx = {
    logger: { warn() {}, info() {} },
    on() {},
    effect(fn) {
      fn()
      return () => {}
    },
    systemPrompt: {
      section(section) {
        sections.set(section.name, section)
        return () => {}
      },
      context(context) {
        contexts.set(context.name, context)
        return () => {}
      },
    },
  }
  return { ctx, sections, contexts }
}

async function writeIndex(home) {
  const personas = path.join(home, 'personas')
  await mkdir(personas, { recursive: true })
  await writeFile(
    path.join(personas, 'index.json'),
    JSON.stringify({ version: 1, personas: [{ id: 'slot-1', name: 'A', workspaces: ['C:/proj/a'] }] }),
    'utf8',
  )
  return path.join(personas, 'slot-1', 'skills')
}

const skillFile = (name, description) => ['---', `name: ${name}`, `description: ${description}`, '---', '', '# 正文'].join('\n')

test('a skill installed mid-session reaches the runtime context on the next assembly', async () => {
  await withTempHome(async (home) => {
    const dir = await writeIndex(home)
    await mkdir(dir, { recursive: true })

    const { ctx, sections, contexts } = host()
    apply(ctx, {})
    const agent = { id: 'ctx-session', session: { header: { cwd: 'C:/proj/a' } } }

    // 第一次拼提示词：系统提示词里没有技能，runtime context 也就没有新增
    assert.equal(sections.get('persona:skills').text({ agent }), '')
    assert.equal(contexts.get('persona:skills-live').text({ agent }), '', '没有新增时不该占位置')

    // 会话中途装一个技能
    await mkdir(path.join(dir, 'zz-new-skill'), { recursive: true })
    await writeFile(path.join(dir, 'zz-new-skill', 'SKILL.md'), skillFile('zz-new-skill', '本会话新装的能力'), 'utf8')

    const live = contexts.get('persona:skills-live').text({ agent })
    assert.match(live, /本会话新增的私有技能/, '要有明确的小标题')
    assert.match(live, /zz-new-skill/, '新技能要出现在 context 里')
    assert.match(live, /本会话新装的能力/, '描述也要带上，否则不知道什么时候用')
    assert.match(live, /SKILL\.md/, '要给出可直接读的路径')
  })
})

test('after a fresh session nothing is duplicated: the baseline already contains the skill', async () => {
  await withTempHome(async (home) => {
    const dir = await writeIndex(home)
    await mkdir(path.join(dir, 'existing-skill'), { recursive: true })
    await writeFile(path.join(dir, 'existing-skill', 'SKILL.md'), skillFile('existing-skill', '早就装好的'), 'utf8')

    const { ctx, sections, contexts } = host()
    apply(ctx, {})
    const agent = { id: 'fresh-session', session: { header: { cwd: 'C:/proj/a' } } }

    assert.match(sections.get('persona:skills').text({ agent }), /existing-skill/, '系统提示词里本来就有')
    assert.equal(contexts.get('persona:skills-live').text({ agent }), '', '不该重复注入')
  })
})
