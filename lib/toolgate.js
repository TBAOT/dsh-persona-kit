/**
 * 工具输出闸门（通用原语）：在工具结果进入模型上下文之前，把"大而一次性"的输出压成
 * 头 + 尾 + 一句说明。原文落盘，需要细节时按路径读。
 *
 * 为什么在这里做：DSH 的 `tools/post-execute` 是瀑布钩子（Accept / replace / enrich / block），
 * 我们已经是插件，不需要外部进程或 MCP。
 *
 * 两种模式：
 *   - 度量（measure）：只统计"如果压能省多少"，原样放行（零风险，默认）；
 *   - 压缩（compress）：真的换成压缩后的 content（需把 toolGateMaxChars 设 > 0）。
 */
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

export const DEFAULT_THRESHOLD = 8000
export const DEFAULT_HEAD = 3000
export const DEFAULT_TAIL = 1500
/** 含这些特征的输出一律不压：报错文本要被原样看到。 */
export const RISKY = /\b(?:TypeError|ReferenceError|AssertionError|SyntaxError|RangeError)\b|Traceback|ELIFECYCLE|exit code: 1|✖|FAIL /
/** 这些工具的结果不压：本身是判据或结构化查询，截断会破坏语义。 */
export const DEFAULT_EXCLUDE = ['memory', 'memory_lookup', 'skill', 'ask_user_question']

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

export function dumpPath(persona, session, text, env = process.env) {
  const home = env.DSH_HOME || path.join(os.homedir(), '.dsh')
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
  const hash = createHash('sha1').update(String(text ?? '')).digest('hex').slice(0, 8)
  const sessionPart = String(session ?? 'nosession').replace(/^session-/, '').slice(0, 8)
  return path.join(home, 'personas', persona, 'review', 'tool-output', `${stamp}-${sessionPart}-${hash}.txt`)
}

/**
 * 注册瀑布监听。
 * @param {object} ctx Cordis 上下文
 * @param {object} options
 *   persona / measure（默认 true）/ maxChars（0=不压）/ head / tail / exclude / logger
 * @returns {() => void} 注销函数
 */
export function installToolGate(ctx, options = {}) {
  const {
    persona = 'default',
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

      const file = dumpPath(typeof persona === 'function' ? persona(exec) : persona, exec?.agent?.id, text, env)
      if (measure && maxChars <= 0) {
        // 度量模式：只记账，不改内容（零风险）。
        await record(env, { persona: typeof persona === 'function' ? persona(exec) : persona, tool: toolName, session: exec?.agent?.id ?? null, before: text.length, after: text.length, saved: 0, path: null, mode: 'measure' }, logger)
        return decision
      }

      // 压缩模式：先落盘；落盘失败就放弃压缩（宁可多花 token，也不丢数据）。
      try {
        await mkdir(path.dirname(file), { recursive: true })
        await writeFile(file, text, 'utf8')
      } catch (error) {
        logger?.warn?.(`[dsh-persona-kit] 工具输出落盘失败，已跳过压缩：${error instanceof Error ? error.message : String(error)}`)
        return decision
      }
      const compressed = compressText(text, { threshold, head, tail, note: file })
      if (!compressed) return decision
      await record(env, { persona: typeof persona === 'function' ? persona(exec) : persona, tool: toolName, session: exec?.agent?.id ?? null, before: text.length, after: compressed.length, saved: text.length - compressed.length, path: file, mode: 'compress' }, logger)
      return { kind: 'accept', content: [{ type: 'text', text: compressed }] }
    } catch (error) {
      logger?.warn?.(`[dsh-persona-kit] 工具闸门异常，已放行：${error instanceof Error ? error.message : String(error)}`)
      return decision
    }
  })
  return typeof dispose === 'function' ? dispose : () => {}
}

async function record(env, row, logger) {
  try {
    const home = env.DSH_HOME || path.join(os.homedir(), '.dsh')
    const file = path.join(home, 'personas', row.persona, 'review', 'tool-gate.jsonl')
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, `${JSON.stringify({ at: new Date().toISOString(), ...row })}\n`, { encoding: 'utf8', flag: 'a' })
  } catch (error) {
    logger?.warn?.(`[dsh-persona-kit] 工具闸门记账失败：${error instanceof Error ? error.message : String(error)}`)
  }
}

/** 汇总 tool-gate.jsonl：压了多少条、省了多少字符（给 health 用）。 */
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
