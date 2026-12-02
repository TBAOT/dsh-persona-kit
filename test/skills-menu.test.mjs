import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { apply } from '../lib/skills.js'

/**
 * `/` 菜单里的技能来自宿主 `skills` 服务。本插件挂在全局层，所以必须**按 cwd 解析角色**，
 * 否则一个角色的私有技能会漏给所有人。这条测试锁住两件事：
 *   1) 不同工作区只拿到自己角色的技能；
 *   2) get() 能读出正文（菜单点了才有内容可注入）。
 */
function hostWithSkills() {
  let provider
  const ctx = {
    logger: { warn() {}, info() {} },
    on: () => () => {},
    effect(fn) {
      const dispose = fn()
      return () => (typeof dispose === 'function' ? dispose() : undefined)
    },
    get: (key) => (key === 'skills' ? { registerProvider: (factory) => ((provider = factory()), () => {}) } : undefined),
    systemPrompt: { section: () => () => {}, context: () => () => {} },
  }
  return { ctx, provider: () => provider }
}

async function withTempHome(fn) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-persona-kit-skills-menu-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  await mkdir(path.join(home, 'personas', 'alpha', 'skills', 'only-alpha'), { recursive: true })
  await mkdir(path.join(home, 'personas', 'beta', 'skills', 'only-beta'), { recursive: true })
  await writeFile(
    path.join(home, 'personas', 'alpha', 'skills', 'only-alpha', 'SKILL.md'),
    '---\nname: only-alpha\ndescription: 甲角色专用的技能\nwhenToUse: 甲的场景\n---\n正文：甲的做法。\n',
    'utf8',
  )
  await writeFile(
    path.join(home, 'personas', 'beta', 'skills', 'only-beta', 'SKILL.md'),
    '---\nname: only-beta\ndescription: 乙角色专用的技能\n---\n正文：乙的做法。\n',
    'utf8',
  )
  await writeFile(
    path.join(home, 'personas', 'index.json'),
    JSON.stringify({
      personas: [
        { id: 'alpha', name: '甲', workspaces: [path.join(home, 'work', 'a')] },
        { id: 'beta', name: '乙', workspaces: [path.join(home, 'work', 'b')] },
      ],
    }),
    'utf8',
  )
  try {
    await fn(home)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

test('the skill provider lists only the persona that owns the cwd', async () => {
  await withTempHome(async (home) => {
    const { ctx, provider } = hostWithSkills()
    apply(ctx, { personaId: 'alpha' })
    const skills = provider()
    assert.ok(skills, '应当向宿主注册技能提供者')

    const inAlpha = await skills.list({ cwd: path.join(home, 'work', 'a', 'src') })
    assert.deepEqual(inAlpha.map((item) => item.name), ['only-alpha'])
    assert.equal(inAlpha[0].invocation.userInvocable, true, '要能在菜单里选')
    assert.equal(inAlpha[0].source, 'custom')

    const inBeta = await skills.list({ cwd: path.join(home, 'work', 'b') })
    assert.deepEqual(inBeta.map((item) => item.name), ['only-beta'], '不能把甲的角色技能漏给乙')

    const unbound = await skills.list({ cwd: path.join(home, 'nowhere') })
    assert.deepEqual(unbound.map((item) => item.name), ['only-alpha'], '没有绑定工作区时回落到当前角色')

    const body = await skills.get(inAlpha[0])
    assert.match(body.content, /正文：甲的做法/, 'get() 要返回正文，菜单选中才有内容')
  })
})

test('a broken skill directory degrades to an empty list instead of breaking the menu', async () => {
  await withTempHome(async (home) => {
    const { ctx, provider } = hostWithSkills()
    // index.json 被写坏：平台目录不能因为我们的错误而整体崩掉。
    await writeFile(path.join(home, 'personas', 'index.json'), '{ not json', 'utf8')
    apply(ctx, { personaId: 'alpha' })
    const skills = provider()
    const listed = await skills.list({ cwd: path.join(home, 'work', 'a') })
    assert.ok(Array.isArray(listed), '至少返回数组，不能抛异常')
  })
})
