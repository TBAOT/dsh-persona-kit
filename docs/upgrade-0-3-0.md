# DSH 0.3.0 升级核对（2026-12-14）

本机在跑 **0.2.2-rc.5**；GitHub 上最新是 **dsh-v0.3.0-rc.2**（2026-12-14T08:36Z 发布）。
中间跨 7 个版本：`0.2.3-alpha.1–4`、`0.3.0-alpha.1`、`0.3.0-rc.1`、`0.3.0-rc.2`，
官方升级指南共 **83 篇**（`docs/upgrade-guide/v<版本>/<条目>/guide.zh.md`）。

核对方式：把这 83 篇中文指南全量抓到本地，按本插件真正用到的接缝逐条搜索命中，
再对命中项读原文判断影响。**结论：没有必须改的破坏性变更。**

## 一、我们碰的接缝 × 命中情况

| 接缝（本插件用到的） | 相关指南 | 影响 |
|---|---|---|
| `ctx.tools.register()`（工具 `memory` / `memory_lookup`） | `tool-registry-roots` | 无。我们的工具已按新契约声明 `output: { schema, render }` + `execute()` 返回 JSON 值（0.2.2-rc.5 起就要求） |
| `ctx.systemPrompt.section()` | — | 无。0.3.0 文档仍为 `section(section): () => void` |
| `ctx.systemPrompt.context()`（`persona:recall` / `persona:due`） | `working-directory-context-plugin` | 无。该指南只把「当前工作目录」那一行换到新插件，运行时上下文 API 本身没动 |
| 客户端 React 组件（面板） | `react-19-client-runtime` | 无。我们不打包 React 副本；`useRef(null)` 已符合 React 19（必须传参）；无 `ReactDOM.render` / `findDOMNode` / 字符串 ref / `defaultProps` |
| 客户端包导入 | `client-packages-dynamic-plugins` | 无。我们不 import `ui-slots` / `ui-primitives` / `ui-dockkit`，只经 `ctx.slots` 注册；`dsh.client.inject` 里那个 `ui-layout` 不在被改的三个包里 |
| Slot 注册（`sidebar.panellist` / `main` / `conversation.view` / `conversation.chat.turnTail`） | `slot-class-name-props`、`hoc-slot-children-outlet`、`theme-standard-prop`、`responsive-standard-props` | 无。被改的是 `contextMenu.button`、`conversation.hero.brand.mark` 两个槽与手工构造 props 的写法；我们的样式都在自己类名前缀内，不跨 hoc 层写选择器 |
| bundle 行加载哪份包 | `bundle-row-package-selection` | 无。本插件不声明任何 `@deepseek-ai/*` 依赖，加载源不受该规则影响 |
| 事件 `agent/pre-step`、`agent/turn-stopping`、`session/event`、`agent/disposed` | — | 83 篇里没有一条提到它们 |
| `ctx.get('agentDefaultModel')`、`ctx.get('skills')` | — | 无相关条目 |
| 错误码分类 | `invalid-tool-arguments-code` | 无。我们原样保存 `finishReason`，不按 `MALFORMED_RESPONSE` 分支 |
| 撤回 / rewind | `client-ui-rewind-removed` | 无。从未使用 |

## 二、两条「建议跟进」（不阻塞升级）

1. **客户端包写法**：DSH 推荐 `@deepseek-ai/dsh-client-ui-*/client` 子路径（包根在浏览器仍兼容）。
   我们现在只有 `dsh.client.inject: ["@deepseek-ai/dsh-client-ui-layout"]`，靠模块表按包名解析，
   升级后若控制台报解析失败，第一条排查就是改成 `/client` 写法。
2. **`testedAgainst`**：现在是 `0.2.2-rc.5`。真机验完再改成 `0.3.0-rc.2`，并把 `engines.dsh` 保持 `>=0.2.2-rc.1`（0.3.0 满足）。

## 三、升级后验收（四步，缺一步都不算过）

