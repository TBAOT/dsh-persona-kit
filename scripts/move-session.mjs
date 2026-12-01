/**
 * 把一个会话迁到另一个工作区（DSH 没有内置的"移动会话"操作）。
 *
 *   node scripts/move-session.mjs --session=<id> --to=<工作区绝对路径> [--dry-run]
 *
 * 要改三处，缺一处就会出现"列表里在工作区 A、记忆按工作区 B 算"的错位：
 *   1. `~/.dsh/storages/workspace.json` 的 tables.workspaces[*].sessionIds
 *   2. 会话目录：`~/.dsh/sessions/<旧工作区编码>/<session-id>/` → 新工作区目录
 *   3. 会话头（jsonl 第一条 session 事件）里的 `cwd`
 *
 * 会先把会话目录与 workspace.json 备份到 `~/.dsh/trash/`。
 * **请在关闭 DSH 后运行**：运行中的宿主会缓存工作区与会话列表，写盘可能被覆盖。
 */
import { cp, mkdir, rename, writeFile } from 'node:fs/promises'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import zlib from 'node:zlib'

const arg = (name) => process.argv.find((item) => item.startsWith(`--${name}=`))?.split('=')[1]
const dryRun = process.argv.includes('--dry-run')
// 也支持从 JSON 读参数：批处理文件里不能出现非 ASCII 路径（cmd 用 OEM 代码页解析，
// 中文会被拆成垃圾命令），所以 .cmd 只传 --request=<纯英文路径>。
const requestFile = String(arg('request') ?? '').trim()
const request = requestFile ? JSON.parse(readFileSync(path.resolve(requestFile), 'utf8')) : {}
const sessionId = String(arg('session') ?? request.session ?? '').trim()
const targetPath = String(arg('to') ?? request.to ?? '').trim()
const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
const sessionsRoot = path.join(home, 'sessions')
const workspaceFile = path.join(home, 'storages', 'workspace.json')

/**
 * DSH 的工作区目录名：盘符与分隔符变 `-`；**一整段**非 ASCII 用 `~HEX~HEX~` 包起来
 * （连续的 CJK 同一个 `~` 组，不是每个字一对波浪线），整体用 `--` 包裹。
 * 例：`C:\A\work\优质项目\dsh-persona-kit` → `--C-A-work-~4F18~8D28~9879~76EE~-dsh-persona-kit--`
 */
export function encodeWorkspace(dir) {
  const normalized = path.resolve(dir).replace(/^([A-Za-z]):/, '$1')
  const parts = normalized.split(/[\\/]/).filter(Boolean)
  const encoded = parts.map((part) => {
    let out = ''
    let run = []
    const flush = () => {
      if (!run.length) return
      out += `~${run.join('~')}`
      run = []
    }
    for (const char of part) {
      if (/[A-Za-z0-9._-]/.test(char)) {
        flush()
        out += char
      } else {
        run.push(char.codePointAt(0).toString(16).toUpperCase().padStart(4, '0'))
      }
    }
    flush()
    return out
  })
  return `--${encoded.join('-')}--`
}

function findSessionDir() {
  for (const project of readdirSync(sessionsRoot)) {
    const dir = path.join(sessionsRoot, project, sessionId)
    if (existsSync(dir)) return { dir, project }
  }
  return null
}

/** 多帧 zstd：逐帧解压 → 改第一行 → 逐帧压缩（保持帧结构）。 */
export function rewriteHeaderCwd(buffer, nextCwd) {
  const frames = []
  let offset = 0
  while (offset < buffer.length) {
    const magic = buffer.readUInt32LE(offset)
    if (magic !== 0xfd2fb528) {
      // 不是 zstd 帧头：把剩下的原样带上（保守，不猜）
      frames.push(buffer.subarray(offset))
      offset = buffer.length
      break
    }
    const next = buffer.indexOf(Buffer.from([0x28, 0xb5, 0x2f, 0xfd]), offset + 4)
    const end = next < 0 ? buffer.length : next
    frames.push(buffer.subarray(offset, end))
    offset = end
  }

  const out = []
  let patched = 0
  for (const frame of frames) {
    let text = ''
    try {
      text = zlib.zstdDecompressSync(frame).toString('utf8')
    } catch {
      out.push(frame)
      continue
    }
    if (patched === 0) {
      const lines = text.split('\n')
      for (let i = 0; i < Math.min(lines.length, 3); i += 1) {
        if (!lines[i].includes('"type":"session"')) continue
        const record = JSON.parse(lines[i])
        record.cwd = nextCwd
        lines[i] = JSON.stringify(record)
        patched += 1
        break
      }
      text = lines.join('\n')
    }
    out.push(zlib.zstdCompressSync(Buffer.from(text, 'utf8')))
  }
  return { buffer: Buffer.concat(out), patched, frames: frames.length }
}

