# dsh-persona-kit 原理与使用手册

一页讲清：它怎么记住东西、提示词里出现什么、写进去会发生什么、满了怎么办、出问题看哪里。

## 0. 文档地图

| 想知道 | 看这份 |
|---|---|
| **一条内容怎么被记住**（抽取→落库→校验→改道→容量，含 log 字段与不变式） | [design-writes.md](design-writes.md) |
| **别人怎么解决同样的问题**（mem0/Letta/Graphiti/LangMem 的抽取、去重、检索、遗忘、评测，附我们现状对照） | [reference-memory-systems.md](reference-memory-systems.md) |
| 原理、配置项、容量规则、日常操作、已知限制 | 本文（下面 §1 起） |
| 检索质量怎么量（probe 14 题 / LongMemEval 60 题 / 参数扫描） | [benchmark.md](benchmark.md) |
| 为什么单条 120 字、常驻怎么分配 | [plan-resident-index.md](plan-resident-index.md) |
| 只读档与上限的来龙去脉 | [plan-memory-policy.md](plan-memory-policy.md) |
| DSH 升级后哪些接口变了 | [compatibility.md](compatibility.md) |
| 当前状态与最近一次体检 | [status.md](status.md) |
| 一次真实记忆整理（改了什么、为什么） | [memory-cleanup-2026-11-30.md](memory-cleanup-2026-11-30.md) |

## 1. 它是什么

给 DSH 加一层「按角色独立的长期记忆」：每个角色自己有用户画像、自己的笔记、自己的主题库。
存储是本地 Markdown，不联网、不上传；提示词里只放该放的那一小部分。

四个插件行（同一 bundle，一起加载）：

| 行 | 职责 |
|---|---|
| `persona-memory` | 拼提示词（画像/常驻/主题索引）、提供 `memory` 工具、每轮召回 |
| `persona-review` | 每轮结束复盘（写记忆）、复盘后的后台整理轮 |
| `persona-roster` | 角色名册、工作区绑定、面板 HTTP API |
| `persona-skills` | 角色私有技能 |

## 2. 数据在哪

```
<DSH_HOME>/personas/
  index.json                角色名册：id、名字、容量上限、绑定的工作区（最长前缀匹配）
  <角色名>/
    memory/user.md          用户画像（谁、偏好、忌讳）
    memory/memory.md        角色笔记（结论、约定、判据）
    memory/meta.json        每条的状态：active / superseded / removed、TTL、失效链
    memory/index/manifest.json   主题索引（派生文件，可重建）
    topics/<slug>.md        正文与细节：过程、命令、对照数据
    topics/archive/         已归档的主题（不删，只是不再注入）
    review/log.jsonl        每轮复盘审计（应用了哪些操作、被拒的原因）
    review/metrics.jsonl    每轮指标（召回、tokens、耗时、转存次数）
    review/evidence.jsonl   hash 级的写留痕
```

## 3. 读路径：提示词里到底出现了什么

一次会话的提示词由三段构成，**在首次拼提示词时读取并冻结**（`lib/memory.js` 的 `snapshotOf`）：

1. `## 用户画像 / USER PROFILE [xx% — n/n 字符]`（order 0.61）——`user.md` 全部条目；
2. `## 长期记忆 / MEMORY [...]`（order 0.62）——`memory.md` 全部条目；
3. `## 主题库 / TOPICS`（order 0.63）——每篇主题一行「slug｜摘要」，不是正文。

为什么冻结：提示词前缀稳定才能命中文档级缓存，而且同一会话里记忆不会"自己变"，避免前后矛盾。
代价：常驻正文块仍是冻结的；**但本会话新写入的条目会被补进每轮的召回块**（`freshBlockFor`，最多 6 条 / 400 字符），
所以"刚让它记的事"当轮之后就能用，不必等下一个会话。

**每轮召回**（`agent/pre-step`，`lib/recall.js`）：

- 取这一轮最后一条 user 消息作查询；
- 对主题库打分：`slug + summary + keywords` 占 0.7、正文占 0.3，再乘 IDF（到处出现的词权重接近 0）；
- 取前 3 篇摘要，拼成 ≤400 字符的块，**作为运行时上下文（`persona:recall`）注入**——不进会话记录、不出现在你的消息里；
- **顺带给最靠前的两篇配一段正文片段**（默认开，`recallSlices`）：正文按空行/日期标题切成段落，挑与问题重合度最高的那段，≤120 字，`·` 开头跟在指针下面。
  实测代价：14 题平均注入 180 → 331 字符，命中率不变（86%），平均少 0.29 个主题指针——换来的是"不用开文件就能看到答案"；
