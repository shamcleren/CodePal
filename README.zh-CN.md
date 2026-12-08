<h1 align="center">
  <img src="docs/assets/icon.png" width="56" alt="CodePal icon" valign="middle" />
  <span valign="middle">CodePal</span>
</h1>

<p align="center"><strong>面向多 Agent 重度开发者的本地任务控制塔 × Agent 可观测工作台 —— 菜单栏实时 Popover、全平台额度燃速领航、本地 Langfuse 级 Trace 诊断与 Git 成果关联的工作记忆。</strong></p>

<p align="center">
  <img src="https://img.shields.io/badge/platform-macOS-blue" alt="platform macOS" />
  <img src="https://img.shields.io/github/v/release/shamcleren/CodePal?label=version&color=green" alt="version" />
  <img src="https://img.shields.io/badge/license-MIT-yellow" alt="license MIT" />
  <img src="https://img.shields.io/github/stars/shamcleren/CodePal?style=flat&label=stars" alt="GitHub stars" />
  <br/>
  <a href="https://github.com/shamcleren/CodePal/releases"><strong>前往 Releases 下载</strong></a>
  ·
  <a href="https://shamcleren.github.io/CodePal/"><strong>产品页</strong></a>
  ·
  <a href="./README.md">English</a>
</p>

---

## 查看订阅额度

「订阅额度」统一聚合 **Claude Code**、**Codex**、**Cursor** 与 **Antigravity** 的官方本地额度与重置时间，基于本地历史采样自动计算**燃速与预计耗尽时间（TTE）**，并支持低额度 / 重置完成系统通知。点「固定」即可同步常驻到会话页与 macOS 菜单栏。

