import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { apply } from '../lib/skills.js'

async function withTempHome(fn) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-persona-kit-skills-live-'))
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

function hostWithSections() {
  const sections = new Map()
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
    },
  }
  return { ctx, sections }
}

test('a skill added mid-session shows up on the next assembly', async () => {
  await withTempHome(async (home) => {
    const personas = path.join(home, 'personas')
    const dir = path.join(personas, 'slot-1', 'skills')
    await mkdir(dir, { recursive: true })
    await writeFile(
      path.join(personas, 'index.json'),
      JSON.stringify({ version: 1, personas: [{ id: 'slot-1', name: 'A', workspaces: ['C:/proj/a'] }] }),
      'utf8',
    )

    const { ctx, sections } = hostWithSections()
    apply(ctx, {})
    const section = sections.get('persona:skills')
    const agent = { id: 'mid-session', session: { header: { cwd: 'C:/proj/a' } } }

    assert.equal(section.text({ agent }), '', '一开始没有技能')

    // 会话中途装一个技能：目录签名变了，下一次拼提示词就该看到它
    await mkdir(path.join(dir, 'karpathy-guidelines'), { recursive: true })
    await writeFile(
      path.join(dir, 'karpathy-guidelines', 'SKILL.md'),
      ['---', 'name: karpathy-guidelines', 'description: 行为守则', '---', '', '# 正文'].join('\n'),
      'utf8',
    )

    assert.match(section.text({ agent }), /karpathy-guidelines/, '装了就该出现，不必重开会话')
  })
})

test('editing a skill description also refreshes the index', async () => {
  await withTempHome(async (home) => {
    const personas = path.join(home, 'personas')
    const dir = path.join(personas, 'slot-1', 'skills', 'sql-review')
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(personas, 'index.json'), JSON.stringify({ version: 1, personas: [{ id: 'slot-1', name: 'A', workspaces: ['C:/proj/a'] }] }), 'utf8')
    await writeFile(path.join(dir, 'SKILL.md'), ['---', 'name: sql-review', 'description: 旧描述', '---', '', '# 正文'].join('\n'), 'utf8')

    const { ctx, sections } = hostWithSections()
    apply(ctx, {})
    const section = sections.get('persona:skills')
    const agent = { id: 'edit-session', session: { header: { cwd: 'C:/proj/a' } } }
    assert.match(section.text({ agent }), /旧描述/)

    await writeFile(path.join(dir, 'SKILL.md'), ['---', 'name: sql-review', 'description: 新描述', '---', '', '# 正文'].join('\n'), 'utf8')
    assert.match(section.text({ agent }), /新描述/, '改了描述也要刷新')
  })
})
