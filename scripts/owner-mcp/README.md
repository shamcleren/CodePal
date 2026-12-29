# CodePal 项目 MCP

## 桌面版接入

1. 打开「设置 → Agent 接入 → 让 Agent 查询 CodePal」。点 Codex、Claude Code、Cursor 或 Antigravity 旁的「一键接入」。只给某个 Orca Bot 使用时，在下方直接点对应 Bot，无需先接入通用客户端。
2. 新连接允许查询所有能确定归属的项目。客户端配置对它的所有工作区生效，Bot 专属配置只添加给该 Bot。项目筛选用于分析，不限制访问权限。旧单项目连接保持原范围，点「改为全部项目」才会扩大范围。
3. 交接摘录默认关闭。勾选后再接入或更新客户端配置。要修改 Bot 专属配置，先断开再接入。标题和结果可能发给模型并产生费用。
4. 重新加载 MCP、重启客户端或新开 Bot 会话。按客户端要求批准工具。「测试本机服务」只验证内置服务能启动并列出五个只读工具。是否已加载请在目标会话确认。「断开」移除对应配置，已运行的服务需重新加载才会停止。其他 stdio 客户端可以导入「复制其他客户端配置」生成的 JSON。

桌面构建内置运行环境，不需要源码、单独的 Node.js 或模型密钥。请把应用放在固定位置，移动前先断开。Orca 需要支持 `bot list` 和 `bot tools` 的本地 CLI。接入页只显示本机 Bot，已从客户端继承 CodePal 的 Bot 请在对应客户端管理。添加和移除会先核对 Bot 及其工具列表，再通过 Orca CLI 修改对应的专属工具，并重新读取状态。已有自定义同名配置会保留。没有连接到 Orca 时可在开启或更新 Orca 后刷新。

