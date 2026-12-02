import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * 「只读」那三个按钮曾经点了没有任何反应。
 *
 * 根因：`'data-sealed': ...` 被上面一行的行尾注释吞掉了——属性根本没渲染出来，
 * CSS 的 `.dp-seal-item[data-sealed="1"]` 永远不匹配，两态长得一模一样。
 * 这条测试锁住"属性必须真的出现在 DOM 树里"，并且已只读的那一项取值要是 '1'。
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
  visit(node)
  for (const child of node.children ?? []) walk(child, visit)
}

async function renderSeal(policy) {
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
      user: draft,
      notes: draft,
      policy,
    },
  })
  const seats = []
  walk(tree, (node) => {
    if (node.props?.className === 'dp-seal-item') seats.push(node)
  })
  return seats
}

test('the read-only buttons carry data-sealed so the state is visible', async () => {
  const seats = await renderSeal({ policy: { readOnly: ['memory'] } })
  assert.equal(seats.length, 3, '用户画像/角色笔记/主题库 三个按钮都要渲染')
  const memory = seats.find((node) => node.children.includes('角色笔记'))
  const user = seats.find((node) => node.children.includes('用户画像'))
  assert.ok(memory, '找不到「角色笔记」按钮')
  assert.equal(memory.props['data-sealed'], '1', '已只读的那一档必须带 data-sealed="1"，否则点了看不出变化')
  assert.equal(memory.props['aria-pressed'], 'true')
  assert.equal(user.props['data-sealed'], '0', '未只读的那档是 0')
})
