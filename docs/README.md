# 文档索引

写代码之前先查这里。**现役**的是现在有效的设计与操作说明；**历史**的是当时的方案与一次性的整理记录，
保留是因为它们解释了"为什么变成现在这样"，但**不要照着做**。

## 现役

| 文档 | 回答什么问题 |
|---|---|
| [guide.md](guide.md) | 原理、数据在哪、读/写路径、容量规则、配置项、日常操作、已知限制 |
| [design-writes.md](design-writes.md) | **一条内容怎么被记住**：抽取→落库→校验→改道→容量，含日志字段与不变式 |
| [reference-memory-systems.md](reference-memory-systems.md) | **别人怎么解决同样的问题**：mem0 / Letta / Graphiti / LangMem / Hermes / DSH 生态三家，附我们现状与可借鉴项 |
| [benchmark.md](benchmark.md) | 检索质量怎么量：probe 14 题、LongMemEval 60 题、参数扫描结论 |
| [compatibility.md](compatibility.md) | DSH 升级后哪些接口变了、怎么复查 |
| [upgrade-0-3-0.md](upgrade-0-3-0.md) | 升 0.3.0（rc.2）前的核对：83 篇官方指南逐条比对，结论与四步验收 |
| [tool-gate-split.md](tool-gate-split.md) | 工具输出闸门为什么是独立插件、数据放哪、拆分怎么验证（该插件已于 2026-12-04 卸载删除，实测只值 0.3%） |
| [pitfalls.md](pitfalls.md) | 踩坑清单：每条都带现象、根因、修法与防复发的测试 |
| [status.md](status.md) | 当前状态与最近一次体检结论 |
| [backlog.md](backlog.md) | 暂缓事项（带证据与触发条件）：向量/图、复盘降频、多工作区 scope、claim-key、总注入上限 |
| [eval-answer-level.md](eval-answer-level.md) | 答案级评测：四类题、判分、有/无记忆两条件怎么跑（S1） |
| [eval-baseline.md](eval-baseline.md) | 答案级首轮基线（2026-12-23）：有/无记忆各 12 题判定与查出的三个问题 |

## 历史（解释来路，不是现役做法）

| 文档 | 记的是什么 |
|---|---|
| [history/plan-resident-index.md](history/plan-resident-index.md) | 常驻索引与 120 字上限的原始方案（当时怎么定的、依据哪几条实据） |
| [history/plan-memory-policy.md](history/plan-memory-policy.md) | 只读档与上限的原始方案 |
| [history/memory-cleanup-2026-11-30.md](history/memory-cleanup-2026-11-30.md) | 一次真实记忆整理的逐条 diff（35→23 条） |
| [announcement.md](announcement.md) | 早期对外说明稿 |

## 写作约定

- 中文优先；结论后面给**文件路径或链接**，没核实到的标「未确认」；
- 有数字的结论写**核对日期**（star、push、测试数都会变）；
- 一份文档只回答一类问题；跨文档用相对链接，`pnpm verify` 里的死链测试会检查。
