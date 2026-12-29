<h1 align="center">
  <img src="docs/assets/icon.png" width="54" alt="" valign="middle" />
  CodePal
</h1>

<p align="center"><strong>多个 Agent 同时跑，看清投入、进展和等你拍板的事。</strong></p>
<p align="center">
  <a href="https://github.com/shamcleren/CodePal/releases/latest"><img src="https://img.shields.io/github/v/release/shamcleren/CodePal?label=macOS&amp;color=48ba9b" alt="最新 macOS 正式版" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-6e9cde" alt="MIT" /></a>
</p>
<p align="center">
  <a href="https://github.com/shamcleren/CodePal/releases/latest"><strong>下载最新正式版</strong></a> ·
  <a href="https://shamcleren.github.io/CodePal/?lang=zh">产品预览与会话演示</a> ·
  <a href="#安装">安装说明</a> · <a href="./README.md">English</a>
</p>

CodePal 是 Mac 上的本地研发工作台。把 Claude Code、Codex、Cursor 等工具的会话按项目放在一起，随时查看失败、待回复事项和剩余额度。使用 Orca 派工时，还能对比多个产品的运行时长、已采集 Token、预估费用和完成周期。

![研发驾驶舱对比三个产品近 7 天的投入与进展，并列出待拍板、连续失败和关闭后派工的事项](docs/assets/owner-dashboard-zh.png)

**先看投入，再看下一步。** 上图使用演示数据。Atlas 占最近 7 天已采集 Token 的 66.4%。「管理决策」显示 #81 已连续失败 10 次，建议先查报错再重试。#84 等你决定首版是否支持双向同步，点开后可回到 Orca 答复。

[看会话看板](docs/assets/session-board-zh.png) · [了解驾驶舱统计口径](docs/architecture/owner-dashboard.md) · [让 Agent 只读查询 CodePal](scripts/owner-mcp/README.md)

## 日常怎么用

| 想做什么 | 在 CodePal 里怎么做 |
| --- | --- |
| 找出卡住的任务 | 点「待关注」，按项目和工具筛选。列表和看板保留相同的筛选条件。看到同目录并发提示时，先检查两个任务是否会改到同一批文件。 |
| 多个 Agent 一起跑时翻记录 | 在列表展开会话，打开原始记录。向上翻时保留阅读位置，点「有新动态 ↓」回到最新。收起会话后，列表恢复实时排序。 |
| 处理等待中的请求 | 在菜单栏点标题看详情，点「跳转」回原工具。能否精确定位取决于工具，有时只能唤起应用窗口。 |
| 找回之前的决定 | 用 **⌘F** 筛选会话。用 **⌘K** 搜索实时会话和已索引的本地历史，也能切换页面。 |
| 换一个 Agent 接着做 | 先看最新回复、报错和子任务结果，再复制 Markdown 交接包。目标、分支、涉及文件等信息按实际记录生成，分享前请检查。 |
| 安排下一项任务 | 把常用额度固定在菜单栏，对比预计用完时间和重置时间。在用量分析中查看本地调用链、Token、估算费用、工具错误和缓存节省。 |
| 跨项目复盘 Orca 事项 | 「工作台」默认打开[驾驶舱](docs/architecture/owner-dashboard.md)，优先查看关闭后的投入、高消耗滞留和共同阻塞。切到「会话」和「回顾」可继续查看同一项目或事项的关联会话。决策只保存在本机。 |
| 写工作回顾 | 按项目对照会话、Git 提交和改动统计，选好时间范围后复制 Markdown。 |

[项目列表](docs/assets/codepal-dashboard-preview-zh.png) · [会话详情](docs/assets/session-briefing-zh.png) · [历史搜索](docs/assets/command-search-zh.png) · [工作回顾](docs/assets/work-review-zh.png) · [接入与环境审计](docs/assets/settings-focus-zh.png)

| 订阅额度 | 用量分析 |
|:---:|:---:|
| ![剩余额度、重置时间与耗尽预测](docs/assets/quotas-overview-zh.png) | ![按项目拆分的 Token 趋势与估算费用](docs/assets/analytics-overview-zh.png) |

