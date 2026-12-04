/**
 * dsh-tool-gate —— 在工具结果进入模型上下文之前，把"大而一次性"的输出压成 头 + 尾 + 说明。
 *
 * 为什么是独立插件：它约束的是**所有角色、所有工具**的上下文成本，与记忆无关。
 * 塞进记忆插件会形成隐式耦合（关记忆=关闸门），也让人分不清哪个开关管什么。
 *
 * 两种模式：
 *   - maxChars = 0（默认）：只度量，原样放行，把"本来能省多少"写进日志；
 *   - maxChars > 0：真的压缩，原文先落盘，落盘失败就放弃压缩。
 *
 * 数据目录：~/.dsh/tool-gate/
 *   outputs/<时间>-<会话8>-<hash8>.txt   被压缩的原文
 *   log.jsonl                            每次压缩/度量的记录
 */
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

export const name = 'tool-gate'
/** 挂了 tools 服务的插件才有意义；没有就不启用（老宿主不会因此报错）。 */
export const inject = []

export const DEFAULT_THRESHOLD = 8000
export const DEFAULT_HEAD = 3000
export const DEFAULT_TAIL = 1500
/** 含这些特征的输出一律不压：报错文本要被原样看到。 */
export const RISKY = /\b(?:TypeError|ReferenceError|AssertionError|SyntaxError|RangeError)\b|Traceback|ELIFECYCLE|exit code: 1|✖|FAIL /
/** 这些工具的结果不压：本身是判据或结构化查询，截断会破坏语义。 */
export const DEFAULT_EXCLUDE = ['memory', 'memory_lookup', 'skill', 'ask_user_question']

export const gateDir = (env = process.env) => path.join(env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'tool-gate')

/** 把一段文本压成 头 + 尾 + 说明。返回 null 表示不需要压。 */
export function compressText(text, { threshold = DEFAULT_THRESHOLD, head = DEFAULT_HEAD, tail = DEFAULT_TAIL, note = '' } = {}) {
  const value = String(text ?? '')
  if (value.length <= threshold) return null
  const omitted = value.length - head - tail
  if (omitted <= 0) return null
  const hint = note ? `完整输出在 ${note}，需要细节可用 read 精确取一段。` : '完整输出已留档，需要细节可用 read 或重跑更窄的命令。'
  return `${value.slice(0, head)}\n\n…（已省略 ${omitted} 字符。${hint}）…\n\n${value.slice(-tail)}`
}

/** 是否该压：长度、是否报错、工具是否在排除名单里。 */
export function shouldCompress({ text, toolName = '', isError = false, threshold = DEFAULT_THRESHOLD, exclude = DEFAULT_EXCLUDE } = {}) {
  if (isError) return false
  if (exclude.includes(String(toolName))) return false
  const value = String(text ?? '')
  if (value.length <= threshold) return false
  if (RISKY.test(value)) return false
  return true
}

/** 从结果里取出"给模型看的文本"（content 里所有 text 块拼起来）。 */
export function textOfContent(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((block) => (typeof block === 'string' ? block : block?.type === 'text' ? String(block.text ?? '') : ''))
    .join('')
}

export function dumpPath(session, text, env = process.env) {
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
  const hash = createHash('sha1').update(String(text ?? '')).digest('hex').slice(0, 8)
  const sessionPart = String(session ?? 'nosession').replace(/^session-/, '').slice(0, 8)
  return path.join(gateDir(env), 'outputs', `${stamp}-${sessionPart}-${hash}.txt`)
}

/**
 * 注册瀑布监听。
 * @returns {() => void} 注销函数
 */
export function installToolGate(ctx, options = {}) {
  const {
    measure = true,
    maxChars = 0,
    head = DEFAULT_HEAD,
    tail = DEFAULT_TAIL,
    exclude = DEFAULT_EXCLUDE,
    env = process.env,
    logger,
  } = options
  if (typeof ctx?.on !== 'function') return () => {}

  const dispose = ctx.on('tools/post-execute', async (exec, result, next) => {
    const decision = typeof next === 'function' ? await next() : { kind: 'accept' }
    try {
      // 只处理"接受"且成功的结果；block/错误结果原样放行。
      if (!decision || decision.kind !== 'accept') return decision
      if (!result || result.isError) return decision
      const content = decision.content ?? result.content
      const text = textOfContent(content)
      if (!text) return decision
      const toolName = String(exec?.name ?? '')
      const threshold = maxChars > 0 ? maxChars : DEFAULT_THRESHOLD
      if (!shouldCompress({ text, toolName, isError: false, threshold, exclude })) return decision

      const session = exec?.agent?.id ?? null
      const file = dumpPath(session, text, env)

      if (maxChars <= 0 || measure === 'measure-only') {
        // 度量模式：只记账，不改内容（零风险）。
        await record(env, { tool: toolName, session, before: text.length, after: text.length, saved: 0, path: null, mode: 'measure' }, logger)
        return decision
      }

      // 压缩模式：先落盘；落盘失败就放弃压缩（宁可多花 token，也不丢数据）。
      try {
        await mkdir(path.dirname(file), { recursive: true })
        await writeFile(file, text, 'utf8')
      } catch (error) {
        logger?.warn?.(`[dsh-tool-gate] 落盘失败，已跳过压缩：${error instanceof Error ? error.message : String(error)}`)
        return decision
      }
      const compressed = compressText(text, { threshold, head, tail, note: file })
      if (!compressed) return decision
      await record(env, { tool: toolName, session, before: text.length, after: compressed.length, saved: text.length - compressed.length, path: file, mode: 'compress' }, logger)
      return { kind: 'accept', content: [{ type: 'text', text: compressed }] }
    } catch (error) {
      logger?.warn?.(`[dsh-tool-gate] 闸门异常，已放行：${error instanceof Error ? error.message : String(error)}`)
      return decision
    }
  })
  return typeof dispose === 'function' ? dispose : () => {}
}

async function record(env, row, logger) {
  try {
    const file = path.join(gateDir(env), 'log.jsonl')
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, `${JSON.stringify({ at: new Date().toISOString(), ...row })}\n`, { encoding: 'utf8', flag: 'a' })
  } catch (error) {
    logger?.warn?.(`[dsh-tool-gate] 记账失败：${error instanceof Error ? error.message : String(error)}`)
  }
}

/** 汇总日志：压了多少条、省了多少字符。 */
export function summarizeGate(rows = []) {
  let compressed = 0
  let measured = 0
  let saved = 0
  for (const row of rows) {
    if (row?.mode === 'compress') {
      compressed += 1
      saved += Number(row.saved ?? 0)
    } else if (row?.mode === 'measure') {
      measured += 1
    }
  }
  return { compressed, measured, saved }
}

export function apply(ctx, config = {}) {
  const maxChars = Math.max(0, Number(config.maxChars ?? 0))
  const head = Math.max(200, Number(config.head ?? DEFAULT_HEAD))
  const tail = Math.max(100, Number(config.tail ?? DEFAULT_TAIL))
  const exclude = Array.isArray(config.exclude) ? config.exclude.map(String) : DEFAULT_EXCLUDE
  try {
    ctx.effect(() =>
      installToolGate(ctx, { maxChars, head, tail, exclude, logger: ctx.logger }),
    )
  } catch (error) {
    // 闸门只是省 token：它自己坏了绝不能让宿主起不来。
    ctx.logger?.warn?.(`[dsh-tool-gate] 初始化失败，已停用：${error instanceof Error ? error.message : String(error)}`)
  }
  return { maxChars, head, tail }
}
