<h1 align="center">
  <img src="docs/assets/icon.png" width="56" alt="CodePal icon" valign="middle" />
  <span valign="middle">CodePal</span>
</h1>

<p align="center"><strong>面向多 Agent 重度开发者的本地任务控制塔 × Agent 可观测工作台 —— macOS 菜单栏实时 Popover、全平台订阅额度燃速领航、类 Langfuse 本地 Trace 诊断与 Git 成果关联的工作记忆。</strong></p>

<p align="center">
  <a href="#安装"><img src="https://img.shields.io/badge/platform-macOS%20(arm64)-blue" alt="platform macOS arm64" /></a>
  <a href="https://github.com/shamcleren/CodePal/releases"><img src="https://img.shields.io/github/v/release/shamcleren/CodePal?label=version&color=green" alt="最新版本" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-yellow" alt="MIT 许可证" /></a>
  <a href="https://github.com/shamcleren/CodePal"><img src="https://img.shields.io/github/stars/shamcleren/CodePal?style=flat&label=stars" alt="GitHub stars" /></a>
  <br/>
  <a href="https://github.com/shamcleren/CodePal/releases"><strong>前往 Releases 下载</strong></a>
  ·
  <a href="https://shamcleren.github.io/CodePal/"><strong>产品页</strong></a>
  ·
  <a href="./README.md">English</a>
</p>

---

## 为什么是 CodePal

同时并行跑 3–5 个 AI 编码代理时，注意力和状态很快就会割裂：

- 一个会话在 Cursor 或 Codex 里跑，另一个在 Claude Code 终端里等你确认
- 订阅额度、消耗速度、Token、缓存命中和费用分散在各自的 CLI 和本地日志里
- 做完的工作埋在冗长的 transcript 里，很难自动沉淀成关联 Git 成果的每日复盘
- Hook、MCP Server 配置和接入健康状态散落在各个工具里，出问题难以一眼排查

CodePal 把这些信号收拢进一个本地 macOS 工作台与菜单栏快捷入口，不代理推理流量，也不打断原生工具的执行闭环。

## 无干扰、无侵入

CodePal 是**本地看板与可观测层**，不是请求代理或审批中间人。

- **零请求代理。** 不拦截模型 API 流量，也不通过本地 HTTP 代理转发你的提示词。
- **原生流程零改动。** 审批确认、工具执行和对话交互依然留在 Claude Code、Cursor、Codex、Antigravity、CodeBuddy、OpenCode 和 Gemini CLI 原生界面里，CodePal 绝不阻塞或改写。
- **全链路 Fail-open。** 所有 Hook、日志监听、CLI 额度读取和无锁 Git 探测（`GIT_OPTIONAL_LOCKS=0`）均优雅降级；即使 CodePal 关闭或更新中，你的 Agent 依然照常运行。
- **拒绝监工软件（No Bossware）。** 异常诊断、燃速领航和工具统计只为个人开发者减少卡顿和浪费，绝不做团队排名或个人绩效打分。

## 界面预览

![CodePal 会话总览](docs/assets/codepal-dashboard-preview-zh.png)

<p align="center">
  <a href="https://shamcleren.github.io/CodePal/"><strong>访问在线产品页</strong></a>
</p>

| 订阅额度与燃速领航 | 用量分析与缓存省钱 ROI |
|:---:|:---:|
| ![CodePal 订阅额度](docs/assets/quotas-overview-zh.png) | ![CodePal 用量分析](docs/assets/analytics-overview-zh.png) |

| Git 成果关联的每日工作回顾 | Agent 环境与 MCP 只读审计 |
|:---:|:---:|
| ![CodePal 每日工作回顾](docs/assets/work-review-zh.png) | ![CodePal 环境与 MCP 审计](docs/assets/settings-focus-zh.png) |

## 你能得到什么

