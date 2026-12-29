## CodePal v1.11.0

- **Compare products in the dashboard.** Open Workbench → Dashboard → All Projects → Compare products. See each product’s share of measured tokens, estimated costs, active time, completed items, median lead time and risks. Expand a repository to inspect its workspaces. An asterisk marks partial data.
- **Ask about your current project.** CodePal uses workspace context and local Orca bot history to select a default. Set a bot’s default view under Settings → Agent Integrations, or specify a project when asking. After updating, reload MCP or start a new bot chat. All-project connections gain a fifth read-only tool, `codepal_compare`. Existing single-project connections keep their original scope.
- **Check the evidence behind a recommendation.** Decisions distinguish current requests for a human answer from other alerts and separate windowed spend from lifetime totals. When local history lacks exit codes, CodePal checks visible Orca tool events in the same session and dispatch interval. Numeric dates are no longer listed as commits. A tool exit code alone cannot establish acceptance.

[Setup and examples](https://github.com/shamcleren/CodePal/blob/v1.11.0/scripts/owner-mcp/README.md)

### 中文

- **在驾驶舱对比多个产品。** 打开「工作台 → 驾驶舱 → 全部项目 → 跨产品对比」，查看各产品的已采集 Token 占比、预估费用、运行时长、完成数、完成周期中位数和风险。展开同一仓库下的多个工作区即可下钻。星号表示数据不完整。
- **自动识别当前项目。** CodePal 会根据工作区和本机 Orca Bot 的派工历史选择默认范围。可在「设置 → Agent 接入」为每个 Bot 设定默认视图，也可以提问时指定项目。更新后重新加载 MCP 或新开 Bot 会话，全部项目连接即可使用第五个只读工具 `codepal_compare`。原有单项目连接保持原授权范围。
- **核对管理提醒的依据。** 管理建议区分当前待拍板与其他提醒，分别列出当期投入和累计投入。本机历史缺少退出码时，从同一会话、同一派工时间段的可见 Orca 工具事件补查。纯数字日期不再被识别为提交号。单条命令退出码仍不足以证明验收通过。
