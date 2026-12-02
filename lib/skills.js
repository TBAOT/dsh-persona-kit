/**
 * dsh-persona-kit — persona-private skills (Host half).
 *
 * A persona may own skills that no other persona should see. The platform's
 * skill roots are global, and a bundle patch cannot compute a per-user absolute
 * path, so this plugin does the discovery itself: it reads `<persona>/skills/`
 * and injects an index of those skills into that persona's prompt only.
 *
 * The bodies stay on disk; the prompt carries name, description and the exact
 * file path, so the agent reads the file when it decides the skill applies.
 * Nothing is registered globally, which is what keeps other personas blind.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { personaDir, sanitizeId } from './store.js'
import { readIndexSync, resolvePersonaForCwd } from './roster.js'

export const name = 'persona-skills'
export const inject = ['systemPrompt']

const HEADER = '## 本角色私有技能'

/** Parse the tiny YAML frontmatter block used by SKILL.md. */
export function parseFrontmatter(text) {
  // 记事本/PowerShell 写出来的文件常带 BOM：不剥掉的话 `startsWith('---')` 失败，
  // front matter 整段被当成正文，索引行就只剩一个名字、没有描述。
  const source = String(text ?? '').replace(/^\uFEFF/, '')
  if (!source.startsWith('---')) return { meta: {}, body: source }
  const end = source.indexOf('\n---', 3)
  if (end < 0) return { meta: {}, body: source }
  const head = source.slice(3, end)
  const body = source.slice(end + 4)
  const meta = {}
  for (const line of head.split(/\r?\n/)) {
    const match = line.match(/^([A-Za-z_-]+)\s*:\s*(.*)$/)
    if (!match) continue
    const key = match[1]
    let value = match[2].trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    meta[key] = value
  }
  return { meta, body }
}

async function listSkillFiles(dir) {
  let entries = []
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch (error) {
    if (error && error.code === 'ENOENT') return []
    throw error
  }
  const files = []
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const candidate = path.join(dir, entry.name, 'SKILL.md')
      try {
        await fs.access(candidate)
        files.push(candidate)
      } catch {
        /* no SKILL.md */
      }
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
      files.push(path.join(dir, entry.name))
    }
  }
  return files.sort()
}

/** Read one persona's private skills as prompt-ready entries. */
export async function readPersonaSkills(personaId, env = process.env) {
  const dir = path.join(personaDir(personaId, env), 'skills')
  const files = await listSkillFiles(dir)
  const skills = []
  for (const file of files) {
    let text = ''
    try {
      text = await fs.readFile(file, 'utf8')
    } catch {
      continue
    }
    const entry = describeSkill(file, text)
    if (entry) skills.push(entry)
  }
  return skills
}

function listSkillFilesSync(dir) {
  let entries = []
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch (error) {
    if (error && error.code === 'ENOENT') return []
    throw error
  }
  const files = []
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const candidate = path.join(dir, entry.name, 'SKILL.md')
      if (existsSync(candidate)) files.push(candidate)
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
      files.push(path.join(dir, entry.name))
    }
  }
  return files.sort()
}

/** Synchronous variant, for prompt assembly (which cannot await). */
export function readPersonaSkillsSync(personaId, env = process.env) {
  const dir = path.join(personaDir(personaId, env), 'skills')
  const skills = []
  for (const file of listSkillFilesSync(dir)) {
    let text = ''
    try {
      text = readFileSync(file, 'utf8')
    } catch {
      continue
    }
    const entry = describeSkill(file, text)
    if (entry) skills.push(entry)
  }
  return skills
}

function describeSkill(file, text) {
  const { meta } = parseFrontmatter(text)
  const fallbackName =
    path.basename(path.dirname(file)) === 'skills' ? path.basename(file, '.md') : path.basename(path.dirname(file))
  const name = String(meta.name ?? fallbackName).trim()
  if (!name) return undefined
  return {
    name,
    description: String(meta.description ?? '').trim(),
    whenToUse: String(meta.whenToUse ?? '').trim(),
    path: file,
  }
}