async function main() {
  // 参数校验放在 main 里：这个文件被测试 import 时不应该因为缺参数就 exit。
  if (!sessionId || !targetPath) {
    console.error('用法：node scripts/move-session.mjs --session=<id> --to=<工作区绝对路径> [--dry-run]')
    process.exit(1)
  }
  const found = findSessionDir()
  if (!found) {
    console.error(`找不到会话目录：${sessionId}`)
    process.exit(1)
  }
  const store = JSON.parse(readFileSync(workspaceFile, 'utf8'))
  const table = store.tables?.workspaces ?? {}
  const targetEntry = Object.entries(table).find(([, value]) => path.resolve(String(value.path)) === path.resolve(targetPath))
  if (!targetEntry) {
    console.error(`工作区不存在：${targetPath}\n现有：${Object.values(table).map((value) => value.path).join('、')}`)
    process.exit(1)
  }
  const [targetId, target] = targetEntry
  const sourceEntry = Object.entries(table).find(([, value]) => (value.sessionIds ?? []).includes(sessionId))
  const targetDirName = encodeWorkspace(targetPath)
  const file = path.join(found.dir, 'session.v4.jsonl.zstd')

  console.log(`会话：${sessionId}`)
  console.log(`  现在：${found.project}  ← ${sourceEntry ? sourceEntry[1].path : '(未登记在工作区表里)'}`)
  console.log(`  目标：${targetDirName}  ← ${target.path}`)
  console.log(`  文件：${file}（${(readFileSync(file).length / 1048576).toFixed(1)} MB）`)

  if (dryRun) {
    console.log('\n--dry-run：不做任何写操作。')
    return
  }

  const stamp = new Date().toISOString().slice(0, 10)
  const backup = path.join(home, 'trash', `${stamp}-move-session-${sessionId.slice(8, 16)}`)
  await mkdir(backup, { recursive: true })
  await cp(found.dir, path.join(backup, 'session'), { recursive: true })
  await cp(workspaceFile, path.join(backup, 'workspace.json'))
  console.log(`备份 → ${backup}`)

  const { buffer, patched, frames } = rewriteHeaderCwd(readFileSync(file), path.resolve(targetPath))
  if (!patched) {
    console.error('没有在会话头里找到 session 事件，已中止（备份留着）')
    process.exit(1)
  }
  await writeFile(file, buffer)
  console.log(`会话头已改 cwd（${frames} 帧，命中 ${patched} 条 session 事件）`)

  const destination = path.join(sessionsRoot, targetDirName, sessionId)
  await mkdir(path.dirname(destination), { recursive: true })
  if (existsSync(destination)) {
    console.error(`目标目录已存在：${destination}（未覆盖，已中止）`)
    process.exit(1)
  }
  await rename(found.dir, destination)
  console.log(`目录已移动 → ${destination}`)

  for (const [id, value] of Object.entries(table)) {
    const list = Array.isArray(value.sessionIds) ? value.sessionIds : []
    value.sessionIds = id === targetId ? [...new Set([...list, sessionId])] : list.filter((item) => item !== sessionId)
  }
  // workspace.json 的 updatedAt 是 **ISO 字符串**（如 2026-11-17T09:56:55.781Z）。
  // 曾写成 Date.now() 的数字时间戳 → DSH 启动时校验 workspace 表失败，
  // workspaceController 整个服务起不来（gateway 报 unavailable），血亏一次。
  target.updatedAt = new Date().toISOString()
  store.tables.workspaces[targetId] = target
  assertWorkspaceTable(store.tables.workspaces)
  await writeFile(workspaceFile, `${JSON.stringify(store, null, 2)}\n`, 'utf8')
  console.log('workspace.json 已更新（旧工作区移除、目标工作区追加）')
  console.log('\n完成。重开 DSH 后确认：会话出现在目标工作区、角色仍是「验证角色」。')
}

const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/

/**
 * 写盘前把"宿主字段的类型"检查一遍。
 * 教训：类型写错不会当场报错，而是等 DSH 下次启动时整张表校验失败、
 * workspaceController 服务起不来——排查成本极高。
 *
 * 只认严格 ISO 形状：`Date.parse('2026/11/18')` 在 V8 里是合法的，
 * 用 Date.parse 当关卡会放过斜杠日期这种非 ISO 写法。
 */
export function assertWorkspaceTable(table) {
  for (const [id, value] of Object.entries(table)) {
    for (const field of ['createdAt', 'updatedAt']) {
      if (value[field] === undefined) continue
      if (typeof value[field] !== 'string' || !ISO_TIMESTAMP.test(value[field])) {
        throw new Error(`workspace ${id} 的 ${field} 必须是 ISO 字符串，实际是 ${JSON.stringify(value[field])}`)
      }
    }
    if (!Array.isArray(value.sessionIds) || value.sessionIds.some((item) => typeof item !== 'string')) {
      throw new Error(`workspace ${id} 的 sessionIds 必须是字符串数组`)
    }
  }
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (invokedDirectly) {
  main().catch((error) => {
    console.error('失败：', error instanceof Error ? error.message : String(error))
    process.exit(1)
  })
}
