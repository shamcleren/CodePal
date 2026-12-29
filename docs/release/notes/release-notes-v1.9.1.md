## CodePal v1.9.1

- **Connect your agent in Settings.** In Agent Integrations, choose one project and connect Codex, Claude Code or Cursor. Reload MCP or restart the client. Other stdio clients can import the copied JSON. The installer includes the MCP server and Companion CLI.
- **Check before dispatching or handing off.** Use `codepal_preflight` to check for active work and dependencies. Use `codepal_handoff` to review recent tasks, status changes and the last wait.
- **Review evidence before signing off.** `codepal_evidence` separates worker reports from observed tool results. Missing evidence stays unknown. All four tools are read-only. Every workspace in a connected client can query the selected project. Note excerpts are opt-in.

[Setup and examples](https://github.com/shamcleren/CodePal/blob/v1.9.1/scripts/owner-mcp/README.md)

### 中文

- **一键接入 Agent。** 在「设置 → Agent 接入」选择项目，连接 Codex、Claude Code 或 Cursor，重新加载 MCP 或重启客户端即可使用。其他 stdio 客户端可复制配置。安装包已内置 MCP 服务和伴侣 CLI。
- **派工前查重，接手时看进展。** 用 `codepal_preflight` 核对在途任务和依赖，用 `codepal_handoff` 查看近期派工、状态变化和上次等待的情况。
- **验收前核对证据。** `codepal_evidence` 分开列出 Agent 回报和本地工具结果，缺少记录时保留未知状态。四个工具均为只读，接入后客户端的所有工作区都能查询所选项目，事项说明摘录默认关闭。