- **Claude Code**：复用官方 Claude Code `statusLine` 的 `rate_limits` 实时与缓存快照。
- **Codex**：使用已登录的官方 Codex CLI 本地 App Server。
- **Cursor**：使用已登录的官方 `cursor-agent` 内置 `/usage`。
- **Antigravity**：使用新版[官方 CLI](https://antigravity.google/docs/cli-getting-started) 的只读 `/usage`，不发模型请求，不读取或转交 Google 凭据。

## 为什么是 CodePal

同时跑多个 AI 编码代理，注意力就会开始割裂：

- 一个会话正在 Cursor 里运行，另一个在终端里等待你处理
- token、cache 和费用信号分散在不同模型、客户端和本地日志里
- 完成的工作埋在 transcript 里，很难变成每日复盘
- 接入健康状态散落在 hooks、配置文件、终端和桌面客户端之间

CodePal 把这些信号收拢进一个本地悬浮面板，并把观察到的历史继续转成用量分析和每日工作记忆。

## 无干扰、无侵入

CodePal 是一个 dashboard，不是"中间层"。你原本用的 agent 仍然负责审批、执行和输出 — CodePal 只是在旁边看着。

- **不改变原生流程。** 审批、工具调用、决策依然都发生在 Claude Code / Cursor / Codex / CodeBuddy 自己的界面里。CodePal 绝不阻塞、拦截或改写这些流程。
- **默认只做可见性。** 即使 CodePal 已关闭、崩溃，或者正在更新，你的 session 照样按原生方式运行，就像没装过 CodePal 一样。所有接入都是"额外附加"。
- **可优雅降级。** 所有 hook 都 fail-open — 最坏的结果只是 dashboard 少收到一条状态更新，而不是把 agent 卡住。

## 界面预览

![CodePal Dashboard](docs/assets/codepal-dashboard-preview.png)

<p align="center">
  <a href="docs/assets/codepal-demo.mp4"><strong>观看脚本化真实流程视频</strong></a>
  ·
  <a href="docs/index.html"><strong>打开静态产品页</strong></a>
</p>

| 用量分析 | 每日工作回顾 |
|:---:|:---:|
| ![CodePal Analytics](docs/assets/analytics-overview.png) | ![CodePal Work Review](docs/assets/work-review.png) |

## 你能得到什么

- **macOS 菜单栏实时状态 + 交互式 Popover**：菜单栏图标旁实时展示运行中 / 待关注数量与固定额度条；左键弹出轻量快捷面板，无需切换大窗口即可一键跳转。
- **多 Agent 任务控制塔 & Git 并发冲突预警**：统一展示多工具会话，只读无锁探测每个会话的 **Git 分支 / Worktree 状态**，并在两个运行中 Agent 撞在同一个物理工作区时立即预警。
- **实时异常诊断引擎**：纯本地自动识别**工具连续报错死循环**、**Prompt Cache 命中骤降**、**上下文悬崖（≥85%）**与**单会话高费用异动**，高危异常自动提权至待关注队列。
- **一键跨 Agent 交接上下文包（Handoff Pack）**：任意会话一键复制脱敏 Markdown 交接摘要（目标、分支、改动文件、近期进展、最后报错），在额度耗尽或上下文满载时秒切其他 Agent 续跑。
- **全平台订阅额度与燃速领航**：统一覆盖 Claude Code / Codex / Cursor / Antigravity，提供 24h/7d/30d 趋势图、燃速耗尽预测、最宽裕额度池推荐及低额/重置通知。
- **本地版 Coding Agent 可观测（类 Langfuse）**：按 Turn 拆解耗时/TTFT/Token/费用柱图、P50/P95 延迟、**跨会话全局工具与 MCP 可靠性排行**、**Prompt Cache 累计节省费用 ROI** 与离线 HTML 报告。
- **Agent 环境与 MCP 只读审计中心**：在设置 → 集成页中无密钥泄漏地审计本机已安装工具、去重 MCP Server 配置（高上下文开销提醒）、规则文件与事实型 Agent 能力覆盖矩阵。
- **可选本地 OTLP 遥测接收端 + 伴侣 CLI**：默认关闭、仅绑定 `127.0.0.1:43180` 的只读 OTLP/HTTP JSON 遥测入口，以及零依赖 `codepal` 终端命令（`codepal status` / `quota` / `digest` / `search`）。
- **Git 成果关联的工作回顾 & `⌘K` 全文记忆搜索**：按日关联本地 Git Commit/Diff 统计，支持一键复制脱敏站会日报/周期汇总，以及基于 SQLite FTS5 的中英文全文历史检索（`⌘K`）。
- **双语界面与语义化主题**：中英双语自动跟随系统，内置 `graphite-ops` 深色与 `paper-ops` 浅色主题。

## 支持的 Agent

| Agent | Session | 用量 |
|:---|:---:|:---:|
| **Cursor** | ✅ | ✅ |
| **Claude Code** | ✅（含 Agent Teams 子会话折叠） | ✅ |
| **Codex** | ✅ | ✅ |
| **Antigravity** | ✅ | ✅ |
| **CodeBuddy** | ✅ | ✅ |
| **GoLand / PyCharm*** | ✅ | ✅ |
| **OpenCode** | ✅ | ✅ |
| **Gemini CLI** | ✅ | ✅ |

\* GoLand 和 PyCharm 走共享的 CodeBuddy JetBrains 插件路径。

在 CodePal 的「集成」设置中启用 Antigravity。启用后，官方 Hook 会在本机记录会话 ID、工作区路径、模型和运行状态。提示词和对话记录留在 Antigravity。 [Google Antigravity Hooks](https://antigravity.google/docs/hooks)

## 隐私边界

CodePal 坚持 local-first 和 monitoring-first：

- 只在对应集成启用时读取受支持 agent 的本地 session / transcript 日志
- 不把 prompts、transcripts 或仓库内容上传到 CodePal 云端
- 不重新成为 approval 拦截器，也不做 autonomous scheduler
- 出站操作保持边界明确、能力门控，并且必须由用户触发

详情见 [隐私与数据边界说明](docs/support/privacy-and-data.zh-CN.md)。

## 安装

1. 打开 [Releases](https://github.com/shamcleren/CodePal/releases)。
2. 下载最新的 macOS `.dmg` 或 `.zip`。
3. 把 `CodePal.app` 移到 `Applications`。
4. 启动 — 已运行的代理会自动接入。

正式发布构建已经过 Apple 签名与公证，打开时不会出现安全拦截提示。

## 接下来

- **全局工具与 MCP 可观测中心**：跨会话聚合最慢/最高报错工具与 MCP，并在集成页提供只读环境体检与能力覆盖矩阵。
- **2026 主力生态扩展**：接入 OpenCode、Gemini CLI，并支持 Claude Code Agent Teams 子会话层级归组。
- **标准本地接入与分发**：可选本地 OTLP 接收端、Homebrew Cask 与伴侣 CLI（`codepal status / quota / digest`）。
- **坚持个人本地控制塔优先**：先让重度多 Agent 开发者每天都离不开，再审慎评估可选共享可见性。

更完整的规划方向见 [docs/planning/roadmap-next.zh-CN.md](docs/planning/roadmap-next.zh-CN.md)。

## 快速开始（开发）

```bash
git clone https://github.com/shamcleren/CodePal.git
cd CodePal
npm install
npm run dev        # 开发模式启动
npm run test       # 运行单元测试
npm run dist:mac   # 构建 .dmg / .zip（需要 Apple 签名凭据）
```

构建签名 / 公证版本前，需先设置 `APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD` 和 `APPLE_TEAM_ID` 环境变量。

## 常见问题

**看不到 Session**
确认对应的 Agent（Cursor / Claude Code / Codex / CodeBuddy）确实有正在运行的会话。可以使用应用内诊断页检查集成路径是否正常。

## 隐私与支持

- [隐私与数据边界说明](docs/support/privacy-and-data.zh-CN.md)
- [支持范围说明](docs/support/support-scope.zh-CN.md)
- [常见问题与排查](docs/support/troubleshooting.zh-CN.md)
- [提交 Issue](https://github.com/shamcleren/CodePal/issues/new/choose)

## 开发者文档

<details>
<summary>内部文档入口</summary>

- [AGENTS.md](AGENTS.md) — Agent 编码约定
- [docs/architecture/design-overview.md](docs/architecture/design-overview.md) — 架构概览
- [docs/context/current-status.md](docs/context/current-status.md) — 当前状态
- [docs/README.md](docs/README.md) — 文档索引
- [docs/index.html](docs/index.html) — 静态 GitHub Pages 产品页
- [design/codepal-icon-redesign](design/codepal-icon-redesign) — 新版应用图标和 macOS 菜单栏图标源稿
- [promo/remotion-codepal](promo/remotion-codepal) — 短演示视频的 Remotion 源码

</details>

## License

MIT