/** Render the index block; empty string when the persona owns nothing. */
export function renderSkillIndex(skills) {
  if (!skills.length) return ''
  const rows = skills.map((skill) => {
    const when = skill.whenToUse ? `（何时用：${skill.whenToUse}）` : ''
    const desc = skill.description ? ` — ${skill.description}` : ''
    return `- \`${skill.name}\`${desc}${when}\n  完整说明：${skill.path}`
  })
  return [HEADER, '', '这些技能只属于当前角色。需要时用文件工具读取上面的路径。', '', ...rows].join('\n')
}

export function apply(ctx, config = {}) {
  const fallbackPersona = sanitizeId(config.personaId ?? 'default')
  const enabled = config.enabled !== false
  if (!enabled) return { disabled: true }

  /**
   * agent id → { block, signature, names }。
   *
   * `names` 是这个会话**第一次拼提示词时**系统提示词里已有的技能。
   * 之后新增/变更的技能不进系统提示词（平台不一定重发），
   * 由 runtime context 的「本会话新增技能」补上——那一层每轮都重算。
   */
  const blocks = new Map()

  /** 目录签名：技能目录 + 每个子目录 + 每个 SKILL.md 的 mtime/大小。 */
  const skillsSignature = (persona) => {
    const dir = path.join(personaDir(persona), 'skills')
    const parts = []
    try {
      const stat = statSync(dir)
      parts.push(`${stat.mtimeMs}`)
      for (const name of readdirSync(dir).sort()) {
        parts.push(`${name}`)
        const skillFile = path.join(dir, name, 'SKILL.md')
        try {
          const fileStat = statSync(skillFile)
          parts.push(`${fileStat.mtimeMs}:${fileStat.size}`)
        } catch {
          /* 不是目录形态的技能，忽略 */
        }
      }
    } catch {
      return 'none'
    }
    return parts.join('|')
  }

  const blockOf = (agent) => {
    if (!agent?.id) return ''
    let persona = fallbackPersona
    const cwd = agent?.session?.header?.cwd
    if (typeof cwd === 'string' && cwd) {
      const hit = resolvePersonaForCwd(readIndexSync(process.env), cwd)
      if (hit) persona = hit.id
    }
    const signature = `${persona}::${skillsSignature(persona)}`
    const cached = blocks.get(agent.id)
    if (cached && cached.signature === signature) return cached.block
    let skills = []
    try {
      skills = readPersonaSkillsSync(persona)
    } catch (error) {
      ctx.logger?.warn?.(`[dsh-persona-kit] 读取私有技能失败：${error instanceof Error ? error.message : String(error)}`)
    }
    const block = renderSkillIndex(skills)
    const names = cached?.names ?? skills.map((skill) => skill.name)
    blocks.set(agent.id, { block, signature, names, persona, skills })
    return block
  }

  /**
   * 本会话新增/变更的技能：进 runtime context，每轮重算。
   *
   * 系统提示词那一层靠平台重发，实测不可靠——用户装完技能就是"用不上"。
   * 这一层是保底：新技能的名字、描述、路径每轮都送到模型眼前，不看缓存脸色。
   */
  const freshSkillsBlock = (agent) => {
    if (!agent?.id) return ''
    const entry = blocks.get(agent.id)
    if (!entry) return ''
    const known = new Set(entry.names ?? [])
    const persona = entry.persona ?? fallbackPersona
    let skills = []
    try {
      skills = readPersonaSkillsSync(persona)
    } catch {
      return ''
    }
    const fresh = skills.filter((skill) => !known.has(skill.name))
    if (!fresh.length) return ''
    const rows = fresh.slice(0, 5).map((skill) => {
      const when = skill.whenToUse ? `（何时用：${skill.whenToUse}）` : ''
      const desc = skill.description ? ` — ${skill.description.slice(0, 160)}` : '（没有描述）'
      return `- \`${skill.name}\`${desc}${when}\n  完整说明：${skill.path}`
    })
    return ['## 本会话新增的私有技能', '', '这些是本会话开始之后装的，系统提示词里可能还没有；需要时直接读上面的路径。', '', ...rows].join('\n')
  }

  ctx.on('agent/disposed', ({ agent }) => {
    if (agent?.id) blocks.delete(agent.id)
  })

  ctx.effect(() =>
    ctx.systemPrompt.section({
      name: 'persona:skills',
      order: 0.63,
      text: (assembly) => blockOf(assembly?.agent),
    }),
  )

  // 保底通道：中途装的技能走 runtime context，每轮都重算，不依赖系统提示词是否重发。
  ctx.effect(() => {
    if (typeof ctx.systemPrompt?.context !== 'function') return () => {}
    return ctx.systemPrompt.context({
      name: 'persona:skills-live',
      order: 0.64,
      text: (context) => freshSkillsBlock(context?.agent),
    })
  })

  /**
   * 把私有技能挂进平台的技能目录，这样 `/` 菜单里也能直接选。
   *
   * 宿主的 `skills` 服务是**分层**的：注册落在"调用上下文所在的层"，而本插件挂在全局层，
   * 所以不能指望用"层"来做隔离。这里按 cwd 解析角色（与提示词注入同一条规则），
   * 让不同工作区里的会话只看到**自己角色**的私有技能。
   *
   * 风险控制：整段 try/catch。平台目录一旦被喂进畸形数据，会连累整个 `/` 菜单，
   * 所以任何异常都只降级为"菜单里没有这些技能"，绝不影响启动与其他功能。
   */
  const registerSkillProvider = () => {
    if (config.skillsMenu === false) return
    const service = typeof ctx.get === 'function' ? ctx.get('skills') : undefined
    if (!service || typeof service.registerProvider !== 'function') return
    ctx.effect(() =>
      service.registerProvider(() => ({
        name: 'dsh-persona-kit',
        async list(options) {
          try {
            const index = readIndexSync(process.env)
            const hit = options?.cwd ? resolvePersonaForCwd(index, options.cwd) : undefined
            const persona = hit ?? index.personas.find((item) => item.id === fallbackPersona)
            if (!persona) return []
            const found = await readPersonaSkills(persona.id)
            return found.map((skill, rank) => ({
              name: skill.name,
              description: skill.description || '（没有描述）',
              whenToUse: skill.whenToUse || undefined,
              path: skill.path,
              source: 'custom',
              provider: 'dsh-persona-kit',
              invocation: { modelInvocable: true, userInvocable: true },
              resourceBase: { kind: 'directory', path: path.dirname(skill.path) },
              rank,
              locator: { file: skill.path, persona: persona.id },
            }))
          } catch (error) {
            ctx.logger?.warn?.(`[dsh-persona-kit] 技能目录列举失败：${error instanceof Error ? error.message : String(error)}`)
            return []
          }
        },
        async get(candidate) {
          const file = candidate?.locator?.file ?? candidate?.path
          if (!file) return undefined
          try {
            const text = await fs.readFile(file, 'utf8')
            const { body } = parseFrontmatter(text)
            return { ...candidate, content: String(body ?? '').trim() }
          } catch (error) {
            ctx.logger?.warn?.(`[dsh-persona-kit] 读取技能失败：${error instanceof Error ? error.message : String(error)}`)
            return undefined
          }
        },
      })),
    )
  }

  try {
    registerSkillProvider()
  } catch (error) {
    ctx.logger?.warn?.(`[dsh-persona-kit] 技能菜单注册失败（不影响其他功能）：${error instanceof Error ? error.message : String(error)}`)
  }

  return { personaId: fallbackPersona }
}
