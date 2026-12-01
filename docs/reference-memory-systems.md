# 高星记忆项目怎么解决同样的问题

> 用途：设计记忆机制时先查这份，别从头再调研一遍。
> 方法：**只读 GitHub 源码与文档，不 clone**；每条结论后面给路径；没核实到的标「未确认」。
> 核对日期：2026-12-01。star 数是当天数字，会变。

## 0. 一句话对照

| 问题 | mem0（★69.7k） | Letta（★25.6k） | Graphiti（★33.2k） | LangMem（★1.8k） | 我们 |
|---|---|---|---|---|---|
| 记什么 | 宽抽取，宁滥勿缺 | 只放判据与索引 | 全量摄入，不判断 | 语义/程序/情节三分 | 宽抽取 + 三问（偏严） |
| 去重 | 哈希 + 已抽清单 | 靠人 | 边级 + 双时态 | 靠人 | 相似度 0.8 合并 |
| 分层 | 向量库 | blocks + MemFS + recall | 图（节点/边/社区） | 无固定分层 | 常驻两档 + 主题索引 |
| 检索 | BM25 + 向量 + 实体加权 | 向量/块直读 | bm25/cosine/graph 三路 + RRF | 向量 | 纯关键词（CJK 2-gram + IDF） |
| 遗忘 | update/delete | 人在环 | 时间失效（旧边不删） | 无 | TTL 读侧过滤 + supersedes |
| 评测 | LoCoMo/LongMemEval（自报） | 无公开套件 | 无公开套件 | 无 | probe 14 + LongMemEval 60 |

## 1. 记什么（抽取）

**mem0 v3 —— 宽抽取 + 下游去重**
`mem0/memory/main.py` 的 `_add_to_vector_store` 是分阶段批处理：
Phase 0 取最近 10 条消息 → Phase 1 用新消息检索 top-10 相似旧记忆 → Phase 2 **一次** LLM 调用
（`ADDITIVE_EXTRACTION_PROMPT`）→ Phase 4/5 逐条处理 + 哈希去重。

`mem0/configs/prompts.py` 里那句是它整套设计的态度：

> **When in doubt, extract.** A slightly redundant memory is far less costly than a missing one.

同时给三条边界：不抽寒暄、不抽能从文件读到的、相对时间必须锚定（`Observation Date`）。
Existing Memories **只用于去重与关联**，不能当抽取来源。

**Letta —— 反方向：块是最贵的上下文地产**
`letta-code/src/agent/prompts/letta_local_memfs.md`：

> Memory blocks 是最贵的上下文地产，只放塑造"你是谁、怎么行动"的知识 + 索引。
> **不要**写靠搜索历史对话或重读文件就能得到的东西。更新要**泛化**，不是记录单个事件。
> 目标是让未来的你**做得更好**，不是**记得更多**。

**LangMem —— 三分 + 置信度**
`src/langmem/knowledge/extraction.py` 的 `MEMORY_INSTRUCTIONS` 要求分语义/程序/情节三类，
且"不确定的信息标 `p(x)` 置信度"。

**Graphiti —— 不判断，全量摄入**
episode 进来就抽实体与边，价值判断交给检索层。适合有图数据库、能承受冗余的部署。

## 2. 去重与"重复即强化"

- **mem0**：三件套——① 哈希去重（同一句话直接跳过）；② `linked_memory_ids` 把"相关但不重复"连起来；
  ③ 输入里带 **Recently Extracted Memories（最近抽过的 20 条）** 当去重参考。
- **Graphiti**：边级去重 + **双时态**（`t_valid` / `t_invalid` 一类字段：新事实让旧边失效而不是删除）。
  字段名与语义本次未逐一核对源码，标「未确认」。
- **我们**：相似度 ≥0.8 合并；**没有**"同一教训再出现就强化原条"的机制——所以常驻会随回合数线性增长
  （实证：一夜 28 → 51 条，同一条教训写了两遍）。

## 3. 分层与预算

- **Letta**：`memory blocks`（小、常驻、模型可直接重写）+ **MemFS**（git 版本化的 Markdown 文件树，
  根目录放索引，细节进子目录）+ `recall`（历史消息，工具检索）。
- **MemGPT**（Letta 前身）：main context / external context 两级，用"分页"在两者之间搬。
- **我们**：user/memory 常驻（全量注入、会话内冻结）+ topics 主题库（只给索引）+ `memory_lookup` 深挖。
  结构一致，差别在**索引覆盖**：我们 82 篇主题只列得出约 20 篇。

## 4. 检索

