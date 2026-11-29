# 公开基准：怎么跑、怎么读

## 先划清边界

这里测的是 **检索**，不是端到端答案正确率：

- 给定的问题，能不能把**正确的主题**排到第一（`hit@1`），或排进前 N（`hit@N`）；
- 这一轮注入多少字符（提示词成本）；
- 一次打分的耗时。

端到端的"答案对不对"需要裁判模型和数据集许可，是另一个量级的决定，暂不做。
所以本页数字不能直接和 mem0 / graphiti 论文里的 QA 准确率横比——**口径不同**。

## 数据格式

JSONL，一行一题；`#` 开头的行与空行会被跳过：

```json
{"q":"出现 5xx 应该怎么处理","expect":["deploy-runbook"],"split":"test"}
{"q":"艺术考级对升学有用吗","expect":null,"split":"test"}
```

| 字段 | 含义 |
|---|---|
| `q` | 问题原文（必填，空问题会被跳过并计入坏行） |
| `expect` | 正确的主题 slug；数组表示多个都算对；`null`/省略 = **负例**，不该召回任何主题 |
| `split` | 可选，`tune` / `test`；`--split=` 用来只跑其中一份 |

负例的判据与 `pnpm probe` 一致：没有召回任何主题，**或**最高分低于阈值（默认 0.35，`--threshold=` 可改）。

## 跑

```sh
# 有 TBAOT/dsh-persona-kit 的库
pnpm bench --file=bench.jsonl --persona=验证角色

# 只看留出集、改阈值
pnpm bench --file=bench.jsonl --persona=验证角色 --split=test --threshold=0.4
```

输出每题一行（✓ 命中 / ~ 进前 N / ✗ 未命中），末尾汇总：

```
题数 14｜hit@1 86%（12/14）｜hit@3 86%（12/14）｜平均注入 331 字符｜平均耗时 10.15ms
```

自检：把 `test/probe/questions.json` 转成 JSONL 再跑，`hit@1` 必须与 `pnpm probe` 的数字一致（当前都是 86%）——
不一致说明两条路径的判据被改歪了，先查这个，再谈模型。

## 从公开数据集导入

**首选 LongMemEval**（`xiaowu0162/longmemeval-cleaned`，**MIT**，500 题，覆盖信息抽取/多会话推理/时间推理/知识更新/拒答）。
数据不在 GitHub 仓库里，从 HuggingFace 下载后放到 `bench-data/`（该目录不进版本库）：

| 文件 | 用途 | 直链 |
|---|---|---|
| `longmemeval_s_cleaned.json` | **首选**：小 haystack | https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned/resolve/main/longmemeval_s_cleaned.json?download=true |
| `longmemeval_oracle.json` | 只用证据会话，判断"切分是不是瓶颈" | https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned/resolve/main/longmemeval_oracle.json?download=true |
| `longmemeval_m_cleaned.json` | 大 haystack，后跑 | https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned/resolve/main/longmemeval_m_cleaned.json?download=true |

`pnpm import-bench` 只做机械映射，不猜 slug：

```sh
pnpm import-bench --from=locomo.json --out=bench.jsonl \
  --question-field=question --expect-field=gold --split-field=split
```

### LongMemEval 专用转换器

LongMemEval 的组织方式是"**每题一份 haystack**"，所以每题的语料库是独立的，不能混在一起检索。
`pnpm import-longmemeval` 会：

1. 给每题建一个临时 persona：`bench-data/home-<split>/personas/<qid>/topics/s<index>.md`（一段会话一篇主题）；
2. 输出题集：`expect` = 证据会话 `answer_session_ids` 对应的 slug；`_abs` 结尾的拒答题 `expect: null`；
   每行带 `persona: <qid>`，`pnpm bench` 见到它就只对该题的语料库检索；
3. 打印下一步命令。

```sh
pnpm import-longmemeval --file=bench-data/longmemeval_s_cleaned.json --limit=50
pnpm bench --home=bench-data/home-longmemeval_s_cleaned-json \
           --file=bench-data/longmemeval.jsonl --topN=5
```

