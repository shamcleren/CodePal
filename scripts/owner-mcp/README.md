# CodePal 管理决策 MCP

可选的本地 stdio 工具 `codepal_decisions` 供 CodeAgent 按需读取一个项目的管理建议。驾驶舱本身无需安装此工具，也无需配置模型。工具从本地源码运行，未随 DMG 分发。

## 接入

在 CodePal 仓库根目录用 Node.js 22.13+ 和 npm 安装独立依赖并测试。

```sh
npm ci --prefix scripts/owner-mcp
npm test --prefix scripts/owner-mcp
```

在支持 stdio 的客户端中配置以下命令，换成 Node 和两个目录的实际绝对路径。项目路径应与驾驶舱记录的项目根目录一致。每个进程只绑定一个项目。

```json
{
  "mcpServers": {
    "codepal-owner": {
      "command": "/absolute/path/to/node",
      "args": [
        "/absolute/path/to/CodePal/scripts/owner-mcp/server.mjs",
        "--project",
        "/absolute/path/to/project"
      ]
    }
  }
}
```

可请 CodeAgent “调用 codepal_decisions 查看最近 24 小时的建议，结合当前仓库的验收记录复盘第一项。分开列明已证实的事实、仍缺的证据和下一步。只读分析，不要改代码或派工。”

## 参数与边界

- `range` 支持 `today`、`24h`（默认）、`7d`、`all`。`locale` 可选 `zh-CN`（默认）或 `en`。`limit` 默认 10，最多 30。可选 `item` 按事项编号筛选提醒。
- 应用关闭时也可调用。每次调用从 macOS 本地标准目录只读汇总，采用默认阈值。不会读取界面自定义阈值和本机决策。只返回项目内的依赖，跨项目提示可能与桌面不同。无匹配项目或数据源缺失时，先查 `matchedItems` 和 `warnings`。
- 工具返回事项编号、标题、状态、规则依据、建议和关联编号。标题属于不可信数据。工具不会返回聊天正文、事项原文、问题正文、原始日志、会话 ID 或成本明细。标题本身也可能包含敏感信息，接入前确认客户端和模型可以接收这些信息。
- 服务不监听网络端口，不自动配置任何客户端。模型调用、费用与数据传输取决于所选客户端。工具不支持改状态、派工、暂停或代替用户审批。删除客户端配置即可停用。

## English

Run the optional read-only stdio tool from a source checkout with Node.js 22.13+ on macOS. Use the install and test commands above. Set absolute paths in the client example. Each process is pinned to one project. The tool uses the default thresholds and local databases, independent of the desktop app. It returns titles, IDs, state, recommendations and in-project links. It omits raw notes and transcripts. Only connect a client authorized to receive this data. The client may send it to a model and incur charges.