- 一轮只注入一次（按 turn 去重）；空消息/斜杠命令/寒暄（嗯、好、继续…）跳过；
- 任何异常都只记录 `outcome` 不打断这一轮；`recallTopN: 0` 可整体关闭。
- **时间词**：问句里出现「上周 / 上个月 / 去年 / 11 月 / 最近 7 天 / 2026-05」这类说法时，会解析成日期区间，
  正文里落在区间内的 `## YYYY-MM-DD` 段落加权 ×1.5（解析不出就不加权）。
- **按需深挖**：自动召回只给 3 篇标题；模型觉得不够时可以调用 `memory_lookup(query, since?, until?, limit?)`，
  在主题库与常驻里查**正文片段**（带段落日期，单次 ≤1200 字符）。它和召回共用同一个检索器，不会出现两套答案。

## 4. 写路径：谁在写、什么时候写

> 想先看"一条内容从被抽到到落盘，中间过了几道关"的全景，看 [design-writes.md](design-writes.md)；
> 本节讲每条通道的细节。

### 4.1 对话里显式写（`memory` 工具）

```
target: user | memory | topic
operations: [{ action: add | patch | remove, content, old_text, supersedes? }]
```

- `add`：**一条一个事实、≤120 字**。超长直接拒，并告诉你压成一句话、过程写 topic；
- `add` + `supersedes`：新事实**推翻**某条旧条目时（同一件事改了口径：时间、数字、规则、偏好变了），填旧条目的
  12 位 hash 前缀或唯一片段。系统把旧文本整条替换成新的（位置不变），并在 `meta.json` 里记
  `status: superseded`、`supersededBy: <新 hash>`；命中 0 条或多条都直接拒（宁可重问，也不猜错对象）。只是补细节不要填；
- `patch`：只给"替换 old_text 的那一小段"，复述上下文会被拒（否则会把句子写两遍）；patch 不设长度上限，它正是把旧长条目改短的路径；
- `remove`：按唯一片段删整条；
- `target=topic`：写正文，需要 `topic`（slug）+ `summary`（≤30 字）+ 可选 `keywords`（检索别名）。

写时会做三件事：与同档条目比对（相似度 ≥0.8 视为改写，替换旧条并在回执里显示"已合并覆盖旧条目"）、与另一档比对（跨档近重复给提示）、写完后对齐 `meta.json`。

### 4.2 每轮自动复盘（`persona-review`）

- 触发：`agent/turn-stopping`，同一 session+turn 只跑一次；
- 输入：最近 12 条消息（内存缓冲，镜像到 `storages/persona-buffers/`，重载后可恢复）+ 当前两档记忆 + 容量占用；
- 输出：一批 `ops`，逐条走和工具相同的写入校验；
- 门控：最后一句是寒暄/斜杠命令 → 不调模型；输出按"严格 JSON → 修复 → 逐对象抢救"三层解析；被截断会翻倍预算重试一次；
- 四态落 `log.jsonl`：已写入 / 无改动 / 跳过 / 失败（含被拒原因）。

### 4.2.1 复盘怎么判断"该记什么"

- **先宽后严**：先抽 facts（宁滥勿缺——提问里附带的事实、我给出的结论与约定都要抽；相对时间要锚定成具体日期），
  再决定 ops（三问全过才进常驻：会改变判断？可泛化？不能从代码/文件/历史对话查回来？）。
- 提示里同时给三样上下文：**观察日期**（换算"上周/上次"）、**现有主题索引**（防盲写重复主题）、**本会话已写入**（防重复记同一件事）。
- 每条 op 必须带 `from=<facts 序号>`；指不回来的 op 会被丢弃，并在日志里记 `orphanOps`。
- 什么都没写时，日志里会留 `facts` 与 `why`——"这轮为什么没记"是可见的，面板复盘记录可查。

### 4.3 后台整理轮（整层重写，`rethink`）