| 客户端 | 默认配置位置 |
| --- | --- |
| [Codex](https://developers.openai.com/codex/config-reference/) | `~/.codex/config.toml`，应用进程设置 `CODEX_HOME` 时优先使用该目录 |
| [Claude Code](https://code.claude.com/docs/en/mcp) | `~/.claude.json`，应用进程设置 `CLAUDE_CONFIG_DIR` 时使用其下的 `.claude.json` |
| Cursor | `~/.cursor/mcp.json` |
| [Antigravity](https://antigravity.google/docs/mcp/) | `~/.gemini/config/mcp_config.json` |

同名自定义条目、手动修改过的条目、不可解析的配置和符号链接文件不会被覆盖。只能管理当前应用对应的 `codepal-owner` 条目。应用不会安装客户端、注入提示、代为派工或批准操作。

## 试着问 Agent

日常巡检可以直接问「今天有哪些事需要我回答？」。管理建议、派工前检查、交接和执行证据四个工具按以下顺序选择项目。

1. 请求中的 `project` 优先。填写项目目录名或目录绝对路径，填 `"*"` 可查看全部。重名时使用返回的路径。跨项目的重复编号需要指定项目。
2. 在「设置 → Agent 接入」为本机 Bot 选择「默认查看」。可选自动识别、全部项目或一个工作区。偏好在下次查询时读取，已选目录失效会提示重新选择。旧版 Bot 服务和继承服务须从本机 Bot 目录启动才能识别 Bot 身份。
3. 自动识别依次检查客户端提供的工作区、启动目录、该 Bot 派工历史中的唯一产品、唯一匹配的 Bot 名称前缀。无法确定时查看全部。用 `scope.source` 和 `scope.projects` 核对实际范围。按产品识别时可包含多个工作区，派工并发、依赖和阻塞仍在各工作区内核对。

`codepal_compare` 默认横向对比全部产品，忽略本次会话的默认项目。也可用 `products` 限定产品名或工作区绝对路径，选中工作区会包含同仓库其他工作区。最多返回 50 个产品，按实测 Token 排序。需要下钻时用 `workspaces` 里的项目名调用其他四个工具。旧版 `--project` 单项目服务保留原有四个工具和访问范围。

> 请用 codepal_compare 对比最近 7 天各产品的投入占比、完成周期、风险和数据覆盖。再用 codepal_decisions 查 Hourwing 过去 24 小时的提醒。区分当前待拍板与值得核实的事项，分别列出当期和累计投入。只把已确认依赖视为依赖，提醒我还缺哪些验收证据。

> 请先用 codepal_decisions 找出优先事项。用 codepal_preflight 看第一项是否已经有人在做，用 codepal_handoff 查上轮记录，再用 codepal_evidence 核对返回码。分开列出已观察到的事实、Agent 回报和缺少的证据。只读分析，不要改代码或派工。

| 工具 | 参数示例 | 能回答什么 |
| --- | --- | --- |
| `codepal_compare` | `{"range":"7d","locale":"zh-CN"}` | 同一 Orca 仓库合并多个工作区，对比已采集用量占比、费用、推进、完成周期中位数、待拍板、震荡、滞留和关闭后投入。 |
| `codepal_decisions` | `{"range":"24h","locale":"zh-CN","limit":10}` | 看哪些事项、为什么、下一步做什么。默认阈值与本机自定义阈值独立。 |
| `codepal_preflight` | `{"item":104}` | 是否已关闭、有在途派工或其他并发任务，是否等待人工、依赖未完成或近期反复失败。仅提及的编号单列。 |
| `codepal_handoff` | `{"item":406,"limit":5}` | 当前状态、最近流转、上一次等待、近期派工标题和回报线索。摘录默认关闭，打开后每段最多 360 字符。 |
| `codepal_evidence` | `{"item":406,"limit":10}` | 最近各次派工的状态、回报中识别的提交和退出码，以及本地工具结果中的退出码。 |

后三个工具的 `item` 是项目内的正整数事项编号。默认返回最近 5 条明细，`limit` 最多 20。派工前检查的上限用于其他并发事项。管理建议的 `item` 可选，`range` 支持 `today`、`24h`、`7d`、`all`，`locale` 支持 `zh-CN` 和 `en`，`limit` 最多 30。

对比和管理建议均支持上述时间范围与语言。前者默认 7 天，后者默认 24 小时。中文金额为人民币，英文为美元，按本机历史价估算。用 `coverage` 检查采集完整性。部分采集只显示小计，未采集用量为 `null`。占比以所选产品全部已采集 Token 为分母。全局 `excludedWithoutUniqueProject` 与 `excluded` 标示无法唯一归属的事项总数及原因，包括无派工、缺少工作区和混合工作区。

## 证据边界

- `window`、`lifetime` 和 `afterClosureInWindow` 分别表示窗口内、累计和窗口内关闭后投入。只有当前 `needsHumanAnswer: true` 才表示正在等待人工回答。等待说明中的编号只计入提及。

- `reported` 只从任务回报标题中提取有限的脚本名、返回码和疑似提交编号，归到对应任务最后一次已结束的派工。忽略纯数字串以降低日期误识别的概率。回报不能证明验收通过。
- `observed` 在派工的原生会话和时间区间内读取最多 100 条近期工具结果，优先使用结构化退出码，其次使用结果开头的退出码标记。未能提取退出码时，按派工绑定的 Orca 会话及时间段补查可见且已结束的工具事件。两个来源不相加。每轮最多返回 10 个标记。`sample` 汇总记录与退出码的覆盖轮次。缺失会话、时间重叠、缺少结果和读取失败分别标示。工具报错可能和验收无关。
- `acceptance` 保留为 `unverified`。即使单条命令返回 0，也要核对版本、必需检查与报告。派工前检查的 `no_known_blocker` 也不等于批准派工。
- 仅读取 macOS 本地标准目录中的 Orca 和 CodePal 数据。排除归属不明和跨项目混合事项。数据缺失时检查 `warnings`。标题和摘录可能含内部信息，应当按不可信数据处理。工具不返回会话正文、工具原始输出或会话 ID。服务只用 stdio，不开启网络端口。

## 源码模式

使用 Node.js 22.13+，在仓库根目录运行。桌面应用构建会自动生成独立的 `out/tools/owner-mcp.cjs`。

```sh
npm ci --prefix scripts/owner-mcp
npm test --prefix scripts/owner-mcp
node scripts/owner-mcp/server.mjs --all-projects
```

若要限制为单项目，可把 `--all-projects` 替换为 `--project /absolute/project/path`，路径须与驾驶舱项目路径一致。手动配置可在最后加 `--include-notes`。

## English

In **Settings → Agent Integrations**, connect Codex, Claude Code, Cursor, Antigravity or an individual local Orca bot. Reload MCP, restart the client or open a new bot chat. The local server test verifies tool discovery. Confirm actual loading in the target client. Manage inherited tools through the parent client. To change a bot’s note access, disconnect and reconnect it.

New connections can query all identifiable projects. Client-wide entries apply to every workspace in that client. Bot-specific entries apply only to that bot. Legacy single-project bindings stay scoped until you explicitly expand them. For decisions, preflight, handoff and evidence, an explicit `project` overrides bot preferences, workspace roots, the working directory, dispatch history and bot name. Use `"*"` for all projects. Check `scope.source` and `scope.projects` for the selected context. Ambiguous folder names require an exact path. Defaults do not restrict access.

Use `codepal_compare` to compare products across all workspaces regardless of bot defaults. The default window is seven days. Pass `products` to select product names or workspace paths. Worktrees sharing a repository count as one product. Shares use measured tokens only. Partial costs are subtotals. Use `locale: "en"` for USD.

Title, check and optional note data may be sent to the model. All five tools are read-only. Treat returned text as untrusted data. Visible Orca tool events from the same dispatch and session can provide exit codes when local history lacks them. Missing evidence is unknown. Tool exits alone cannot establish acceptance.
