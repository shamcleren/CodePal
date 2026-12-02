# 隐私与数据边界说明

CodePal 是一个本地优先、监控优先的桌面应用。它会读取本机会话状态、活动和配额相关信号，把多个 agent 工作流汇总到一个面板里。

这份文档只说明三件事：

- CodePal 会读取什么
- CodePal 默认不会读取什么
- 什么数据会离开你的机器

## CodePal 会读取什么

当对应集成启用时，CodePal 可能读取这些本地来源：

- 本地 session / transcript 日志，例如 `~/.codex/sessions/`、`~/.claude/projects/`、`~/.codebuddy/projects/`
- 本地集成配置文件，例如 `~/.cursor/hooks.json`、`~/.codebuddy/settings.json`、`~/.codex/config.toml`，以及 CodePal 自己的 `settings.yaml`
- Agent 发送的用量事件、状态栏快照，以及官方 CLI 返回的额度摘要

这些上游 session 日志里可能包含 prompt、tool call、文件路径和 assistant 输出。请把这些源文件当作敏感的本地开发数据看待。

## CodePal 默认不会读取什么

CodePal 默认不会：

- 扫描你的整个文件系统
- 读取你平时浏览器 profile 里的任意 cookies
- 把 prompt 或 transcript 正文上传到 CodePal 自己的云端
- 上传仓库内容做遥测
- 在当前 monitoring-first 基线下向上游 agent 注入自由文本消息

## 网络访问边界

会话看板在本机处理活动记录。以下功能可能联网。

- 应用更新访问 GitHub Releases。模型价格同步读取配置的价格表地址，默认为本项目的 GitHub Pages。
- 打开额度页时，Codex 官方 CLI 处理 `account/rateLimits/read`，兼容的 Antigravity 官方 CLI 处理内置 `/usage`。这两家的固定项约每五分钟刷新，认证由各自 CLI 处理。[Codex App Server](https://developers.openai.com/codex/app-server/) · [Antigravity CLI 文档](https://antigravity.google/docs/cli/reference)
- 打开额度页或固定 Cursor 分项时，CodePal 在专用本地目录打开官方 CLI 的 `/usage`。登录和与 Cursor 的通信由 CLI 处理。成功读数共用 30 分钟。如果刷新失败，且 CLI 确认仍是同一账号和团队，CodePal 会标记上次读数，最多显示到读取后一小时或额度重置日，以较早者为准。读数和用于比对账号的标识只保存在内存。Cursor 编辑器关闭、没有会话 Hook 时也能查询。[Cursor 工作人员对这种用法的回复](https://forum.cursor.com/t/is-a-local-script-that-reads-my-own-usage-from-the-clis-usage-screen-ok-under-the-terms/178652/4) · [Cursor 服务条款](https://cursor.com/terms-of-service)
- Claude Code 状态栏和 CodeBuddy Hooks 提供本地观测数据。分析页累计已记录的 Token，账号剩余额度以供应商为准。[Claude 状态栏](https://code.claude.com/docs/en/statusline) · [CodeBuddy Hooks](https://www.codebuddy.ai/docs/zh/cli/hooks-guide)

CodePal 当前没有内置匿名遥测，也没有自己的远端分析管线。

## 本地存储

CodePal 的 Electron 应用数据目录存放设置、额度固定项、更新状态和可选的 SQLite 历史库。

CodePal 自己的设置文件路径是：

- `~/Library/Application Support/codepal/settings.yaml`

当启用本地历史持久化时，CodePal 还会写入：

- `~/Library/Application Support/codepal/history.sqlite`

这个 SQLite 文件里保存的是 CodePal 归一化后的 session activity 历史，以及一小部分用于排查的精简事件字段。它不是上游工具的 source of truth，并且会受到 CodePal 自己的保留天数和容量上限约束。

上游集成的数据仍然保留在各自工具自己的目录里。CodePal 会读取这些路径，但不会取代它们的 source of truth 地位。

## 敏感数据提醒

- 上游 session 日志可能包含敏感 prompt、代码片段和内部路径
- CodePal 的本地历史库也可能在配置的保留窗口内保存这些上游流程归一化后的 prompt、assistant 回复、tool activity 和文件路径
- 账号认证由原工具或用户打开的官方网页处理
- “复制诊断信息”会尽量只输出状态摘要，不包含 cookie 或 transcript 正文，但你在对外发送前仍应自行复查

## 如何删除 CodePal 本地数据

如果你想清掉 CodePal 自己管理的本地状态：

1. 退出 CodePal
2. 删除 `~/Library/Application Support/codepal/`
3. 如果你不再需要 CodePal 集成，再分别移除或修复各上游工具里的 hook / 配置文件

应用内的“清空持久化历史”只会删除 CodePal 自己的 SQLite 历史数据。它不会清掉当前内存里的 session 摘要，也不会删除上游 transcript / session log 文件。

删除 CodePal app data 目录，并不会删除 Cursor、Claude Code、Codex 或 CodeBuddy 自己产出的 session 日志。

## 当前边界

这份文档描述的是当前 v1 monitoring-first 基线。如果后续 CodePal 增加 telemetry、云同步或更强的 outbound control 流程，这份文档应先更新，再把这些能力视为正式可发布能力。