- 时机：复盘之后，**同一角色的常驻 ≥90%** 且距离上次整理 ≥30 分钟；
- 输入：整层条目（编号）+ **陈旧提示**——超过 `staleDays` 天没被处理过的 memory 条目，按天数降序列出 hash 与天数，提示模型"优先考虑合并或删除，删前先写进 topic"；用户画像档不参与（偏好停用 ≠ 失效）；
- 动作：把整层交给模型重写成更少、更干净的条目，然后校验：每行 ≤120 字、无重复、总字符 ≤ 上限、**条数不得少于原来的 2/3**；
- 通过才写：先备份到 `~/.dsh/trash/`，再替换，并写一条 `kind: "consolidate"` 的 metrics；被保留下来的条目算"处理过"，`meta.json` 的 `lastTouchedAt` 会刷新（陈旧度靠它，不靠每次都会变的 `lastSeenAt`）；
- 不通过或模型输出不合法：整批放弃，只记账，不动文件。

**为什么整理不给你在对话里调用**：照 Letta 的做法（`memory_rethink` 只给 sleep-time agent），对话轮只做精确编辑，整层重写放在后台——避免它在聊天中途大扫除。

### 4.5 长对话摘要（压缩事件 → 主题库）

DSH 自家 compaction 生成摘要时会产生 `compaction/summary` 事件（带 `summary: ContentBlock[]`、`shadowedTokenCount`）。
我们不去抢这件事，只是把那份摘要**落到主题库**：

- slug `会话摘要-<YYYY-MM-DD>`，正文首行写来源（session、时间、遮蔽 token 数）；
- 同一 session **每小时最多写一次**（节流同步做，避免两次压缩前后脚到达）；
- 摘要短于 40 字跳过；写入失败只记 warn，不影响回合；
- 与 `writeTopic` 的追加语义一致：同一天多次压缩会追加到同一篇；
- `compactionSummary: false` 可关掉。

## 4.4 谁可以改哪些记忆（`memory/policy.json`）

规则文件**归人所有**：插件永不写它，面板是唯一写入方（照 Letta 的 `.memfs.config.json` + "改它要人工批准"）。

```json
{ "version": 1, "readOnly": ["user"], "entryMaxChars": 120, "topicMaxChars": 4000,
  "limits": { "user": 1375, "memory": 3000 } }
```

| 字段 | 作用 | 默认 |
|---|---|---|
| `readOnly` | agent 不可写的档：`user` / `memory` / `topic`（面板仍可写） | `[]`（全开） |
| `entryMaxChars` | 单条常驻上限 | 120 |
| `topicMaxChars` | 单篇主题上限 | 4000 |
| `limits` | 覆盖 `index.json` 的容量；冲突时**以 policy 为准** | 无 |

生效点：`memory` 工具、复盘、后台整理轮、`writeTopic` 全部先过 `assertWritable`；只读被拦时工具回执写明"只有人能在面板解锁"，复盘记 `rejected: read-only`。文件坏了不会阻断记忆——回落默认值并给一条警告。

## 5. 容量：撞上限会发生什么

| 情形 | 行为 |
|---|---|
| 常驻 ≥90%，`add` 新条目 | **默认无损移出**：把最久没被处理的那条原文写成主题 `移出-<日期>-<hash6>`，新事实进常驻（可搬回）；想要"满了就拒绝"配 `addOverflow:'reject'` |
| 批量写完后常驻 >100% | 整批拒绝，并告诉你差多少字符（通常是 `patch` 把条目改长了） |
| 单条 `add` >120 字 | **改道写主题**（原文完整保留，日志记 `redirectedToTopic`）；不再整条拒收 |
| 主题正文 >4000 字 | 拒绝，要求拆分 |
| 完全重复的 `add` | 拒绝（"已有完全相同的条目"） |

`addOverflow` 三档：**`evict`（默认，最久未处理的一条无损移出到主题）** / `reject`（拒绝并给候选全文）/ `topic`（旧行为，新事实自动转存主题）；`routeThreshold: 0` 关掉整套阈值（只剩 100% 硬检查）。

**遗忘不是删除**：`patch` 会让旧条目转 `superseded` 并留下"被谁顶替"的 hash；过期条目（`ttlDays`，默认 memory 180 天）只在读侧过滤，文件里仍在；`GET /memory/history` 可查。

## 6. 角色与工作区

- `index.json` 里每个角色有 `workspaces` 列表；会话按工作目录**最长前缀匹配**决定用哪套记忆；
- 没被任何角色认领的目录 → 落到 `default`（空池）；
- 绑定即时生效，但**已开启的会话用启动时的快照**，所以要换角色得开新会话；
- 面板「角色」视图可改容量、绑/解绑工作区、看复盘记录与已失效条目。

## 6.5 角色私有技能

每个角色可以在 `<DSH_HOME>/personas/<角色>/skills/<名字>/SKILL.md` 放自己的技能，别的角色看不到。

