import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  chunkSections,
  findTopicConflicts,
  residentCandidates,
  scanSkills,
  selectSkills,
} from '../scripts/import-hermes.mjs'

test('sections split on § and keep their ## heading', () => {
  const text = '## 当前工作\n- 在六安博思当编程老师\n§\n## 待遇\n- 底薪 2500'
  const sections = chunkSections(text)
  assert.equal(sections.length, 2)
  assert.equal(sections[0].heading, '当前工作')
  assert.equal(sections[1].heading, '待遇')
})

test('resident candidates drop over-long lines and process records', () => {
  const sections = chunkSections(
    ['## 规则', '- 报数字必须先说来源', `- ${'长'.repeat(130)}`, '- 插件现为 0.60.0', '- 删除前先备份到 trash'].join('\n'),
  )
  const picked = residentCandidates(sections).map((item) => item.content)
  assert.deepEqual(picked, ['报数字必须先说来源', '删除前先备份到 trash'], '超长与版本号这类过程记录都不该进常驻')
})

test('nested skills are found, and dirty directories are ignored', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-hermes-skills-'))
  try {
    await mkdir(path.join(root, 'work', 'coding-teacher'), { recursive: true })
    await writeFile(
      path.join(root, 'work', 'coding-teacher', 'SKILL.md'),
      '---\nname: coding-teacher\ndescription: 备课与课堂\n---\n正文',
      'utf8',
    )
    await mkdir(path.join(root, '.git'), { recursive: true })
    await writeFile(path.join(root, '.git', 'SKILL.md'), '---\nname: nope\ndescription: 假\n---\n', 'utf8')
    const found = scanSkills(root)
    assert.deepEqual(found.map((item) => item.name), ['coding-teacher'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('skills without a description, or clashing with platform names, are skipped', () => {
  const { keep, skipped } = selectSkills([
    { dir: '/a', name: 'good', description: '有描述' },
    { dir: '/b', name: 'bare', description: '' },
    { dir: '/c', name: 'frontend-design', description: '撞平台名' },
  ])
  assert.deepEqual(keep.map((item) => item.name), ['good'])
  assert.deepEqual(skipped.map((item) => item.name), ['bare', 'frontend-design'])
  assert.match(skipped[0].reason, /description/)
  assert.match(skipped[1].reason, /平台/)
})

test('overlapping existing topics are reported, never deleted', () => {
  const sections = chunkSections('## 博思待遇\n- 底薪 2500＋绩效 500＋全勤 200，课时费 6 元/小时/孩子')
  const existing = [
    { slug: '旧待遇', summary: '博思待遇', body: '底薪 2500＋绩效 500＋全勤 200，课时费 6 元/小时/孩子' },
    { slug: '别的', summary: '艺术类考试政策', body: '安徽省艺术类考试政策说明' },
  ]
  const conflicts = findTopicConflicts(sections, existing)
  assert.equal(conflicts.length, 1)
  assert.equal(conflicts[0].slug, '旧待遇')
})
