# 为什么"工具输出闸门"是独立插件

`dsh-tool-gate` 从 `dsh-persona-kit` 里拆出来，原因不是洁癖，是**职责与开关**：

> 它现在住在一个**独立仓库**里：<https://github.com/TBAOT/dsh-tool-gate>
> （本地 `C:\A\work\优质项目\dsh-tool-gate\`，自己的 `package.json`、自己的测试、自己的版本号与 release）。
> 本仓库不再包含它，也不再一起发版。
>
> 安装：`dsh plugin install "link:C:\A\work\优质项目\dsh-tool-gate"`

| | 记忆插件 | 工具闸门 |
|---|---|---|
| 管什么 | 角色记忆：写入、整理、召回、分层 | 全局上下文成本：工具结果的体积 |
| 作用范围 | 单个角色 | 所有角色、所有工具 |
| 关掉它 | 记忆不再自动写 | 工具输出回到原样 |
| 配置项 | `memoryLimit`、`consolidate`… | `maxChars`、`head`、`tail`、`exclude` |

如果闸门留在记忆插件里：

1. **关掉记忆 = 关掉闸门**（隐式耦合，用户不知道）；
2. 记忆插件回滚一版，全局上下文成本跟着变；
3. `toolGate*` 出现在记忆插件配置里，语义错位；
4. 以后每加一个"通用基建"都往记忆里塞 → 它会变成第二个 Hermes。

## 数据位置也分开了

| 插件 | 数据 |
|---|---|
| dsh-persona-kit | `~/.dsh/personas/<角色>/` |
| dsh-tool-gate | `~/.dsh/tool-gate/log.jsonl`、`outputs/*.txt` |

闸门的原文留档**不进任何角色的记忆目录**——否则清理角色记忆时会把调试证据一起删掉。

## 拆分后的验证

- 记忆插件：345 项测试全绿，`lib/` 里已无 `toolgate` 引用；
- 闸门插件：8 项测试（含"没有 `tools` 事件的宿主也不能抛错"）；
- 两者互不 import：闸门只依赖宿主事件 `tools/post-execute`。