1. `node scripts/doctor.mjs` —— 版本行应显示 0.3.0-rc.2，接缝齐全、插件初始化不抛错；
2. `node --test` —— 全绿（当前 341 项）；
3. 真机一轮：发一条会触发记忆的话，确认注入块、复盘写入、`memory` 工具调用都还在（读 `review/metrics.jsonl` 最新一行）；
4. 面板 Ctrl+R：四个页签能开、逐条视图可编辑、失效记录行仍是「正文可点」。
   客户端调新宿主路由前先读 `/ping`，版本低就提示「关开插件」。

## 四、证据

- release 列表：`api.github.com/repos/deepseek-ai/deepseek-harness/releases`（默认分支 `master`）；
- 指南根目录：`docs/upgrade-guide/`，本次核对范围 `v0.2.3-alpha.1` … `v0.3.0-rc.2`；
- 本地抓取件：`%TEMP%\dsh-measure\guides\`（83 篇，含 `guide.zh.md`）。

## 五、升到 rc.2 之后的实测（2026-12-17）

- 本机已跑 **0.3.0-rc.2**（`app.asar` 里 `dsh/package.json` 的 `dsh-desktop-runtime` 版本）。
- `list_plugins`：`persona-memory / persona-review / persona-roster / persona-skills`、`workspace-roots`、`workbench` 全部 `fiberPhase: active`、`enabled: true`。
- 复盘照常跑：`review/log.jsonl` 最后两条 2026-12-16 19:00、19:21（`ok: true`，写入 user 1 条、memory 1 条）。
- 记忆照常注入：本轮开头那条注入块 2946 字符（session 事件 seq 28796）。
- `node --test`：341 项全绿。
- `dsh.testedAgainst` 由 `0.2.2-rc.5` 改为 `0.3.0-rc.2`。

### 两个遗留

1. `scripts/doctor.mjs` 的版本行现在会显示 0.2.2-rc.5 —— 它按 profile 依赖推断，而 profile 里仍钉着
   `@deepseek-ai/dsh-experimental-session-search@0.2.2-rc.5`（旧的 registry 副本，非本次升级产生）。
   该副本在 0.3.0 运行时里仍能加载（`optional-session-query-sqlite` 等行为 active），但属于"旧包跑在新宿主上"，
   升级到 0.3.0 同版本或改用内置行之前应先确认。
2. 下一次升级（0.3.0-rc.3，2026-12-16 发布）**没有 upgrade-guide 目录**（404），发布说明只有 CUA 默认启用与四条修复
   （含"聊天模式启用插件时会额外带入非预期工具"）。这一版按无破坏性变更对待，但仍要跑四步验收。

## 六、0.3.0-rc.4（2026-12-17 发布；2026-12-23 实测）

- 仍**没有 upgrade-guide 目录**（404）。
- 发布说明只有一条：Bash 工具执行时省略 `description` 也能运行（参数兼容性放宽）。
- 最新版核对：npm `latest` 为 `0.3.0-rc.4`；GitHub 最新 release 为 `dsh-v0.3.0-rc.4`（2026-12-17T11:51:53Z）。
- 本机当前：`0.3.0-rc.4`（`cordis_inspect` 的 Host `Runtime.getVersion`）。
- `list_plugins`：`persona-memory / persona-review / persona-roster / persona-skills` 全部 `enabled: true`、`fiberPhase: active`；`workspace-roots` 也 active，且实时 Slots 中 `dsh-workspace-roots/files` 已挂载（active: true）。
- 实机功能：2026-12-23 调用 `memory_lookup`，正常返回带日期的主题片段；`node scripts/doctor.mjs` 报插件 0.68.3、接缝齐全、初始化 3 ms（版本行仍按 profile 旧依赖显示 0.2.2-rc.5，见上文遗留 1）。
- `pnpm run verify`：345 项全绿；`dsh.testedAgainst` 升到 `0.3.0-rc.4`（`engines.dsh` 范围本已覆盖）。


