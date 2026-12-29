# 隐私与数据边界说明

CodePal 是一个本地优先、监控优先的 macOS 桌面应用。它会读取本机会话状态、活动日志、订阅额度信号和只读 Git 元信息，把多个编码 Agent 的状态汇总到一个面板里。

这份文档说明三件事：CodePal 会读取什么、不会做什么、以及哪些功能会访问网络。

## CodePal 会读取什么

当对应集成或功能启用时，CodePal 可能读取以下本地来源：

- **工作台的驾驶舱**是默认视图，在打开工作台、切回驾驶舱或手动刷新时只读访问本机 Orca 应用支持目录下的 `bot-items.sqlite`、`orchestration.db` 和 `agent-session-domain.db`，提取事项、流转、等待说明、最新事项更新摘录、待答问题、派工标题和元数据、轮次时间和原生会话标识，与 CodePal 本地用量关联。阈值与每项最近一次决策（事项 ID、选项、时间）单独保存在渲染器本地存储中，清空会话历史不影响这些设置，决策可在详情撤销。该页面不会写入 Orca、联系 Agent 或发送网络请求。
- **[项目 MCP](../../scripts/owner-mcp/README.md)** 默认关闭。点击接入、更新或断开时，应用修改所选客户端的用户级 CodePal 条目，或通过本机 Orca CLI 管理单个 Bot 的专属工具。新接入的客户端所有工作区或所选 Bot 可查询全部可识别项目。自动识别使用客户端工作区、当前目录、本地 Bot 身份及派工历史。每个 Bot 的默认项目保存在 Application Support 下的 `CodePal/mcp-defaults`。默认视图不限制访问权限，跨产品查询可汇总所有归属明确的项目。已有单项目配置需显式更新才扩大范围。执行证据可从同会话、同派工时间段的可见 Orca 工具事件中提取退出码。工具返回标题、状态、建议、关联编号、近期执行和回报中提取的验证线索，不返回聊天正文、完整回报或工具输出。交接可单独开启事项更新和等待说明摘录。标题和摘录可能包含敏感信息。客户端可能发送给模型并产生费用。断开后需重新加载客户端以停止旧服务。
- **本地会话与对话日志**：
  - Claude Code：`~/.claude/projects/**/*.jsonl`（以及配置后的 `statusLine` 快照）
  - Codex：`~/.codex/sessions/**/*.jsonl`（如存在本机 `~/.config/magpie/usage.jsonl` 则用于补齐零用量记录）
  - Cursor：本机 Hook 事件及对应会话记录
  - Antigravity：官方 Hook 状态事件、`~/.gemini/antigravity{,-cli}/brain/<conversation>/.system_generated/logs/transcript.jsonl`（会话时间线）以及 `~/.gemini/antigravity{,-cli}/conversations/*.db`（Token 用量）
  - CodeBuddy 与 JetBrains（GoLand / PyCharm）：`~/.codebuddy/projects/**/*.jsonl`、Hook 事件及共享的 CodeBuddy JetBrains 插件日志（`~/.gongfeng-copilot/gongfeng-chat-agent/log/chat-agent.log`）
  - OpenCode 与 Gemini CLI：`~/.local/share/opencode/storage` 与 `~/.gemini/tmp`（会话检查点文件）
- **本地集成与环境配置**：
  - Hook 配置文件，如 `~/.cursor/hooks.json`、`~/.codebuddy/settings.json`、`~/.codex/config.toml`、`~/.claude/settings.json` 以及 CodePal 自己的 `settings.yaml`
  - **Agent 环境与 MCP 只读审计**：仅扫描本地 MCP Server 名称、传输类型和去重计数，**绝不读取或展示环境变量密钥、API Key、Token、Cookie 或认证请求头**
- **只读 Git 上下文**：
  - 对已知会话项目目录执行轻量无锁 Git 查询（`GIT_OPTIONAL_LOCKS=0`），用于显示分支 / Worktree 状态、工作区脏状态与每日 Commit/Diff 统计
- **官方 CLI 订阅额度摘要**：
  - 由已安装的厂商官方 CLI（`codex`、`cursor-agent`、`agy`）和 Claude Code `statusLine` 返回的额度窗口
- **可选本地 OTLP 遥测（默认关闭）**：
  - 仅在 **设置 → 高级** 中手动开启后，才会在回环地址 `127.0.0.1:43180` 监听本机 OTLP/HTTP JSON 遥测数据