- **macOS 菜单栏实时状态 + 交互式 Popover**：菜单栏实时展示运行中 / 待关注数量与固定额度条；左键弹出轻量快捷面板，无需切大窗口即可一键跳转会话、扫一眼额度燃速或执行快捷操作。
- **多 Agent 任务控制塔 & Git 并发冲突预警**：按项目统一聚合各工具活跃、等待、完成与出错会话，只读无锁展示每个会话的 **Git 分支 / Worktree 徽标**，并在两个运行中 Agent 命中同一物理工作区时立即提示冲突风险。
- **实时异常诊断引擎**：纯本地自动识别**工具连续报错死循环（≥3 次）**、**Prompt Cache 命中骤降（<25%）**、**上下文悬崖（≥85%）**与**单会话高费用异动（≥\$5）**，高危异常自动提权至待关注队列。
- **一键跨 Agent 交接上下文包（Handoff Pack）**：任意会话一键复制脱敏 Markdown 交接摘要（项目、Git 分支、目标、改动文件、近期进展、最后报错），在额度见底或上下文满载时秒切其他 Agent 续跑。
- **全平台订阅额度与燃速领航**：统一覆盖 **Claude Code**、**Codex**、**Cursor** 与 **Antigravity**，最多固定 12 个额度窗到菜单栏，提供 24h/7d/30d 趋势图、燃速耗尽预测（TTE vs 重置倒计时）、最宽裕额度池推荐与低额/重置通知。
- **本地版 Coding Agent 可观测（类 Langfuse）**：按 Turn 拆解耗时/TTFT/Token/费用柱图、P50/P95 延迟、**跨会话全局工具与 MCP 可靠性排行**、**Prompt Cache 累计节省费用 ROI**、远程同步的模型定价趋势与离线 HTML 报告。
- **Git 成果关联的工作回顾 & `⌘K` 全文记忆检索**：按日关联本地 Git Commit 与 Diff 统计，支持一键复制脱敏站会日报 / 周期汇总，以及基于 SQLite FTS5 的中英文全文历史检索（`⌘K`）。
- **Agent 环境与 MCP 只读审计中心**：在 **设置 → Agent 接入** 中无密钥泄漏地审计本机已安装工具、去重 MCP Server 配置（高上下文开销提醒）、规则文件、Hook 健康状态与事实型 Agent 能力覆盖矩阵。
- **可选本地 OTLP 遥测接收端 + 伴侣 CLI**：在 **设置 → 高级** 中按需启用默认关闭、仅绑定 `127.0.0.1:43180` 的 OTLP/HTTP JSON 遥测接收端，并配套零依赖 `codepal` 命令行（`status` / `quota` / `digest` / `search`）。
- **双语界面与语义化主题**：简体中文与英文自动跟随系统，内置 `graphite-ops` 深色、`paper-ops` 浅色与跟随系统主题。

## 订阅额度与燃速领航

「订阅额度」统一聚合四大平台的官方本地额度与重置倒计时，按本地历史采样绘制 24h/7d/30d 燃速曲线，自动估算**消耗速度与预计耗尽时间（TTE）**并高亮最宽裕额度池。点击任意窗口的「固定」即可常驻到会话页与 macOS 菜单栏。