**两层送达**（都能在同一个会话里生效）：

| 层 | 注册名 | 内容 | 何时用 |
|---|---|---|---|
| 系统提示词 | `persona:skills` | 全部技能的索引（名字 + 描述 + 何时用 + 路径） | 会话开始就有；技能目录变了会重算 |
| **运行时上下文** | `persona:skills-live` | **本会话新增的**技能（最多 5 个） | 每轮重算，装完下一轮就能看到 |

为什么要有第二层：第一层是系统提示词，**平台是否在会话中途重发它不由插件决定**（类型上 `SystemPromptUpdate = 'in-history'`，实测不可靠）。
第二层与召回块走同一个 `ctx.systemPrompt.context`，每轮都在。

**验证方法**（30 秒）：

```sh
pnpm skills                     # 打印注入提示词的索引原文，逐字一致；缺 description/whenToUse 会标出来
```

装一个新技能后不重开会话，问一句「你有哪些私有技能」。能念出来 = 第二层生效。

**两个已知边界**：

- 同一会话里**只改描述、不改名**的技能不会进第二层（名字没变就不算"新增"）；改名或删了重建才会；
- front matter 必须能解析：文件带 **BOM** 时 `---` 判断会失败，索引行就只剩名字。插件已做容错（0.47.1），但自己造技能时别用会加 BOM 的工具写。

## 7. 观测：怎么知道它真的在工作

| 入口 | 看什么 |
|---|---|
| `pnpm health` | 每个角色最近 5 轮的注入次数、outcome 分布、tokens；verdict：`ok`/`broken`/`silent`/`unverified`/`stale` |
| `pnpm audit` | 记忆库结构：空摘要、超限、近似重复主题、档内/跨档重复、meta 漂移（这些算错误），缺别名/超长/接近上限/条目陈旧（`stale-entry`，超过 `staleDays` 未处理）只提醒 |
| `pnpm probe` | 检索质量：14 道真实题，按题型报命中率 / 平均注入字符 / 平均耗时；`--split=tune|verify` |
| `pnpm doctor` | **升级前**检查 profile：补丁条目是否符合新版 Loader 校验、`link:` 依赖能否解析。这类问题会让应用直接起不来，且不留日志 |
| `GET /health?id=` | 面板页脚那一格的数据源（含 `readout.label/title/tone`） |
| 面板页脚 | `召回 3 篇 / 171 字符`，悬停看 outcome、耗时、注入了哪几篇 |
| `review/metrics.jsonl` | 每轮一行：`recall{outcome,chars,topics,ms}`、`tokens{in,out,cacheRead}`、`usageMissing`、`blocked`、`redirected` |

## 8. 日常怎么用（操作手册）

- **想让它记住**：正常说话就行，复盘会写；不需要说"记住这个"。
- **想让它忘/改**：直接说"把那条删掉/改成…"；或去面板编辑。
- **常驻满了怎么办**：默认**拒绝**新 `add`，回执列出最久没被处理的 3 条候选（带原文）；
  两条出路：用 `patch` 合并进某条，或说「把第 N 条移出常驻」。
  面板里常驻 ≥90% 时，底部会出现「移出最久未用」——先预览是哪条，再确认；移出的原文进主题 `移出-<日期>-<hash6>`，
  在「主题」视图里点「搬回常驻」即可原样回来。
- **改常驻条目**：面板「用户画像 / 角色笔记」默认就是**逐条列表**——一条一段正文，下面是来源小字
  （`复盘 · proj · 11-20 · 128 天未动`），悬停出 `编辑 / ↑ / ↓ / 删除`；超 120 字标琥珀，超过 90 天没动左侧竖线变琥珀。
  要批量改用右下角「整份文本」（`§` 分隔，选择记在 localStorage）；磁盘格式始终是 `§` 连接的文本。
- **看还剩多少**：编辑页底部一行 2px 细线：`用户画像 27/1375 · 角色笔记 2887/3000`，90% 处有一道琥珀刻线；页脚只留召回与保存态。
- **看未认领池的条目哪来的**：每条下面一行小字 `复盘 · proj · 会话 …a6b5b886 · 2026-11-20`
  （`复盘`/`工具写`/`整理轮` + 目录末段 + 会话后 8 位 + 日期）；没有记录的老条目显示「旧条目（无来源记录）」。