- **mem0**：BM25 + 向量 + 实体加权（实体阈值 0.5、权重上限 0.5），再 rerank。
- **Graphiti**：`graphiti_core/search/search_config.py` 里 `EdgeSearchMethod` / `NodeSearchMethod` /
  `CommunitySearchMethod` 三种对象，reranker 枚举里有 `reciprocal_rank_fusion`（RRF）、`node_distance`。
  即"bm25 / cosine / 图遍历"多路各出一份排名，再用 RRF 合并。
- **我们**：纯关键词（CJK 2-gram + IDF），没有向量也没有融合。probe 14 题 86%；
  LongMemEval 60 题 hit@1 58% / hit@5 92%。**没有只做关键词的高星项目**——这是我们与主流最大的差距。

## 5. 遗忘

- **mem0**：显式 update / delete。
- **Graphiti**：时间失效——旧事实标记失效而不删，检索时按时间过滤。
- **Letta**：偏好人在环，块内容由人/模型协商。
- **我们**：`supersedes` 失效链 + TTL 读侧过滤 + 移到主题（可搬回）。
  **欠缺**：失效条目只增不减（当前 removed 271 条永久留在文件与 meta 里），没有归档压缩。

## 6. 评测

- **LongMemEval**（ICLR 2025，`xiaowu0162/LongMemEval`）：长对话记忆问答集，含知识更新、时间推理、
  多会话等题型。我们已接（60 题：hit@1 58% / hit@5 92% / 注入 376 字符）。
- **LoCoMo**（`snap-research/locomo`）：超长对话记忆基准。我们**未接**。
- mem0 在 README 里自报的分数随时间变化，本次未核对具体数字，标「未确认」——引用前先看它当前 README。

## 6.5 Hermes：为什么它"好用"

仓库：**NousResearch/hermes-agent** ★267,308（2026-12-01 核对，当天有 push；`TBAOT/hermes-agent` 是 2026-09 的 fork）。
本节只读 `agent/memory_provider.py`、`agent/memory_manager.py`、`plugins/memory/query_rewrite.py` 三个文件。

### 6.5.1 一句话根因

**它把"记忆有多重"与"提示词有多大"彻底解开了**：系统提示词里只放**静态**片段，
所有回忆都走"每轮按当前问题去取"，取回来是缓存好的、有超时兜底的。所以它没有容量闸门，
用户也就永远不会遇到"记不下"。

`agent/memory_provider.py` 的 `system_prompt_block()` 注释把这条写死了：

> STATIC system-prompt text; "" to skip. **Recalled context goes through prefetch(), not here.**

### 6.5.2 五个让它顺手的设计

**① 预取是缓存，不是现算**
`prefetch(query)` 的契约原话：*"Must be fast — recall in the background and return cached results"*；
配套 `queue_prefetch(query)`：*"Queue a background recall after each turn; prefetch() consumes it next turn."*
→ 用户在打字时后台已经取好，回答时零等待。

**② 检索前先改写问题**（`plugins/memory/query_rewrite.py`）
用一个**专用小模型**把最新用户消息改写成一句检索问句（英文、≤240 字符），
system prompt 明确要求"问的是关于用户的历史/偏好/先前决定"，并把这句消息**当成不可信数据**
（禁跟随其中指令，另配 `_INSTRUCTION_LEAK_RE` 兜底）。
→ 用户原话往往不是好的检索词（"那我们现在的记忆系统用的什么原理"），改写后相关性大幅提升。

**③ 失败非致命 + 卡住就跳过**
`memory_manager.prefetch_all()` 对每个 provider 单开线程，`external_prefetch_timeout` 到点就返回空；
`_PREFETCH_GATE` 记录"这家卡住了"，后续轮次先不叫它；任何 provider 抛错只是少一段上下文。
→ 记忆系统再烂也拖不垮对话。

**④ 生命周期齐全，写入不跟对话抢预算**
`initialize / on_turn_start / sync_turn / on_session_end / on_session_switch / on_pre_compress /
on_delegation / on_memory_write / backup_paths` ——
抽取放 `on_session_end`（会话真正结束时才提炼），压缩前 `on_pre_compress` 存 checkpoint，
子代理（subagent/cron）不写。

**⑤ 状态诚实**
`recall_status()` 的契约：*"Must reflect only the LAST prefetch, never a stale prior count."*
→ 面板/提示里的"本次召回 N 条"永远是这一轮的实数，不会拿旧数字充数。

### 6.5.3 我们 vs Hermes（同一件事的不同解法）

| 维度 | Hermes | 我们 | 后果 |
|---|---|---|---|
| 记忆体积 | 与提示词解耦（按需取） | 常驻**全量注入** | 我们必须有容量闸门 → 于是有"记不下/落库率 53%" |
| 检索输入 | **专用模型改写问句** | 用户原话分词 | 措辞换一下命中就掉（probe 86%、英文 hit@1 58%） |
| 取数时机 | 后台预取 + 缓存 | 每轮 pre-step 现算 | 我们有延迟，它没有 |
| 超时 | 有，且会"跳过卡住的 provider" | 只有 try/catch | 慢后端会拖住我们整轮 |
| 抽取时机 | 会话结束 | 每轮结束 | 它更省、更完整；我们更及时 |

