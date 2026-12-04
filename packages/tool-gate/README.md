# dsh-tool-gate

把**大而一次性**的工具输出挡在模型上下文之外：头 + 尾 + 一句说明，原文落盘可查回。

默认 **只度量不压缩**（`maxChars: 0`），先看能省多少，再决定是否打开。

## 为什么是独立插件

它约束的是**所有角色、所有工具**的上下文成本，与记忆无关：

- 关掉记忆插件时，它应该继续工作；
- 关掉它时，记忆插件不受影响；
- 两个插件的配置不混在一起（记忆插件的 config 里不该出现 `toolGate*`）。

## 它解决的问题（实测）

单个长会话里，工具结果是上下文成本的主要来源：

| 事实 | 数字 |
|---|---|
| 一次会话的工具结果 | 4319 条 / 3.10M 字符 |
| 其中 < 1K 的 | 3672 条（85%，不用管） |
| 其中 > 4K 的 | 109 条（2.5%），占大头 |
| 一条大输出进历史后 | 之后每一步都重发 |

按「>8000 字 → 头 3000 + 尾 1500 + 说明」模拟：**压 38 条、省 22% 的工具文本**。

## 配置

```yaml
- insert:
    - id: "tool-gate"
      name: "dsh-tool-gate"
      config:
        maxChars: 0     # 0 = 只度量；8000 = 真压缩
        head: 3000
        tail: 1500
        exclude: ["memory", "memory_lookup", "skill", "ask_user_question"]
```

## 安全边界

- **报错输出永不压缩**（`TypeError` / `Traceback` / `exit code: 1` / `✖` / `FAIL`）；
- **原文先落盘**，落盘失败就放弃压缩——宁可多花 token，不丢数据；
- `block` 决策与失败结果原样放行；
- 闸门自身异常只 warn，绝不阻断工具调用。

## 数据在哪

```
~/.dsh/tool-gate/log.jsonl        每次压缩/度量的记录
~/.dsh/tool-gate/outputs/*.txt    被压缩的原文
```

查看统计：

```powershell
node bin/stats.mjs
```

## 安装（本机 link）

```powershell
dsh plugin install "link:C:\A\work\优质项目\dsh-persona-kit\packages\tool-gate"
```
