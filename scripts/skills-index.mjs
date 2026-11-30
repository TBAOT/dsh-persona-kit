/**
 * `pnpm skills` — 打印"角色私有技能"索引块，就是插件会注入提示词的那一段。
 *
 * 用来回答"我装了技能，为什么提示词里没有/没有描述"：
 * 这份输出和提示词里的一模一样，对不上就说明问题在缓存或前端解析，不在这里。
 *
 *   pnpm skills
 *   pnpm skills --persona=论文
 */
import { readPersonaSkillsSync, renderSkillIndex } from '../lib/skills.js'
import { personaDir } from '../lib/store.js'

const arg = (name) => process.argv.find((item) => item.startsWith(`--${name}=`))?.split('=')[1]
const persona = arg('persona') ?? '验证角色'

const skills = readPersonaSkillsSync(persona)
const block = renderSkillIndex(skills)

console.log(`角色「${persona}」私有技能 ${skills.length} 个｜目录 ${personaDir(persona)}\\skills`)
console.log('')
for (const skill of skills) {
  const flags = []
  if (!skill.description) flags.push('没有 description')
  if (!skill.whenToUse) flags.push('没有 whenToUse')
  console.log(`- ${skill.name}${flags.length ? `（${flags.join('、')}）` : ''}`)
  if (skill.description) console.log(`  描述：${skill.description.slice(0, 90)}`)
  console.log(`  路径：${skill.path}`)
}

console.log('')
if (!block) {
  console.log('索引块为空：这个角色没有任何私有技能（或目录不存在）。')
} else {
  console.log('---- 下面是注入提示词的原文（逐字）----')
  console.log(block)
}