- **改一篇主题**：面板「角色记忆」→ 点主题展开 → 打开一篇 → 「编辑」。保存是**整段替换正文**（`writeTopic` 那条是追加日志，这里不是），slug/别名/摘要都保留；超过 `topicMaxChars` 会被拒。
- **看某条记忆哪来的**：面板「复盘记录」每条右上角有归属标签——`工作区`（按目录认领）、`未认领池`、`无工作目录`、`名册错误`；悬停能看到目录与会话 id。0.13.4 之前的老记录显示 `旧记录`。
- **删错了想捡回来**：面板「角色记忆」→ 二级视图「回收站」→「恢复」。删除时会把索引快照（名字、工作区绑定、上限）一起放进 `~/.dsh/trash/<日期>-persona-<id>/`，恢复后绑定一起回来；没有快照的老条目恢复后需要重新绑定工作区。
- **想彻底删掉回收站里的一条**：同一行的「彻底删除」→ 变成「确认彻底删除」→ 再点一次。删的是 `~/.dsh/trash/` 下那整个目录，**不可恢复**。
  保护：只对面板列出的条目生效（名字必须匹配 `<日期>-persona-<id>` 且有 `.persona-entry.json` 快照），解析后的路径必须仍在 `trash/` 之下；
  脚本与升级留下的备份目录（`header-rename`、`sessions-*` 等）面板不显示、也删不了，只能人工清理。
- **想让它整理自己**：到**该角色绑定的工作区**开会话，发一句普通的话；常驻 ≥90% 时整理轮会在这一轮结束后自动跑（寒暄单词会跳过复盘，但整理轮本身不受影响）。
- **想换角色/换容量**：面板「角色」页。
- **想用英文界面**：面板页脚右下角的「EN / 中文」——按浏览器语言自动选初值，切换后记在本机（localStorage）。
  只有面板文案有英文；工具回执、API 错误、终端输出仍是中文（host 侧未翻译，见第 10 节）。
- **升级后确认生效**：重载或重启 → `pnpm health`（`unverified` 应变 `ok`）→ 发一句话看 metrics 的 `recall.outcome` 与 `tokens` → 面板页脚出现「召回 N 篇」。面板没变先 `Ctrl+R`。
- **回滚**：数据原文都在 `~/.dsh/trash/`；代码用 `git revert`。

## 9. 配置项（都挂在插件行的 `config` 下）

| 键 | 默认 | 作用 |
|---|---|---|
| `personaId` | `default` | 没绑定工作区时的兜底角色 |
| `userLimit` / `memoryLimit` | 2000 / 5000 | 两档字符上限（每个角色也可在面板单独设）。0.40 起上调：原值约 14 + 22 条，几天就顶到 97% |
| `inject` | `true` | 关掉则只保留工具，不注入提示词 |
| `topics` | `true` | 关掉主题库 |
| `topicsIndexLimit` | 1200 | 主题索引的字符预算。列不完时末尾会写明「另有 N 个主题未列出」以及去哪找 |
| `topicTtlDays` | 90 | 主题多久不更新就不再注入（0 = 永不过期） |
| `recallTopN` / `recallBudget` | 3 / 400 | 每轮召回几篇、块多大 |
| `lookup` / `lookupChars` / `lookupLimit` | `true` / 1200 / 5 | `memory_lookup` 工具的开关、单次输出上限、最多几篇主题 |
| `recallSlices` / `recallSliceChars` | `true` / 120 | 是否给最靠前的两篇配正文片段，片段多长。关掉就只给指针（省 ~150 字符） |
| `recallScorer` / `recallAlpha` | `keyword` / 0.5 | 打分方式：`keyword`（默认）、`semantic`（本地字符 n-gram）、`hybrid`（按 alpha 混合）。**实测见第 10 节：语义/混合都不如关键词，默认不要改** |
| `routeThreshold` | 0.9 | 到这个占用比就按 `addOverflow` 处理（默认拒绝） |
| `addOverflow` | `evict` | `evict`（默认）把最久没被处理的一条**无损移出**到主题、新事实留在常驻；`reject` 拒绝并给候选全文；`topic` 把新事实转存主题（老行为） |
| `consolidate` / `consolidateThreshold` / `consolidateCooldownMs` | `true` / 0.9 / 30 分钟 | 后台整理轮的开关、触发线、冷却 |
| `staleDays` / `consolidateAgeHint` | 90 / 8 | 多久没被处理算"陈旧"（0 关闭）；整理轮最多列几条陈旧条目给模型看 |
| `compactionSummary` | `true` | 把 DSH 压缩出来的摘要写进主题库（每 session 每小时一次） |
| `ttlDays` | `{memory:180}` | 条目有效期（日期粒度，读侧过滤） |
| `enabled` / `dryRun` / `everyTurns` / `maxTokens` / `provider` / `model` | 复盘相关 | 关闭复盘、只记不写、每几轮一次、输出预算、指定模型 |

