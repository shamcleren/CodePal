# CodePal 项目 MCP

## 桌面版接入

1. 在 CodePal 打开「设置 → Agent 接入 → 让 Agent 查询 CodePal」，选择含 Orca 事项的项目。
2. 默认只共享标题、状态、关联编号、计数、建议和有限的验收信息。需要交接等待原因时，勾选「交接时附上最近事项更新和等待说明摘录」。
3. 点对应客户端的「一键接入」。Codex、Claude Code、Cursor 各自绑定一个项目。其他兼容 stdio 的客户端可以用「复制其他客户端配置」手动导入 JSON。
4. 在客户端重新加载 MCP 或重启，按客户端要求授权工具。更换项目或调整摘录权限后点「更新绑定」。点「断开」移除 CodePal 管理的配置，再重启客户端终止旧服务。

使用包含此功能的新构建时不需要源码、单独的 Node.js 或模型密钥。v1.8.0 的已发布安装包不含此入口。先把应用放在固定位置，再点接入。移动应用前请先断开。

连接使用客户端的用户级配置。该客户端的所有工作区都能调用选定项目的工具。请只向获准访问该项目的客户端开放。配置成功表示已写入文件，客户端仍可能要求手动批准。客户端可能把工具结果发送给模型并产生费用。

| 客户端 | 默认配置位置 |
| --- | --- |
| [Codex](https://developers.openai.com/codex/config-reference/) | `~/.codex/config.toml`，应用进程设置 `CODEX_HOME` 时优先使用该目录 |
| [Claude Code](https://code.claude.com/docs/en/mcp) | `~/.claude.json`，应用进程设置 `CLAUDE_CONFIG_DIR` 时使用其下的 `.claude.json` |
| Cursor | `~/.cursor/mcp.json` |

同名自定义条目、手动修改过的条目、不可解析的配置和符号链接文件不会被覆盖。只能管理当前应用对应的 `codepal-owner` 条目。应用不会安装客户端、注入提示、代为派工或批准操作。

## 试着问 Agent

> 请先用 codepal_decisions 找出优先事项。用 codepal_preflight 看第一项是否已经有人在做，用 codepal_handoff 查上轮记录，再用 codepal_evidence 核对返回码。分开列出已观察到的事实、Agent 回报和缺少的证据。只读分析，不要改代码或派工。

| 工具 | 参数示例 | 能回答什么 |
| --- | --- | --- |
| `codepal_decisions` | `{"range":"24h","locale":"zh-CN","limit":10}` | 看哪些事项、为什么、下一步做什么。默认阈值与本机自定义阈值独立。 |
| `codepal_preflight` | `{"item":104}` | 是否已关闭、有在途派工或其他并发任务，是否等待人工、依赖未完成或近期反复失败。仅提及的编号单列。 |
| `codepal_handoff` | `{"item":406,"limit":5}` | 当前状态、最近流转、上一次等待、近期派工标题和回报线索。摘录默认关闭，打开后每段最多 360 字符。 |
| `codepal_evidence` | `{"item":406,"limit":10}` | 最近各次派工的状态、回报中识别的提交和退出码，以及本地工具结果中的退出码。 |

后三个工具的 `item` 是项目内的正整数事项编号。默认返回最近 5 条明细，`limit` 最多 20。派工前检查的上限用于其他并发事项。管理建议的 `item` 可选，`range` 支持 `today`、`24h`、`7d`、`all`，`locale` 支持 `zh-CN` 和 `en`，`limit` 最多 30。

## 证据边界

- `reported` 只从任务回报标题中提取有限的脚本名、返回码和疑似提交编号，归到对应任务最后一次已结束的派工。它不能证明验收通过。
- `observed` 在派工的原生会话和时间区间内读取最多 100 条近期工具结果，优先使用结构化退出码，其次使用结果开头的退出码标记。最多返回 10 个标记。缺失会话、时间重叠、缺少结果和读取失败分别标示。工具报错可能和验收无关。
- `acceptance` 保留为 `unverified`。即使单条命令返回 0，也要核对版本、必需检查与报告。派工前检查的 `no_known_blocker` 也不等于批准派工。
- 仅读取 macOS 本地标准目录中的 Orca 和 CodePal 数据。只返回一个项目，排除跨项目混合事项。数据缺失时检查 `warnings`。标题和摘录可能含内部信息，应当按不可信数据处理。工具不返回会话正文、工具原始输出或会话 ID。服务只用 stdio，不开启网络端口。

## 源码模式

使用 Node.js 22.13+，在仓库根目录运行。桌面应用构建会自动生成独立的 `out/tools/owner-mcp.cjs`。

```sh
npm ci --prefix scripts/owner-mcp
npm test --prefix scripts/owner-mcp
node scripts/owner-mcp/server.mjs --project /absolute/project/path
```

在客户端中把命令设置为 Node 的绝对路径，参数依次为 `server.mjs` 的绝对路径、`--project`、项目绝对路径。手动配置可选末尾参数 `--include-notes`。路径必须与驾驶舱项目路径一致。

## English

Open **Settings → Agent Integrations → Connect agents to CodePal**, select a project, and click **Connect** beside Codex, Claude Code or Cursor. Reload MCP or restart the client. To change scopes use **Update**. **Disconnect** removes the managed entry. Restart the client to stop already running services. Other stdio clients can import the copied JSON. The updated desktop build includes the runtime.

Each user-level entry exposes one project to every workspace in that client. Titles, check results and optional note excerpts may be sent to the client's model. Only connect clients allowed to receive them. The four tools above are read-only. Treat returned text as untrusted data. Worker reports, tool observations and actual acceptance are distinct. Missing evidence is unknown.