`--limit` 先跑 50 题看趋势，再决定是否跑全量（500 题 ≈ 20k 篇主题文件）。

- 输入可以是 JSON 数组或 JSONL；
- `expect` 留空表示负例；
- **答案到 slug 的映射需要你自己做**：公开数据集给的是自由文本答案，而我们要的是主题 slug
  （`ls ~/.dsh/personas/<角色>/topics`）。这一步是判断，不是转换，工具不替你做。

## 已跑通的公开基准：LongMemEval（50 → 60 题）

数据：`xiaowu0162/longmemeval-cleaned` 的 `longmemeval_s_cleaned.json`（**MIT**，264MB）。
每题一份 haystack（约 40–50 段会话），一段会话转成一篇主题；`expect` = 证据会话的 slug。

```sh
pnpm import-longmemeval --file=bench-data/longmemeval_s_cleaned.json --per-type=10
pnpm bench --home=bench-data/home-longmemeval_s_cleaned-json --file=bench-data/longmemeval.jsonl --topN=5
pnpm bench-types        # 按题型汇总
```

**60 题（每题型 10 道）结果**：

| 题型 | 题数 | hit@1 | hit@5 |
|---|---|---|---|
| knowledge-update | 10 | 80% | 90% |
| temporal-reasoning | 10 | 90% | 100% |
| single-session-user | 10 | 50% | 100% |
| single-session-assistant | 10 | 50% | 90% |
| multi-session | 10 | 50% | 90% |
| single-session-preference | 10 | 30% | 80% |
| **合计** | **60** | **58%** | **92%** |

平均注入 **376 字符**，平均耗时 **71.7ms/题**。

**怎么读这个数字**：

- **hit@5 = 92%**：正确答案的会话几乎总在前五名里——主题级召回是够用的；
- **hit@1 = 58%**：精确排第一弱，最差的是 `single-session-preference`（30%）——它问的是"我喜欢什么"，
  措辞与原文差得远，正是纯关键词（CJK 2-gram）最吃亏的地方；
- 数据集是**英文**，我们的分词按 CJK 2-gram 设计，对英文长句只能吃到词形片段。**这个偏差是结论，不是 bug**，
  我没有为了好看去调阈值；
- 口径提醒：这里的 hit 是"取到含答案的那段会话"，**不是**"答对问题"。

## 评分参数扫描（`pnpm tune`）：结论是**不调**

同一套代码，两个数据集同时看——只看一个必然调歪。

| head/body | beta | probe 14 题 | LongMemEval hit@1 | LongMemEval hit@5 |
|---|---|---|---|---|
| **0.7 / 0.3** | **0** | **86%** | **58%** | **92%** |
| 0.7 / 0.3 | 0.3 | 86% | 60% | 87% |
| 0.7 / 0.3 | 0.6 | 86% | 47% | 77% |
| 0.85 / 0.15 | 0 | 93% | 42% | 77% |
| 0.85 / 0.15 | 0.3 | 93% | 42% | 75% |
| 1 / 0 | 0 | 86% | 25% | 30% |

**怎么读**：

- 把权重往 head 挪，中文 probe 涨到 **93%**，但公开集从 58/92 崩到 **42/77**——
  因为英文那批问题的答案就在**正文**里，head 只压摘要等于自断一臂。**这是过拟合的典型形状**；
- 长度归一化（beta>0）在中文上没收益，在英文上把 hit@5 从 92 拉到 87/77——
  长会话里答案往往散在后半段，压缩长正文反而伤它；
- 所以**保持 0.7/0.3、beta 0**。probe 那两题没中，我认了，不用全局参数去换。

这也是 `pnpm bench` 的一个修复：以前 `scoreRow` 不透传评分参数，扫描时这个数据集的列永远是同一个数字。

## 已知受限

- 中文数据集少，跨语言检索会更差；
- 没有答案级评测，所以"检索对了但回答错"这类问题测不出来；
- 公开数据集（LoCoMo 等）的许可与体积需要你自己确认，仓库不内置任何数据集内容。