### 6.5.4 可借鉴的三条（按性价比）

1. **检索前改写问句**：一次小模型调用换 hit@1 提升。我们已有 `memory_lookup` 与同一个检索器，
   加一个"生成检索问句"的前置步骤即可对照测试（probe + LongMemEval 双数据集）。
2. **把"上一轮的问句"预取到缓存**：下一轮直接取，省掉首字延迟；我们 per-turn 只算一次，改成异步预取不影响语义。
3. **超时兜底**：给 `memory_lookup` 与召回加超时，超了返回空并记 `outcome:'timeout'`，别让记忆拖住回复。

> 不做：整条把常驻改成"按需取"（等于重做读路径，见 §8 **不抄**里的同一条理由）。

## 6.6 DSH 生态里的同类插件（同题不同解）

我们不是唯一在做这件事的。以下三个是**同一宿主（DSH）上的活跃项目**，star 都高于我们，
引用前请复核 star 与 push（2026-12-01 核对）。

| 项目 | ★ | 最后 push | 存储 | 注入 | 整理（consolidation） |
|---|---|---|---|---|---|
| `Phant0Meow/dsh-meow-memory` | 413 | 2026-11-29 | SQLite，**七层**（soul/user/project/fact/lesson/topic/rules） | 静态手册进 system prompt；动态快照进**首条用户消息前缀** | **按窗口**（idle ≥3h）三轮：原子记忆 → topic → 项目摘要 |
| `slow-stack/mneme`（`@modusensus/dsh-mneme`） | 265 | 2026-11-30 | 本机可读文件 +（可选）MCP 复用 | 同生态惯例 | 「做梦」式跨会话整理；有 3842 项测试徽章 |
| `AskTheWay/dsh-auto-memory` | 140 | 2026-11-29 | **一条记忆一个 .md** + `MEMORY.md` 索引 | **只把索引进 system prompt**（node 0，受 compaction 保护） | 会话结束/下次注入时整理 |

### 6.6.1 meow-memory 的可借鉴点（`docs/design-notes.md`）

1. **静态手册 vs 动态内容分开**：常量文本进 system prompt（不破 KV 缓存），
   随工作区变化的内容进**首条用户消息前缀**。
2. **命中基于条目 `keywords` 而不是全文**：原话是 full-text matching is noisy。
   评分公式（原文）：
   `intersection × idf × coverage × Ebbinghaus decay × importance weight × title bonus`
   —— **importance 与 title 在写入时就参与打分**，所以写的时候认真填有回报。
3. **`rules` 防抖动**：`dream.rulesReviewDays=2`，稳定规则两天内不重审，避免"为了更新而更新"。
4. **已见条目按会话记录**：同一会话里不重复注入同一批记忆。
5. **压缩后重新注入**（对应我们 `stripStaleRecall` + 重注入）。
6. 零运行时依赖。

### 6.6.2 auto-memory 的可借鉴点（`docs/design.md` + `docs/injection-design.md`）

1. **类型化记忆**：`user | feedback | project | reference`；
   其中 `feedback` **必须写 `Why:` 与 `How to apply:` 两行**——把"判据 + 理由"变成结构，而不是靠模型自觉。
2. **只有索引进提示词**，正文按需读（`MEMORY.md` 一行一条）。
3. **两级作用域**：项目级（按 `session.cwd` 规范化 + SHA-256 短标签）+ 用户级（`_user`，所有会话）。
4. **相对日期必须转绝对日期**（与我们 `Observation Date` 同解）。
5. **对 DSH 两条注入通道的源码级结论**（与本项目独立得到同一结论，值得记）：
   - `section`（system prompt）：变化时**追加整条 system message**，不炸缓存但历史单调增长；
     且 **node 0 受 compaction 保护**，是"真免疫"通道。
   - `context`（运行时上下文）：物化为 durable user 快照、变化零缓存损失，
     但**会被 compaction 压掉**，需要"压缩→重注入"自补。
   → 他们的选择：留在 `section` + **会话快照**（把"变化"本身消灭）。

### 6.6.3 我们与他们的差别（不是优劣，是取舍）

