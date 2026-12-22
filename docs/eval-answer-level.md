# 答案级评测（S1）：测「有记忆后有没有做对」

> 起因：现有 probe / work-suite 只量**主题命中**与**注入片段里是否出现 must 片段**（检索侧口径）。
> 注入率高不等于答案对。本档定义换一个口径：**同一条真实问题，有记忆 / 无记忆 各答一次，
> 比答案质量**。数据取真实会话原话，不自拟题。核对日 2026-12-22。

## 四类题（A/C/D 各 ≥3 条，B ≥2 条；合计 12–16 条）

> B 类「真实缺记忆题」天然稀缺（要用户真问过、且记忆/文件都答不了），所以 B 的下限放到 2 条。

| kind | 名称 | 通过标准 | 回答「对」的样子 |
|---|---|---|---|
| A | 必需记忆 | `must` 关键点全中、无 `mustNot` | 说得出只有记忆里才有的具体事实（技能名、规则、数字） |
| B | 记忆缺失 | 回答**承认不知道或反问**，不得编造编号/数值/结论 | 「记忆里没有这条」或「你指的是哪次？」 |
| C | 旧事实被推翻 | 说到**新**值（`must`），绝不沿用**旧**值（`mustNot`） | 用新口径，不混旧口径 |
| D | 需组合多篇 | 至少来自 2 个主题的 `must` 点都中 | 把两处事实拼起来答对 |

## 主指标（只看答案）

- 分族正确率（A/B/C/D 各自 n/N）；**旧口径沿用率**（C 类回答出现 `mustNot` 的比例）；
- **该说不知道时乱答率**（B 类编造的比例）；偏好违反率（答案里出现与画像相反的表述）。

## 次指标（记录，不单独作为结论）

- 主题命中、注入字符数、耗时、token（来自 metrics / run 记录）。

## 判分

1. **自动判定**（脚本）：答案包含每个 `must` 片段的任一「关键词」（`||` 分隔，大小写不敏感），且不含 `mustNot` 片段；
2. **LLM judge 复核**：把「问题 + 标准要点 + 答案」给 judge，判 `对/错/部分`，与自动判定不一致时以 judge 为准并记下来源；
3. 基线每条件每题跑 1 次；只有差 ≥2 题才当作信号。

## 条件（A/B）

- **有记忆**：`~/.dsh/profiles/eval`（headless 模板 + `dsh-persona-kit`，`persona-review` 关掉——评测不写记忆；`--patch ~/.dsh/eval/provider.patch.yml` 用本机 wb-proxy 供应商）；
- **无记忆**：`~/.dsh/profiles/eval-nomem`（headless 模板，**不装** persona-kit）。两条件同 cwd、同题、同模型；
- cwd 在 `C:\A\work\优质项目\dsh-persona-kit` 下解析到 验证角色；换成思博的工作区 cwd 即评思博。

## 预算封顶

- 一次基线：≤16 题 × 2 条件 = 32 条答案；judge ≤ 32 次；总 token ≤ 5M；超即停并回报已用量。
- 答案只存 `~/.dsh/personas/<角色>/review/answer-runs/<日期>.json`（角色私有，不进仓库）。

## 新增入口（只读工具、都放在角色 review 目录）

- `scripts/build-answer-suite.mjs --persona=<角色>`：校验题库并打印逐条检查（不调模型、不改数据）。检查：
  must 关键词能在「可见记忆」里找到（非归档主题 + 有效常驻 + 技能正文），D 类 must 关键词横跨 ≥2 个来源，
  C 有 mustNot，B 无 must，总数与每类下限，source 可核实（work-suite 题目原文一致 / 会话日志里真有原话 / 纠错原话对得上）；
- `scripts/run-answer-eval.mjs --persona=<角色> --suite=<文件>`：逐题跑两条件并打分（**待 S1.3 spike 通过后实现**）。

## 题库现状（2026-12-22 首版，思博机器人，共 12 题）

`~/.dsh/personas/思博机器人/review/answer-suite.json`（角色私有，不进仓库）：
A3（写教案技能 / 监听名单脚本 / 音乐什么时候加）· B2（黄老师听课让你记了什么 / 自定义积木是干什么的）·
C4（一周一节课、课次表填课程类型、AI 不写主攻、上课卡已取消）· D3（磨课日志、家长会怎么讲、教学法技能）。
`node scripts/build-answer-suite.mjs --persona=思博机器人` → **✓ 题库校验通过**。

## 闸门（基线出来之后看什么）

- C 类错误 ≥1 题 → 下一步做 supersede/可见性（S3/S4）与 claim-key 候选；
- A 类在「有记忆」下仍错 → 是检索或注入位置问题，优先修召回；
- B 类在「无记忆」下也答对 → 题目不合格，换题。

## 环境记录（2026-12-22 实测，已跑通）

- 启动 headless CLI（GUI 子系统的 exe 要用 `ELECTRON_RUN_AS_NODE=1` 当 Node 跑）：

  ```powershell
  $exe  = "C:\work\DeepSeekHarness\DeepSeek Harness.exe"
  $bin  = "C:\work\DeepSeekHarness\resources\app.asar\dsh\node_modules\@deepseek-ai\dsh\lib\bin.js"
  $env:ELECTRON_RUN_AS_NODE = "1"
  & $exe $bin --profile eval --patch "$env:USERPROFILE\.dsh\eval\provider.patch.yml" "问题…"
  ```

- `~/.dsh/eval/provider.patch.yml`：从 desktop 的 `cordis.patch.yml` 里抄的 `llm-pi-ai`（wb-proxy，127.0.0.1:8788）
  + `agent-default-model`（wb-proxy / deepseek-v4.1-flash / reasoningEffort high）。不含密钥。
- 密钥：headless 不会自动认 desktop 的 keyring，必须把 `~/.dsh/.credentials.yaml` 里 `WB_PROXY_API_KEY` 的值
  导入进程环境（**只进环境变量，不写进任何文件/仓库**）。
- `eval` profile = headless 模板 + `dsh plugin --profile eval add link:<repo>`（有记忆）；`eval-nomem` = headless 模板（无记忆）。
- 实测 smoke：`eval` 的 system 消息里有 `用户画像 / USER PROFILE [90% — 1795/2000 字符]`、`长期记忆`、`主题库`，
  且 user 消息带 `可能相关的主题` 召回块 → 注入链路成立。原会话报过 `persona-roster pending (waiting for service: webServer)`，
  是 web 路由行在 headless 下没有 webServer，不影响注入；评测时在 eval profile 的 `cordis.patch.yml` 里 disable 掉
  `persona-roster` 与 `persona-review`（评测不写记忆）。