上述上游会话日志可能包含提示词、工具调用、文件路径和模型输出，请将其视作敏感的本地开发数据。

## CodePal 不会做什么

CodePal 绝不会：

- 启动本地 HTTP 请求代理或拦截模型推理流量（Provider Gateway 已在 v1.3.19+ 退役）
- 拦截原生工具审批弹窗，或向非托管原生会话注入自由文本
- 扫描你的整个文件系统，或读取常规浏览器 profile 中的任意 Cookie
- 将提示词、对话记录、凭据或仓库代码上传到 CodePal 云端
- 收集匿名产品遥测或运行远端分析管线

## 网络访问边界

打开会话看板仅处理本机活动。以下功能可能发生联网：

- **应用更新**：访问 GitHub Releases 检查并下载经 Apple 签名的 macOS 更新包。
- **模型价格同步**：拉取配置的模型价格清单，默认为 `https://shamcleren.github.io/CodePal/model-pricing.json`。
- **订阅额度刷新**：
  - **Codex**：通过官方 Codex CLI 查询 `account/rateLimits/read`，固定项按配置周期（默认 5 分钟）刷新。[Codex App Server](https://developers.openai.com/codex/app-server/)
  - **Antigravity**：通过官方 Antigravity CLI 内置只读 `/usage` 查询，不发模型请求，也不读取或转交 Google 凭据。[Antigravity CLI 文档](https://antigravity.google/docs/cli/reference/)
  - **Cursor**：在专用本地目录调用官方 `cursor-agent` 内置 `/usage` 界面；成功读数按统一自动刷新间隔复用（默认 5 分钟，可选 5 / 10 / 15 / 30 / 60 分钟；同账号/团队刷新失败时最多保留上次读数 1 小时，且不超过重置日）。[Cursor 工作人员回复](https://forum.cursor.com/t/is-a-local-script-that-reads-my-own-usage-from-the-clis-usage-screen-ok-under-the-terms/178652/4) · [Cursor 服务条款](https://cursor.com/terms-of-service)
  - **Claude Code 与 CodeBuddy**：`statusLine` 快照和 Hook 事件均为纯本地观测输入。[Claude 状态栏](https://code.claude.com/docs/en/statusline) · [CodeBuddy Hooks](https://www.codebuddy.ai/docs/zh/cli/hooks-guide)
- **可选的 OTLP 追踪导出**与本地接收端互相独立。导出默认关闭。配置并开启后，CodePal 可能向指定服务发送会话元信息、提示词、助手回复、工具输入输出和子任务内容。连接测试也会访问该地址。密钥脱敏默认关闭，开启后按规则匹配，仍可能遗漏敏感信息。启用前请确认接收方和数据保留方式。

## 本地存储

CodePal 将设置、额度固定偏好、更新状态和可选 SQLite 历史库存放在 Electron 应用数据目录：

- `~/Library/Application Support/CodePal/settings.yaml`（如存在早期版本的 `~/Library/Application Support/codepal/` 也会兼容）
- `~/Library/Application Support/CodePal/history.sqlite`（归一化会话、时间线、FTS5 全文索引、Token 用量、30 天额度采样与模型定价历史）

该 SQLite 数据库不会取代上游工具的原始日志；详细会话默认保留 30 天，Token 分析默认永久保留，所有清理操作都在 **设置 → 高级** 中由用户显式触发。

## 敏感数据与脱敏说明

- 上游日志和本地历史库在保留窗口内可能包含提示词、代码片段和本地文件路径。
- 交接包和工作回顾可过滤部分疑似密钥。摘要与剪贴板内容仍可能包含路径、提示词或代码，请在分享前核对。
- 「复制诊断信息」仅输出监听与接入状态摘要，不包含 Cookie 或对话正文，但对外分享前仍建议自行复核。

## 如何删除 CodePal 本地数据

如果你想彻底清除 CodePal 管理的所有本地状态：

1. 退出 CodePal。
2. 删除 `~/Library/Application Support/CodePal/`（如存在早期目录 `~/Library/Application Support/codepal/` 一并删除）。
3. 如不再需要接入，可在卸载前通过 **设置 → Agent 接入** 中的一键「还原」恢复上游配置文件，或手动移除对应 Hook 配置。

清空应用内持久化历史或删除 CodePal 数据目录，不会删除各编码 Agent 自己生成的原始日志。