## 订阅额度

最多可以固定 12 个额度窗口。预测基于近期本地采样，消耗速度变化时会相应调整。各工具的额度来源如下。

- **Claude Code**：复用官方 Claude Code `statusLine` 的 `rate_limits` 实时与缓存快照（`5h` / `7d`）。
- **Codex**：通过已登录的官方 Codex CLI 本地 App Server 查询（`account/rateLimits/read`）。
- **Cursor**：在独立本地工作目录中调用已登录的官方 `cursor-agent` 内置 `/usage`（成功读数按统一自动刷新间隔复用，默认 5 分钟，可选 5 / 10 / 15 / 30 / 60 分钟）。
- **Antigravity**：使用[官方 CLI](https://antigravity.google/docs/getting-started/?tab=cli) 的只读 `/usage`，不发模型请求，也不读取或转交 Google 凭据。

## 支持的 Agent

| Agent | 实时会话 | 对话记录 | 用量分析 | 订阅额度 | 一键跳转 |
|:---|:---:|:---:|:---:|:---:|:---:|
| **Claude Code** *（含 Agent Teams 子会话折叠）*¹ | ✅ | ✅ | ✅ | ✅ | 视上下文而定 |
| **Cursor** | ✅ | ✅ | ✅ | ✅ | 视上下文而定 |
| **Codex** | ✅ | ✅ | ✅ | ✅ | 视上下文而定 |
| **Antigravity**² | ✅ | ✅ | ✅ | ✅ | 部分支持 |
| **CodeBuddy** | ✅ | ✅ | ✅ | 部分支持 | 视上下文而定 |
| **GoLand / PyCharm**³ | ✅ | ✅ | ✅ | — | 视上下文而定 |
| **OpenCode** | ✅ | ✅ | ✅ | — | 部分支持 |
| **Gemini CLI** | ✅ | ✅ | ✅ | — | 部分支持 |

1. 与 Claude Code Hook 兼容的分支工具（Qoder / Qwen / Factory）也可通过同一 Hook 路径接入。
2. 在 **设置 → Agent 接入** 中启用 **Antigravity** 后，官方 [Google Antigravity Hooks](https://antigravity.google/docs/hooks) 负责实时状态上报；CodePal 还会只读解析本机 `~/.gemini/antigravity{,-cli}/brain/<conversation>/.system_generated/logs/transcript.jsonl` 作为会话时间线，并读取 `~/.gemini/antigravity{,-cli}/conversations/*.db` 统计 Token 用量。
3. GoLand 与 PyCharm 走共享的 CodeBuddy JetBrains 插件监听路径。

## 隐私与控制

- 历史记录和额度采样保存在本机，可在「设置 → 高级」管理保留时间和清理数据。接入页可查看已检测到的工具和 MCP 服务。
- CodePal 不代理模型请求，也不接管原生审批。检查更新、同步模型价格和通过厂商 CLI 刷新额度时可能联网。
- 本地 OTLP 接收和向外导出是两个独立开关，默认都关闭。开启导出后，提示词、回复、工具输入输出等内容可能发送到你指定的服务。请检查脱敏设置，分享前也请核对复制的内容。

详见[隐私与数据说明](docs/support/privacy-and-data.zh-CN.md)。

## 安装

需要 **Apple Silicon 芯片和 macOS 14 或更高版本**。在[最新正式版](https://github.com/shamcleren/CodePal/releases/latest)下载已签名和公证的 arm64 DMG 或 ZIP，将 CodePal 拖到「应用程序」后打开。在「设置 → Agent 接入」检查常用工具。

仓库提供 [Homebrew Cask 定义](packaging/homebrew/codepal.rb)，可用于本地安装或自定义 Tap。

## Agent 接入与命令行

在「设置 → Agent 接入」一键接入 Codex、Claude Code、Cursor、Antigravity 或单个 Orca Bot。重新加载 MCP 或新开 Bot 会话后，可以这样问。

> 对比最近 7 天各产品的投入和完成情况。再看当前项目，哪些事项正在等我回答？哪些应该先查失败原因再重试？

[五个只读 MCP 工具](scripts/owner-mcp/README.md)可以对比产品、查管理建议、派工前检查、交接和核对执行证据。日常查询自动识别项目，也可以给 Bot 指定默认项目。`codepal_compare` 默认对比所有可识别产品。旧版单项目连接仍保留原范围。

驾驶舱在本机统计，无需配置大模型。全部项目连接的默认视图只用于筛选。客户端可能把工具结果发送给模型，交接摘录默认关闭。

本分支的 macOS 构建包含 MCP 服务和[伴侣 CLI](scripts/codepal-cli.mjs)。命令行也可从源码运行。

```bash
ELECTRON_RUN_AS_NODE=1 /Applications/CodePal.app/Contents/MacOS/CodePal /Applications/CodePal.app/Contents/Resources/codepal-cli.mjs status

# 直接从仓库运行
node scripts/codepal-cli.mjs status [--limit 15] [--json]
node scripts/codepal-cli.mjs quota [--json]
node scripts/codepal-cli.mjs digest [--days 1] [--zh|--en] [--json]
node scripts/codepal-cli.mjs search "<关键词>" [--limit 10] [--json]

# 或全局链接为 `codepal` 命令
npm link
codepal status
```

后续计划见[产品路线图](docs/planning/roadmap-next.zh-CN.md)。

## 快速开始（开发）

```bash
git clone https://github.com/shamcleren/CodePal.git
cd CodePal
npm ci
npm run dev            # 开发模式启动 Electron 应用
npm test               # 运行 Vitest 单元与集成测试
npm run lint           # 运行 ESLint 检查
npm run pricing:check  # 校验模型价格清单
npm run test:e2e       # 构建并运行 Playwright Electron E2E 测试
npm run verify:gate    # 完整零回归门禁（lint + pricing + CLI + 单测 + 构建 + E2E）
npm run dist:mac:dir   # 快速构建本地未签名 .app（无需 Apple 签名凭据）
npm run dist:mac       # 构建 .dmg / .zip（配置 Apple 凭据后自动签名与公证）
```

构建签名与公证版本前，需设置环境变量 `APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD` 和 `APPLE_TEAM_ID`。

## 常见问题

**看不到 Session**
请确认对应的 Agent（Cursor、Claude Code、Codex、Antigravity、CodeBuddy、GoLand/PyCharm、OpenCode 或 Gemini CLI）已有活跃或近期会话，随后打开 **设置 → Agent 接入** 检查 Hook 状态与只读的 **Agent 环境与 MCP 审计**。

**订阅额度未刷新**
请先确认对应的官方 CLI（`codex`、`cursor-agent`、`agy`）已在本地完成登录，或 Claude Code 已开启 `statusLine` 输出。更多排查步骤见 [常见问题与排查](docs/support/troubleshooting.zh-CN.md)。

## 隐私与支持

- [隐私与数据边界说明](docs/support/privacy-and-data.zh-CN.md)
- [支持范围说明](docs/support/support-scope.zh-CN.md)
- [常见问题与排查](docs/support/troubleshooting.zh-CN.md)
- [提交 Issue](https://github.com/shamcleren/CodePal/issues/new/choose)

## 开发者文档

<details>
<summary>内部文档入口</summary>

- [AGENTS.md](AGENTS.md) — 仓库开发约定与产品护栏
- [docs/architecture/design-overview.md](docs/architecture/design-overview.md) — 架构概览
- [docs/context/current-status.md](docs/context/current-status.md) — 当前交付基线与验证状态
- [docs/planning/roadmap-next.md](docs/planning/roadmap-next.md) — 英文路线图
- [docs/README.md](docs/README.md) — 完整文档索引
- [packaging/homebrew/codepal.rb](packaging/homebrew/codepal.rb) — Homebrew Cask 模板

</details>

## License

[MIT](LICENSE)
