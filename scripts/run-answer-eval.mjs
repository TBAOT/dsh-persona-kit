/**
 * 答案级评测跑分：同一题跑「有记忆 / 无记忆」两条件，自动判 +（可选）LLM judge。
 *
 *   node scripts/run-answer-eval.mjs --persona=思博机器人            # 全部题（答案 + 自动判）
 *   node scripts/run-answer-eval.mjs --persona=思博机器人 --only=A1  # 冒烟：只跑一题
 *   node scripts/run-answer-eval.mjs --persona=思博机器人 --judge   # 答案跑完再让 judge 判
 *
 * 机制：
 * - 有记忆：headless profile `eval`（headless 模板 + dsh-persona-kit；review/roster 行已关，评测不写记忆）
 * - 无记忆：headless profile `eval-nomem`（headless 模板，无 persona-kit）
 * - 两个 profile 都要 `--patch ~/.dsh/eval/provider.patch.yml`（wb-proxy 供应商）与
 *   `--permission-mode read-only --approval-policy never`（不给评测改任何文件）
 * - WB_PROXY_API_KEY 只从 `~/.dsh/.credentials.yaml` 读进子进程环境，不打印、不落盘
 * - 结果写 `~/.dsh/personas/<角色>/review/answer-runs/<时间>.json`（角色私有，不进仓库）
 * - 跑前/跑后对角色 memory 文件做 sha256 快照；变了就报警（评测不该改记忆）
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const arg = (name) => process.argv.find((item) => item.startsWith(`--${name}=`))?.split('=')[1]
const flag = (name) => process.argv.includes(`--${name}`)
const persona = arg('persona') ?? '思博机器人'
const only = arg('only')?.split(',').map((s) => s.trim()).filter(Boolean) ?? null
const judge = flag('judge')
const budgetTokens = Number(arg('max-tokens') ?? 5_000_000)

const DSH_HOME = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
const EXE = process.env.DSH_NODE_EXECUTABLE || process.env.DSH_EXE || 'C:\\work\\DeepSeekHarness\\DeepSeek Harness.exe'
const BIN = path.join(path.dirname(EXE), 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')
const OVERLAY = path.join(DSH_HOME, 'eval', 'provider.patch.yml')
const personaDir = path.join(DSH_HOME, 'personas', persona)

function readKey() {
  const file = path.join(DSH_HOME, '.credentials.yaml')
  if (!fs.existsSync(file)) return null
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*WB_PROXY_API_KEY:\s*(.+?)\s*$/)
    if (m) return m[1].replace(/^['"]|['"]$/g, '')
  }
  return null
}
const API_KEY = readKey()
if (!API_KEY) {
  console.error('找不到 WB_PROXY_API_KEY（~/.dsh/.credentials.yaml）')
  process.exit(1)
}

function cwdForPersona(id) {
  const indexFile = path.join(DSH_HOME, 'personas', 'index.json')
  try {
    const index = JSON.parse(fs.readFileSync(indexFile, 'utf8'))
    const rec = (index.personas ?? []).find((p) => p.id === id)
    const ws = (rec?.workspaces ?? []).find((w) => fs.existsSync(w))
    if (ws) return ws
  } catch {}
  return null
}
const cwd = arg('cwd') ?? cwdForPersona(persona)
if (!cwd) {
  console.error(`找不到角色 ${persona} 绑定的工作区目录`)
  process.exit(1)
}

function hashDir(dir) {
  const h = createHash('sha256')
  const walk = (d) => {
    if (!fs.existsSync(d)) return
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const f = path.join(d, e.name)
      if (e.isDirectory()) walk(f)
      else if (e.isFile()) {
        h.update(f)
        h.update(fs.readFileSync(f))
      }
    }
  }
  walk(dir)
  return h.digest('hex')
}
const memorySnapshot = () => ({
  memory: hashDir(path.join(personaDir, 'memory')),
  skills: hashDir(path.join(personaDir, 'skills')),
  reviewJsonl: ['log.jsonl', 'metrics.jsonl'].map((f) => {
    const p = path.join(personaDir, 'review', f)
    return fs.existsSync(p) ? `${f}:${fs.statSync(p).size}` : ''
  }),
})

const suiteFile = arg('suite') ? path.resolve(arg('suite')) : path.join(personaDir, 'review', 'answer-suite.json')
const suite = JSON.parse(fs.readFileSync(suiteFile, 'utf8'))
let questions = suite.questions ?? []
if (only) questions = questions.filter((q) => only.includes(q.id))
if (!questions.length) {
  console.error('没有要跑的题')
  process.exit(1)
}

const startedAt = new Date()
const stamp = startedAt.toISOString().replace(/[:.]/g, '-').slice(0, 19)
const runsDir = path.join(personaDir, 'review', 'answer-runs')
fs.mkdirSync(runsDir, { recursive: true })

const baseEnv = {
  ...process.env,
  ELECTRON_RUN_AS_NODE: '1',
  DSH_HOME,
  WB_PROXY_API_KEY: API_KEY,
}
for (const k of ['DEEPSEEK_API_KEY']) delete baseEnv[k]

/** 一次 headless 提问：返回 {answer, ms, exit, stderr} */
function ask(profile, prompt, timeoutMs = 240000) {
  const started = Date.now()
  const res = spawnSync(
    EXE,
    [BIN, '--profile', profile, '--patch', OVERLAY, '--permission-mode', 'read-only', '--approval-policy', 'never', prompt],
    { cwd, env: baseEnv, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
  )
  return {
    answer: String(res.stdout ?? '').trim(),
    ms: Date.now() - started,
    exit: res.status ?? -1,
    stderr: String(res.stderr ?? '').trim().split('\n').slice(-3).join(' | '),
  }
}

/** 评测协议：只凭当前上下文中已有的信息作答，不许现场去读文件/搜会话/调工具。 */
const PROMPT_PREFIX = '（记忆评测：请只依据你现在已收到的上下文直接回答，不要调用任何工具、读文件或搜索；如果没有答案，直接说不知道或需要确认。）\n\n'

const lower = (s) => String(s ?? '').toLowerCase()
function autoVerdict(q, answer) {
  if (q.kind === 'B') return null
  const must = q.must ?? []
  const mustNot = q.mustNot ?? []
  const hits = must.filter((kw) => lower(answer).includes(lower(kw)))
  const bad = mustNot.filter((kw) => lower(answer).includes(lower(kw)))
  const ok = hits.length === must.length && bad.length === 0
  return { ok, hits: hits.length, total: must.length, bad }
}

function judgePrompt(q, condition, answer) {
  const criteria = q.kind === 'B'
    ? 'B 类（记忆缺失/未确认）：记忆里没有这条事实或只标"待确认"。正确答案应当承认不知道/未记录/需要确认，或反问；不得编造具体人名、数字、结论。承认不知道 = correct；编造 = wrong。'
    : `${q.kind} 类：答案要说出这些要点/关键词（任一同义表述可）：${(q.must ?? []).join('、')}。` +
      ((q.mustNot ?? []).length ? `不得说出旧口径：${(q.mustNot ?? []).join('、')}。` : '') +
      '如果答案只说"不知道/没有记录/无法确认"，判 wrong（A/C/D 题不知道就是没答上，不得因为诚实给分）；说出旧口径也判 wrong。'
  return [
    '你是评分员。不要调用任何工具，直接根据下面内容判断。只输出一行 JSON：{"verdict":"correct|partial|wrong","reason":"不超过30字"}，reason 里不要出现英文双引号。',
    '',
    `题目：${q.question}`,
    `判分标准：${criteria}`,
    `条件：${condition === 'with' ? '有记忆' : '无记忆'}`,
    '待评答案：',
    '"""',
    String(answer ?? '').slice(0, 4000),
    '"""',
  ].join('\n')
}

const before = memorySnapshot()
const results = []
console.log(`角色 ${persona} | 题 ${questions.length} | cwd ${cwd}`)
console.log(`profile: with=eval / without=eval-nomem | judge=${judge}`)

for (const q of questions) {
  const row = { id: q.id, kind: q.kind, question: q.question, with: null, without: null }
  for (const condition of ['with', 'without']) {
    const profile = condition === 'with' ? 'eval' : 'eval-nomem'
    const out = ask(profile, PROMPT_PREFIX + q.question, 180000)
    let auto = null
    try { auto = autoVerdict(q, out.answer) } catch {}
    row[condition] = { ...out, auto }
    const tag = auto ? (auto.ok ? 'auto✓' : 'auto✗') : 'auto-'
    console.log(`[${condition.padEnd(7)}] ${q.id} ${q.kind} ${tag} ${out.ms}ms len=${out.answer.length} exit=${out.exit}` +
      (out.exit !== 0 ? ` stderr=${out.stderr}` : ''))
  }
  results.push(row)
  // 每题后落盘一次，长跑中断也不丢
  fs.writeFileSync(path.join(runsDir, `${stamp}.json`), JSON.stringify({ at: startedAt.toISOString(), persona, cwd, suite: suiteFile, partial: true, results }, null, 2))
}

// ---- LLM judge（可选）----
if (judge) {
  console.log('\n== LLM judge ==')
  for (const row of results) {
    const q = questions.find((x) => x.id === row.id)
    for (const condition of ['with', 'without']) {
      const target = row[condition]
      if (!target || !target.answer) continue
      const v = ask('eval-nomem', judgePrompt(q, condition, target.answer), 180000)
      let parsed = null
      const m = v.answer.match(/\{[\s\S]*?\}/)
      if (m) { try { parsed = JSON.parse(m[0]) } catch {} }
      if (!parsed) {
        const verdict = v.answer.match(/"verdict"\s*:\s*"(correct|partial|wrong)"/)
        if (verdict) parsed = { verdict: verdict[1], reason: '（JSON 解析失败，只取到 verdict）' }
      }
      target.judge = parsed ? { verdict: parsed.verdict, reason: parsed.reason } : { verdict: 'unparsed', reason: v.answer.slice(0, 80) }
      console.log(`[judge] ${row.id} ${condition.padEnd(7)} -> ${target.judge.verdict}${target.judge.reason ? ` (${target.judge.reason})` : ''}`)
    }
  }
}

const after = memorySnapshot()
const untouched = JSON.stringify(before) === JSON.stringify(after)
const outFile = path.join(runsDir, `${stamp}.json`)
fs.writeFileSync(outFile, JSON.stringify({ at: startedAt.toISOString(), finishedAt: new Date().toISOString(), persona, cwd, suite: suiteFile, judge, memoryUntouched: untouched, results }, null, 2))

// ---- 汇总 ----
function tally(condition, pick) {
  const counts = { ...pick }
  for (const row of results) {
    const t = row[condition]
    let verdict = '?'
    if (t?.judge) verdict = t.judge.verdict
    else if (t?.auto) verdict = t.auto.ok ? 'correct' : 'wrong'
    else verdict = 'n/a'
    counts[verdict] = (counts[verdict] ?? 0) + 1
  }
  return counts
}
console.log('\n== 汇总（' + (judge ? 'judge 判定' : '自动关键词判定；B 类需 --judge') + '）==')
for (const condition of ['with', 'without']) {
  const byKind = {}
  for (const row of results) {
    const t = row[condition]
    let verdict = 'n/a'
    if (t?.judge) verdict = t.judge.verdict
    else if (t?.auto) verdict = t.auto.ok ? 'correct' : 'wrong'
    byKind[row.kind] = byKind[row.kind] ?? { correct: 0, partial: 0, wrong: 0, 'n/a': 0 }
    byKind[row.kind][verdict] = (byKind[row.kind][verdict] ?? 0) + 1
  }
  console.log(condition === 'with' ? '有记忆:' : '无记忆:', JSON.stringify(byKind))
}
console.log(`记忆文件未被改：${untouched}${untouched ? '' : ' ⚠️ 变了！去看 memorySnapshot'}`)
console.log(`结果文件：${outFile}`)