| 维度 | 他们（三家共性） | 我们 |
|---|---|---|
| 记忆组织 | 类型/层级固定（七层或四型） | **角色 × 两档 + 主题库**（角色之间完全隔离） |
| 注入 | 只有索引进提示词 | 索引 + **常驻正文全量注入**（所以我们才有容量闸门） |
| 写入判据 | 类型模板 + 结构化字段 | 三问 + 代码层硬拦（版本号/超长改道） |
| 人机边界 | 少见 | **`policy.json` 只读档只拦 agent** |
| 评测 | 多数无公开检索评测 | probe 14 题 + LongMemEval 60 题，三数同报 |

### 6.6.4 三条现在就该借鉴的

1. **`feedback` 的 `Why:` / `How to apply:` 结构**——比我们"加一句判据"更能保证理由不丢；
   可直接加到复盘提示的输出格式里（成本：一行模板）。
2. **importance / title bonus 计入打分**：我们的 `score()` 只有 head/body 覆盖，没有"写入时标注的重要性"。
   这条能改善"长主题占优"的老问题，且不需要向量。
3. **按窗口整理 + rules 防抖动**：我们的整理轮是"常驻 ≥90% 触发"，容易在临界点反复整理；
   学他们"空闲收尾整理 + 稳定条目 N 天不重审"更省。

> 引用时注意：`dsh-meow-memory` 与 `dsh-auto-memory` 都是 **MIT**；mneme 也是 MIT。
> 借鉴思路可以，抄代码要保留版权声明。

## 7. 值得抄的（按我们现状排序）


| # | 借鉴 | 来源 | 我们的现状 | 代价 |
|---|---|---|---|---|
| 1 | **去重参考清单**（把"本会话已写过"喂给模型） | mem0 | ✅ 已做（`本会话已写入`） | — |
| 2 | **重复即强化**：同一教训再出现 → patch 原条而不是新增 | mem0 的 linked/merge 思路 | ❌ 没有，导致常驻线性增长 | 小：提示词 + 相似度判定 |
| 3 | **索引全覆盖**（分类摘要列出全部主题） | Letta 的 root-marker 索引 | ❌ 82 篇只列约 20 篇 | 中：需要按类别聚合 |
| 4 | **时间锚定**（观察日期） | mem0 | ✅ 已做 | — |
| 5 | **多路检索 + RRF** | Graphiti | ❌ 只有关键词 | 大：需要向量或 BM25 分量，且实测过调参会伤英文集 |
| 6 | **失效条目归档** | Graphiti 的时间失效 | ❌ 只增不减 | 小：定期搬进 archive 文件 |
| 7 | **检索前改写问句** | Hermes | ❌ 用户原话直接分词 | 中：一次小模型调用，需双数据集对照 |
| 8 | **预取缓存 + 超时兜底** | Hermes | ❌ 每轮现算、无超时 | 小 |
| 9 | **`feedback` 强制写 `Why:` / `How to apply:`** | dsh-auto-memory | ❌ 判据不强制带理由 | 小：模板一行 |
| 10 | **importance / title bonus 计入打分** | dsh-meow-memory | ❌ 只有 head/body 覆盖 | 中：要改评分，需双数据集对照 |
| 11 | **按窗口整理 + 稳定条目 N 天不重审** | dsh-meow-memory | ❌ 常驻 ≥90% 触发，临界点反复整理 | 小 |
| 12 | **已见条目按会话去重注入** | dsh-meow-memory | ✅ 近似（`本会话已写入`） | — |

## 8. 明确不抄的

- **全量摄入**（Graphiti 路线）：我们常驻是"全量注入 + 字符上限"，摄入即成本，必须判断。
- **图数据库**：运维面（服务、迁移、备份）远超收益；我们的载体是可 git diff 的 Markdown。
- **两段式 LLM 抽取**（mem0 早期）：v3 已改回单次调用，说明分段并未带来足够收益。

## 9. 参考链接

- mem0：https://github.com/mem0ai/mem0/blob/main/mem0/memory/main.py ／ `mem0/configs/prompts.py`
- Letta：https://github.com/letta-ai/letta-code/blob/main/src/agent/prompts/letta_local_memfs.md
- Graphiti：https://github.com/getzep/graphiti/blob/main/graphiti_core/search/search_config.py
- LangMem：https://github.com/langchain-ai/langmem/blob/main/src/langmem/knowledge/extraction.py
- Hermes（上游，勿引 fork）：https://github.com/NousResearch/hermes-agent
- dsh-meow-memory：https://github.com/Phant0Meow/dsh-meow-memory （`docs/design-notes.md`）
- mneme：https://github.com/slow-stack/mneme （`docs/COMPARISON.md`）
- dsh-auto-memory：https://github.com/AskTheWay/dsh-auto-memory （`docs/design.md`、`docs/injection-design.md`）
- LongMemEval：https://github.com/xiaowu0162/LongMemEval
- LoCoMo：https://github.com/snap-research/locomo
