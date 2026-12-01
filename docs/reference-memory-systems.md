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

## 7. 值得抄的（按我们现状排序）

| # | 借鉴 | 来源 | 我们的现状 | 代价 |
|---|---|---|---|---|
| 1 | **去重参考清单**（把"本会话已写过"喂给模型） | mem0 | ✅ 已做（`本会话已写入`） | — |
| 2 | **重复即强化**：同一教训再出现 → patch 原条而不是新增 | mem0 的 linked/merge 思路 | ❌ 没有，导致常驻线性增长 | 小：提示词 + 相似度判定 |
| 3 | **索引全覆盖**（分类摘要列出全部主题） | Letta 的 root-marker 索引 | ❌ 82 篇只列约 20 篇 | 中：需要按类别聚合 |
| 4 | **时间锚定**（观察日期） | mem0 | ✅ 已做 | — |
| 5 | **多路检索 + RRF** | Graphiti | ❌ 只有关键词 | 大：需要向量或 BM25 分量，且实测过调参会伤英文集 |
| 6 | **失效条目归档** | Graphiti 的时间失效 | ❌ 只增不减 | 小：定期搬进 archive 文件 |

## 8. 明确不抄的

- **全量摄入**（Graphiti 路线）：我们常驻是"全量注入 + 字符上限"，摄入即成本，必须判断。
- **图数据库**：运维面（服务、迁移、备份）远超收益；我们的载体是可 git diff 的 Markdown。
- **两段式 LLM 抽取**（mem0 早期）：v3 已改回单次调用，说明分段并未带来足够收益。

## 9. 参考链接

- mem0：https://github.com/mem0ai/mem0/blob/main/mem0/memory/main.py ／ `mem0/configs/prompts.py`
- Letta：https://github.com/letta-ai/letta-code/blob/main/src/agent/prompts/letta_local_memfs.md
- Graphiti：https://github.com/getzep/graphiti/blob/main/graphiti_core/search/search_config.py
- LangMem：https://github.com/langchain-ai/langmem/blob/main/src/langmem/knowledge/extraction.py
- LongMemEval：https://github.com/xiaowu0162/LongMemEval
- LoCoMo：https://github.com/snap-research/locomo