## 9.5 升级 DSH 之后怎么确认没坏

插件声明了 `engines.dsh`（当前 `>=0.2.2-rc.1 <0.3.0`），安装/启用时加载器会按它拦版本；但**版本号拦不住"字段改名"**——我们踩过两次（`TokenUsage` 变 camelCase、`finish.reason` 变对象），都是版本号合法、行为静默失效。

所以插件启动时会**探测宿主接缝**，结果写到 `~/.dsh/storages/persona-compat.json`，并出现在两处：

```powershell
pnpm health   # 末尾一行：宿主兼容：插件 0.11.11 · 必需接口齐全 · 召回走 runtime-context
curl -H "x-dsh-persona-kit: 1" "http://127.0.0.1:<port>/dsh-persona-kit/api/health?id=<角色名>"   # 字段 compat
```

| 探测项 | 必需 | 缺了会怎样 |
|---|---|---|
| `events`（`ctx.on`） | 是 | 插件无法工作，`health` 退出码 1 |
| `tools`（`ctx.tools.register`） | 是 | 同上 |
| `promptSections`（`ctx.systemPrompt.section`） | 是 | 同上 |
| `runtimeContext`（`ctx.systemPrompt.context`） | 否 | **降级**：召回块回落到追加用户消息（会出现在你的消息里），并记 `degraded` |

**降级不等于坏**：`health` 里看到 `降级 xxx` 说明那条路走了旧的兜底；看到 `缺必需接口` 才是真不兼容。

**为什么 `engines.dsh` 只写下界**（当前 `>=0.2.2-rc.1`，没有上界）：上界会把"可能能用"变成"**肯定不启用**"——DSH 一升级，插件就被判 `incompatible-version`、整个不加载，而你看到的现象是"插件突然失效"。能不能用应当由运行时的接缝探测回答，不由版本号预先判死。

**初始化失败不会拖垮 DSH**：三个插件的 `apply()` 都包了 try/catch，任何异常只记录一条 warn 并让该插件停用（`{disabled: true}`），不会让宿主起不来。最坏情况是"没有记忆功能"，而不是"DSH 打不开"。

**本机是 unmanaged 形态的插件**（不在 bundles 列表里），改完代码 `set_bundle` 只会回 `restart-required`，**必须重启 DSH** 才生效。

## 10. 已知限制（诚实版）

1. **检索是关键词**：CJK 2-gram + 摘要/别名 + IDF。问句里若没有稀有词（"DSH 更新后插件失效"），可能被"沾边"的主题抢走——留出集当前 80%，不是 100%。
2. **冻结快照**：常驻正文块在本会话不变；新写入的条目通过召回块的"补丁"当轮可见（最多 6 条 / 400 字符）。
3. **复盘每轮一次模型调用**：寒暄门控能挡一部分，但长对话成本仍在。
4. **主题只增不减**：TTL 只在读侧过滤，归档要手动（面板悬停「归档」）。
5. **面板 API 只做 loopback + 固定头**，不是身份认证；别把端口暴露出去。
6. **自动整理轮的效果尚未在真实会话里验证**（单测覆盖了校验与失败路径）。
7. **语义打分实测更差，所以默认没开**：0.16.0 加了打分器接缝与本地字符 n-gram 打分（`lib/semantic.js`）。
   在 14 道题上实测：关键词 **86%**，semantic **64%**、hybrid **64%**（alpha 0.7/0.8/0.9 分别 64/71/71%），
   且负例题被误召回。原因是字符 n-gram 对任何中文文本都有非零相似度，把"沾边但无关"的主题也拉了进来。
   接缝保留（`recallScorer`），**默认仍是 `keyword`**；真正的语义检索需要嵌入模型（本地或接口），
   没做——因为本机现在没有可用模型，接一个远程 embedding 会让主题正文出本机，需要单独决定。
8. **矛盾检测依赖模型配合**：`add` 的 `supersedes` 是"模型判断这两条在讲同一件事且互相矛盾"才填的，
   填错对象会被拒（命中 0/多条都拒），但**填不填由它决定**——模型偷懒时两条矛盾事实仍会并存。
   兜底只有一道：`pnpm audit` 的 `conflict-suspect` 提醒（措辞相同、数字不同），它不改任何东西。
