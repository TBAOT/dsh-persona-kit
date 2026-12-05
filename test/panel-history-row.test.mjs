import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * 失效记录那一行的三件多余东西。
 *
 * 真实现场（2026-12-05，用户截图报）：每行左边一个被挤成「已…」的小胶囊、
 * 右边一个「查看」，而中间的正文根本点不动——一件"看这条原文"的事摆了三个目标，
 * 其中一个还因为 flex 收缩连字都显示不全。
 *
 * 现在锁住三条：正文本身是入口；状态是不可点的整词；「查看」按钮已删。
 */
function stubReact() {
  const createElement = (type, props, ...children) => ({ type, props: props ?? {}, children })
  return {
    Fragment: 'Fragment',
    createElement,
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {},
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
    useRef: (init) => ({ current: init }),
  }
}

let factory = null

function loadPanel() {
  const require = (name) => {
    if (name === 'react') return stubReact()
    throw new Error(`unexpected require: ${name}`)
  }
  if (factory) return Promise.resolve(factory(require))
  globalThis.window = { __ModuleLoader__: { load: (module) => (factory = module.factory) } }
  return import('../lib/client/panel.js').then(() => factory(require))
}

function walk(node, visit) {
  if (!node || typeof node !== 'object') return
  // 数组本身不是元素：`records.map(...)` 回来的是数组，必须摊开往里走，否则一行都搜不到。
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit)
    return
  }
  visit(node)
  for (const child of node.children ?? []) walk(child, visit)
}

const text = (node) => (node?.children ?? []).filter((child) => typeof child === 'string').join('')

async function renderHistory(seed) {
  const plugin = await loadPanel()
  const registered = []
  plugin.apply({
    slots: {
      inject: (name, inject) => inject(),
      register: (slot, component) => {
        registered.push({ slot, component })
        return () => {}
      },
    },
  })
  const main = registered.find((entry) => entry.slot?.name === 'main')
  const draft = { text: '一条事实', loaded: '一条事实', usage: { used: 5, limit: 900, percent: 1 }, details: [] }
  const tree = main.component({
    __seed: {
      state: { personas: [{ id: '甲', name: '甲', workspaces: [], limits: { user: 800, memory: 900 } }] },
      selected: '甲',
      tab: 'memory',
      view: 'history',
      user: draft,
      notes: draft,
      policy: { policy: {} },
      ...seed,
    },
  })
  const nodes = []
  walk(tree, (node) => nodes.push(node))
  return nodes
}

const records = [
  { hash: 'aaaa1111', status: 'removed', preview: '要的是「无用内容彻底抛弃」：仅归档不算终点', invalidAt: '2026-12-05T09:00:00Z' },
  { hash: 'bbbb2222', status: 'superseded', preview: '被顶替的旧口径', invalidAt: '2026-12-04T09:00:00Z', supersededBy: 'cccc3333' },
  { hash: 'cccc3333', status: 'active', preview: '到了有效期的一条', expiresAt: '2026-11-01' },
]

test('失效记录的正文本身就是入口，不再另设「查看」按钮', async () => {
  const nodes = await renderHistory({ history: records })
  const viewButtons = nodes.filter((node) => node.type === 'button' && text(node) === '查看')
  assert.equal(viewButtons.length, 0, '「查看」按钮要删掉：正文点了就能看')

  const openers = nodes.filter((node) => node.type === 'button' && String(node.props.className ?? '').includes('dp-history-open'))
  assert.equal(openers.length, records.length, '每条记录都要有一个可点的正文')
  assert.ok(typeof openers[0].props.onClick === 'function', '正文必须带 onClick，否则用户点了没反应')
  assert.ok(text(openers[0]).startsWith('要的是'), '正文要显示记录原文，而不是 hash')
})

test('状态只在「被推翻/到期」时出现，删除不写（这屏全是它）', async () => {
  const nodes = await renderHistory({ history: records })
  const statuses = nodes.filter((node) => String(node.props.className ?? '') === 'dp-fact-status')
  assert.deepEqual(statuses.map(text), ['已被推翻', '已到期'], '只标例外：被推翻、到期；删除是常态不写')
  for (const status of statuses) {
    assert.equal(status.type, 'span', '状态不该是按钮：它只说明这是什么记录')
    assert.equal(status.props.onClick, undefined, '状态不该可点')
  }
  const all = nodes.filter((node) => node.type === 'span' || node.type === 'button').map(text).join('')
  assert.ok(!all.includes('已删除'), '整屏都是删除，写着等于没说')
})

test('记录详情里的时间给人看，删掉的条目不再提「有效期至」', async () => {
  const removed = await renderHistory({
    view: 'history',
    historyView: records[0],
  })
  const meta = removed.filter((node) => String(node.props.className ?? '') === 'dp-topic-meta').map(text).join(' ')
  assert.ok(meta.includes('失效于 2026-12-05 09:00'), `时间要截到分钟，实际：${meta}`)
  assert.ok(!meta.includes('T09:00'), '不要再把人读不了的 ISO 直接放上去')
  assert.ok(!meta.includes('有效期至'), '已经删掉的条目提"有效期至 2027"会让人以为它还有效')

  const expired = await renderHistory({ view: 'history', historyView: records[2] })
  const meta2 = expired.filter((node) => String(node.props.className ?? '') === 'dp-topic-meta').map(text).join(' ')
  assert.ok(meta2.includes('有效期至 2026-11-01'), `还在用的过期条目要说清哪天起不再注入，实际：${meta2}`)
  assert.ok(!meta2.includes('失效于'), '它还活着，只是到期了')
})

test('主题库的 slug 已经能点开，不再另设「打开」按钮', async () => {
  const nodes = await renderHistory({
    view: 'topics',
    history: [],
    topics: [{ slug: '会话成本实测', summary: '单步 652K→25.9K', chars: 1539 }],
  })
  const openButtons = nodes.filter((node) => node.type === 'button' && text(node) === '打开')
  assert.equal(openButtons.length, 0, '「打开」和点 slug 是一件事，只留一个')
  const slugButtons = nodes.filter((node) => node.type === 'button' && text(node) === '会话成本实测')
  assert.equal(slugButtons.length, 1, 'slug 本身仍是入口')
  assert.ok(typeof slugButtons[0].props.onClick === 'function', '点 slug 要能打开主题')
})
