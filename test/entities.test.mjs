import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  buildEntityIndex,
  matchEntities,
  readEntities,
  relatedPointers,
  resetEntityCache,
} from '../lib/entities.js'
import { writeEntries } from '../lib/store.js'
import { writeTopic } from '../lib/topics.js'

/**
 * 实体索引是"通用关系"原语：插件只认注册表里的名字，不认识"家长/学员"。
 * 这三条测试锁住：注册表容错、别名匹配、1 跳扩展（不注入正文、不越界）。
 */
async function withPersona(fn) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-entities-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  resetEntityCache()
  await mkdir(path.join(home, 'personas', '甲', 'memory'), { recursive: true })
  await mkdir(path.join(home, 'personas', '甲', 'topics'), { recursive: true })
  try {
    await fn(home)
  } finally {
    resetEntityCache()
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

const registry = (list) => JSON.stringify({ version: 1, entities: list })

test('the registry is sanitised: short names dropped, aliases deduped', async () => {
  await withPersona(async (home) => {
    await writeFile(
      path.join(home, 'personas', '甲', 'memory', 'entities.json'),
      registry([
        { name: '家长-李妈妈', aliases: ['李妈妈', '李妈妈', '李姐'] },
        { name: '甲' },
        { name: '' },
      ]),
      'utf8',
    )
    const { entities, present } = readEntities('甲')
    assert.equal(present, true)
    assert.equal(entities.length, 1, '单字名与空名都不收')
    assert.deepEqual(entities[0].aliases, ['李妈妈', '李姐'])
  })
})

test('a broken registry degrades to "no entities" instead of breaking recall', async () => {
  await withPersona(async (home) => {
    await writeFile(path.join(home, 'personas', '甲', 'memory', 'entities.json'), '{ not json', 'utf8')
    const result = readEntities('甲')
    assert.deepEqual(result.entities, [])
  })
})

test('matching works through aliases, and the index links entries and topics', async () => {
  await withPersona(async (home) => {
    await writeFile(
      path.join(home, 'personas', '甲', 'memory', 'entities.json'),
      registry([{ name: '家长-李妈妈', aliases: ['李妈妈'], kind: 'person' }, { name: '学员-小明', kind: 'person' }]),
      'utf8',
    )
    await writeEntries('甲', 'memory', ['李妈妈的孩子是小明，在鲸鱼编程周六班。', '教室在三楼，投影仪要提前开。'])
    await writeTopic('甲', {
      slug: '班级-鲸鱼编程周六',
      summary: '鲸鱼编程周六班：8 个孩子',
      keywords: '鲸鱼编程',
      content: '学员-小明在这个班；家长-李妈妈负责接送。',
    })

    const { entities } = readEntities('甲')
    assert.deepEqual(
      matchEntities('今天李妈妈问我小明的作业', entities).map((item) => item.name).sort(),
      ['学员-小明', '家长-李妈妈'],
    )

    const index = buildEntityIndex('甲')
    assert.ok(index.byEntity.get('家长-李妈妈')?.length >= 2, '条目与主题都要连上')

    const pointers = relatedPointers('甲', { query: '李妈妈的孩子是谁', hitSlugs: [], limit: 3 })
    assert.ok(pointers.length >= 1)
    assert.ok(pointers.every((item) => item.text.length <= 60), '只给指针，不搬正文')
  })
})

test('expansion stays at one hop and skips topics that were already shown', async () => {
  await withPersona(async (home) => {
    await writeFile(
      path.join(home, 'personas', '甲', 'memory', 'entities.json'),
      registry([{ name: '项目-甲', aliases: ['甲项目'] }]),
      'utf8',
    )
    await writeTopic('甲', { slug: '项目-甲-概览', summary: '甲项目概览', keywords: '甲项目', content: '项目-甲的入口在这里。' })
    await writeEntries('甲', 'memory', ['项目-甲 的发布窗口是周四。'])

    const pointers = relatedPointers('甲', { query: '项目-甲的发布窗口', hitSlugs: ['项目-甲-概览'], limit: 3 })
    assert.equal(pointers.some((item) => item.kind === 'topic' && item.ref === '项目-甲-概览'), false, '已展示的主题不再重复')
    assert.ok(pointers.length >= 1, '应当能扩到那条条目')
  })
})

test('no registry means no behaviour change', async () => {
  await withPersona(async () => {
    assert.deepEqual(relatedPointers('甲', { query: '随便问点什么', hitSlugs: [] }), [])
  })
})