- **Claude Code**：复用官方 Claude Code `statusLine` 的 `rate_limits` 实时与缓存快照（`5h` / `7d`）。
- **Codex**：通过已登录的官方 Codex CLI 本地 App Server 查询（`account/rateLimits/read`）。
- **Cursor**：在独立本地工作目录中调用已登录的官方 `cursor-agent` 内置 `/usage`（成功读数按统一自动刷新间隔复用，默认 5 分钟，可选 5 / 10 / 15 / 30 / 60 分钟）。
- **Antigravity**：使用[官方 CLI](https://antigravity.google/docs/getting-started/?tab=cli) 的只读 `/usage`，不发模型请求，也不读取或转交 Google 凭据。

## 支持的 Agent

| Agent | 实时会话 | 对话记录 | 用量分析 | 订阅额度 | 一键跳转 |
|:---|:---:|:---:|:---:|:---:|:---:|
| **Claude Code** *（含 Agent Teams 子会话折叠）*¹ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Cursor** | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Codex** | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Antigravity**² | ✅ | ✅ | ✅ | ✅ | 部分支持 |
| **CodeBuddy** | ✅ | ✅ | ✅ | 部分支持 | ✅ |
| **GoLand / PyCharm**³ | ✅ | ✅ | ✅ | — | ✅ |
| **OpenCode** | ✅ | ✅ | ✅ | — | 部分支持 |
| **Gemini CLI** | ✅ | ✅ | ✅ | — | 部分支持 |

1. 与 Claude Code Hook 兼容的分支工具（Qoder / Qwen / Factory）也可通过同一 Hook 路径接入。
2. 在 **设置 → Agent 接入** 中启用 **Antigravity** 后，官方 [Google Antigravity Hooks](https://antigravity.google/docs/hooks) 负责实时状态上报；CodePal 还会只读解析本机 `~/.gemini/antigravity{,-cli}/brain/<conversation>/.system_generated/logs/transcript.jsonl` 作为会话时间线，并读取 `~/.gemini/antigravity{,-cli}/conversations/*.db` 统计 Token 用量，全部数据均保留在本机。
3. GoLand 与 PyCharm 走共享的 CodeBuddy JetBrains 插件监听路径。

## 隐私边界

CodePal 坚持 local-first 和 monitoring-first：

- 仅读取受支持 Agent 的本机日志、transcript 与只读 Git 元信息
- 归一化后的历史与额度采样保存在本机 `~/Library/Application Support/CodePal/history.sqlite`（兼容旧目录 `codepal/`），保留周期与清理均由用户显式控制
- 绝不向 CodePal 云端上传提示词、对话记录、凭据或仓库代码
- 环境与 MCP 审计全程只读脱敏，绝不读取或展示环境变量密钥、Token 与请求头
- 仅在检查 GitHub Releases 更新、同步模型价格表（`https://shamcleren.github.io/CodePal/model-pricing.json`）以及由各厂商官方 CLI 刷新额度时发生联网

详情见 [隐私与数据边界说明](docs/support/privacy-and-data.zh-CN.md)。

## 安装

**系统要求**：macOS 14（Sonoma）及以上，**Apple Silicon（`arm64`）**。

1. 打开 [GitHub Releases](https://github.com/shamcleren/CodePal/releases)。
2. 下载最新的 `CodePal-*-arm64.dmg` 或 `.zip`。
3. 将 `CodePal.app` 拖入 `/Applications`。
4. 启动 CodePal，本机已连接的 Agent 将自动识别。

正式发布包均经过 Apple 签名与公证，打开时不会触发 Gatekeeper 安全拦截。

> 仓库内同时维护了 Homebrew Cask 定义模板 [`packaging/homebrew/codepal.rb`](packaging/homebrew/codepal.rb)，方便本地或自定义 Tap 安装。

## 伴侣 CLI

CodePal 附带零依赖 Node 命令行工具（[`scripts/codepal-cli.mjs`](scripts/codepal-cli.mjs)），可直接只读查询本机 `history.sqlite`（当前需从仓库本地运行，尚未打进 `.dmg` 安装包）：

```bash
# 直接从仓库运行
node scripts/codepal-cli.mjs status [--limit 15] [--json]
node scripts/codepal-cli.mjs quota [--json]
node scripts/codepal-cli.mjs digest [--days 1] [--zh|--en] [--json]
node scripts/codepal-cli.mjs search "<关键词>" [--limit 10] [--json]

# 或全局链接为 `codepal` 命令
npm link
codepal status
```

## 接下来

`v1.4.0` 已完整交付统一订阅额度与燃速领航、实时异常诊断、菜单栏 Popover、Git 关联工作回顾、FTS5 `⌘K` 记忆检索、全局工具/MCP 可观测、环境审计中心、OpenCode / Gemini CLI / Agent Teams、本地 OTLP 接收端与伴侣 CLI。下一阶段将重点推进：

- **更深的生态校准与 Trace 还原**：持续打磨 OpenCode、Gemini CLI、Antigravity 与 Claude Agent Teams 子会话树的实景兼容。
- **更顺手的分发与 CLI 打包**：将 `codepal` CLI 随 macOS 正式包一同分发，并发布官方 Homebrew Cask Tap。
- **更强的本地可观测体验**：跨会话 Trace 对比、异常阈值细调与 Popover 高频快捷操作完善。
- **可选的 CodePal 托管 ACP 会话（审慎推进）**：保持外部原生会话只读观察不变，仅在用户主动发起时提供托管交接会话。
- **坚持个人本地控制塔优先**：先让重度多 Agent 开发者每天都顺手、放心，再审慎评估任何可选共享可见性。

完整规划方向见 [docs/planning/roadmap-next.zh-CN.md](docs/planning/roadmap-next.zh-CN.md)。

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
