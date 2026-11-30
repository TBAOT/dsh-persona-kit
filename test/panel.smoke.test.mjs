import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * Render smoke test for the client panel.
 *
 * The panel is plain `h()` calls, so it can be rendered with a stubbed React and no
 * DOM. This exists because a moved `const` (used by the tab row but declared lower in
 * the component) shipped a **blank panel**: `node --check` passed, tests passed, and
 * the first person to refresh saw nothing. Rendering once turns that class of mistake
 * into a failing test.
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

/** 第一次 import 时把 factory 抓住；之后每个用例都用它创建一份新的模块实例。 */
let capturedFactory = null

function loadPanel() {
  const require = (name) => {
    if (name === 'react') return stubReact()
    throw new Error(`unexpected require: ${name}`)
  }
  if (capturedFactory) return Promise.resolve(capturedFactory(require))
  globalThis.window = {
    __ModuleLoader__: {
      load(module) {
        capturedFactory = module.factory
      },
    },
  }
  return import('../lib/client/panel.js').then(() => (capturedFactory ? capturedFactory(require) : null))
}

function render(seed) {
  return loadPanel().then((plugin) => {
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
    assert.ok(main, '主面板必须注册到 main slot')
    const tree = main.component({ __seed: seed })
    return { tree, flat: JSON.stringify(tree), main }
  })
}

const persona = { id: '甲', name: '甲', workspaces: [], limits: { user: 800, memory: 900 } }
const residentText = '第一条事实\n§\n第二条事实'
const residentDraft = {
  text: residentText,
  loaded: residentText,
  usage: { used: 20, limit: 900, percent: 2 },
  file: 'C:/x/memory.md',
  details: [
    { text: '第一条事实', origin: { kind: 'review', cwd: 'C:\\work\\proj' }, lastTouchedAt: '2026-11-20T00:00:00Z' },
    { text: '第二条事实', origin: null, lastTouchedAt: '2026-01-01T00:00:00Z' },
  ],
}

test('the panel renders once without throwing', async () => {
  const { tree, main } = await render({})
  assert.ok(tree, '渲染结果不能为空')

  Object.defineProperty(globalThis, 'navigator', { value: { language: 'en-US' }, configurable: true })
  try {
    assert.ok(main.component({ __seed: {} }), '英文渲染结果不能为空')
  } finally {
    delete globalThis.navigator
  }
})

test('the memory page renders facts with their provenance', async () => {
  const { flat } = await render({
    state: { personas: [persona] },
    selected: '甲',
    tab: 'memory',
    user: residentDraft,
    notes: residentDraft,
  })

  assert.match(flat, /"className":"dp-facts"/, '默认就是逐条看，列表必须出现')
  assert.match(flat, /第一条事实/)
  assert.match(flat, /第二条事实/)
  assert.match(flat, /review|复盘/, '每条下面要带来源')
  assert.match(flat, /"className":"dp-caps"/, '容量细线在底部')
  assert.match(flat, /"data-stale":"1"/, '超过 90 天没动的条目要标 stale')
  assert.match(flat, /"className":"dp-views"/, '四个集合收成一条二级视图切换器')
})

test('the whole-text editor is one click away, and remembered', async () => {
  // localStorage 里记着上次选了"整份文本"
  globalThis.window = { __ModuleLoader__: { load() {} }, localStorage: { getItem: () => 'text' } }
  const { flat } = await render({
    state: { personas: [persona] },
    selected: '甲',
    tab: 'memory',
    user: residentDraft,
    notes: residentDraft,
  })
  delete globalThis.window.localStorage

  assert.match(flat, /"className":"dp-manuscript"/, '整份文本模式要渲染 textarea')
  assert.equal(flat.includes('"className":"dp-facts"'), false, '此时不渲染逐条列表')
})

test('the topics view lists topics instead of resident facts', async () => {
  const { flat } = await render({
    state: { personas: [persona] },
    selected: '甲',
    tab: 'memory',
    user: residentDraft,
    notes: residentDraft,
    view: 'topics',
  })

  assert.match(flat, /"className":"dp-views"/, '视图切换器要在')
  assert.match(flat, /"aria-selected":"true"/, '当前视图要标出来')
  assert.equal(flat.includes('第一条事实'), false, '主题视图不渲染常驻条目')
})

test('the workspaces tab renders pool entries as text, not objects', async () => {
  // 回归：池子接口改成 {text, hash, origin} 之后，原来的预览仍把整个对象当 React 子节点渲染，
  // 于是点「工作区」直接白屏（Objects are not valid as a React child）。
  const pool = {
    id: 'default',
    empty: false,
    user: {
      entries: [
        {
          text: '未认领池里的一条记忆',
          hash: 'abcdef123456',
          origin: { kind: 'review', sessionId: 'session-1', cwd: 'C:\\work\\proj', at: '2026-11-20T00:00:00Z' },
        },
      ],
      usage: { used: 12, limit: 800, percent: 2 },
    },
    memory: { entries: [], usage: { used: 0, limit: 900, percent: 0 } },
    workspaces: [],
  }
  const { tree, flat } = await render({
    state: { personas: [persona] },
    selected: '甲',
    tab: 'projects',
    pool,
  })

  assert.match(flat, /未认领池里的一条记忆/, '池子条目要按文本渲染')
  assert.match(flat, /复盘/, '条目下面要显示来源')

  // 结构断言：dp-pool-text 的子节点必须是字符串。旧代码把整个条目对象塞进 React 子节点，
  // stub 不会报错（真实 React 会白屏），所以这里检查形状而不是渲染结果。
  const textNodes = []
  const walk = (node) => {
    if (Array.isArray(node)) {
      for (const child of node) walk(child)
      return
    }
    if (!node || typeof node !== 'object') return
    if (node.props?.className === 'dp-pool-text') textNodes.push(node)
    for (const child of node.children ?? []) walk(child)
  }
  walk(tree)
  assert.ok(textNodes.length >= 1, '应当渲染出 dp-pool-text')
  for (const node of textNodes) {
    assert.equal(typeof node.children[0], 'string', '条目文本必须是字符串，不能是对象')
  }
})

test('hideSpine drops the persona list, and the panel keeps it by default', async () => {
  // 会话「角色」视图里角色已由会话决定，右侧再给一份切换器是多余的第二选择器。
  const { main } = await render({ state: { personas: [persona] }, selected: '甲' })

  const withSpine = JSON.stringify(main.component({ __seed: { state: { personas: [persona] }, selected: '甲' } }))
  assert.match(withSpine, /"className":"dp-spine"/, '默认（侧边栏入口）要有角色列表')

  const withoutSpine = JSON.stringify(
    main.component({ __seed: { state: { personas: [persona] }, selected: '甲' }, hideSpine: true }),
  )
  // 注意：样式表里也有 .dp-spine 文本，所以只认元素属性，不认 CSS。
  assert.equal(withoutSpine.includes('"className":"dp-spine"'), false, '会话视图里不该再渲染角色列表')
  assert.match(withoutSpine, /"className":"dp-doc"/, '主体内容还在')
})
