import { readFileSync } from 'node:fs'

const lines = readFileSync('C:/A/work/优质项目/dsh-persona-kit/lib/client/panel.js', 'utf8').split('\n')

/** 粗略括号平衡：跳过引号里的内容，够定位问题就停。 */
function balance(from, to) {
  let depth = 0
  let report = []
  for (let i = from; i <= to; i += 1) {
    const line = lines[i - 1] ?? ''
    let quote = ''
    for (let c = 0; c < line.length; c += 1) {
      const ch = line[c]
      if (quote) {
        if (ch === '\\') c += 1
        else if (ch === quote) quote = ''
        continue
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        quote = ch
        continue
      }
      if (ch === '(' || ch === '[' || ch === '{') depth += 1
      else if (ch === ')' || ch === ']' || ch === '}') {
        depth -= 1
        if (depth < 0) {
          report.push(`line ${i}: depth went negative`)
          return report
        }
      }
    }
    report.push(`${i}\t${depth}\t${line.trim().slice(0, 60)}`)
  }
  return report
}

const start = Number(process.argv[2])
const end = Number(process.argv[3])
const report = balance(start, end)
// 只打印最后 25 行，看深度怎么掉到 0 以下或没归零
for (const row of report.slice(-25)) console.log(row)
const last = report[report.length - 1]
console.log('最终深度:', last ? last.split('\t')[1] : '?')
