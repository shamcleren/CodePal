# CodePal 产品路线图（Roadmap Next）

## 文档目的

下文保留 v1.4.0 阶段的里程碑及后续计划。已发布的改动以[最新正式版](https://github.com/shamcleren/CodePal/releases/latest)为准，主分支新界面可在[产品页](https://shamcleren.github.io/CodePal/?lang=zh)预览。

## 产品定位

在多 Agent 并行工作流时代，开发者通常同时混用 Claude Code、Codex、Cursor、Antigravity、CodeBuddy、JetBrains、OpenCode 与 Gemini CLI。各大厂商只关注自家封闭生态，而 CodePal 作为**零代理、非侵入、本地优先**的中立控制塔与可观测层横跨其上。

**CodePal 是：**
- **零打断轻入口**：macOS 菜单栏实时状态 + 交互式 Popover 快捷面板 + `⌘K` 全局命令面板
- **多 Agent 任务控制塔**：待关注队列、实时异常诊断（工具死循环 / 缓存骤降 / 上下文悬崖 / 费用异动）、Git 分支/Worktree 感知与双 Agent 冲突预警、一键跳转与一键跨 Agent 交接包
- **统一订阅额度领航员**：覆盖 Claude Code / Codex / Cursor / Antigravity 四大主力，提供菜单栏常驻、24h/7d/30d 趋势曲线、燃速预测（TTE vs 重置倒计时）与低额/重置提醒
- **本地版 Coding Agent 可观测（类 Langfuse）**：按 Turn 拆解 Trace 耗时/TTFT/Token/费用、跨会话全局工具与 MCP 可靠性排行、Prompt Cache 省钱 ROI、远程定价趋势与离线 HTML 报告
- **可追溯的工程工作记忆**：Work Review 关联本地 Git Commit/Diff 成果、SQLite FTS5 全文记忆检索、一键脱敏站会日报/周期汇总导出

**CodePal 不是：**
- 本地 HTTP 请求代理 / API 路由（已在 v1.3.19+ 退役）
- 原生审批拦截器或替代 IDE
- 无人值守的后台自动调度器 / 自动合并器
- 团队监工台或个人开发者绩效打分工具（拒绝 bossware）

## 已在 `v1.4.0` 交付（Waves 0–3 已合并至 `main`）

1. **Wave 0 — 基线与文档体系对齐**：
   - 将架构与文档全面对齐到零代理四栏工作台（`会话`、`订阅额度`、`分析`、`工作回顾`）、官方订阅额度、Antigravity 转录/用量与类 Langfuse 单会话分析。
2. **Wave 1 — 额度全覆盖、实时异常诊断与跨 Agent 交接**：
   - 将 **Claude Code**（`statusLine` `rate_limits`）正式纳入订阅额度页、菜单栏固定与趋势曲线。
   - 新增全平台确定性燃速预测（TTE vs 重置倒计时）、最宽裕额度池推荐与低额度/重置完成通知。
   - 新增实时异常诊断引擎（工具死循环 / 缓存骤降 / 上下文悬崖 ≥ 85% / 费用异动）、Trace 分析直达、Prompt Cache 省钱 ROI 与一键脱敏跨 Agent 交接上下文包（Handoff Pack）。
3. **Wave 2 — 轻入口跃迁、Git 成果联动与 FTS5 全文记忆**：
   - 新增 macOS 菜单栏实时角标与左键交互式 Popover 快捷面板。
   - 新增只读无锁 Git 探测（`GIT_OPTIONAL_LOCKS=0`）、会话分支/Worktree 徽标与双 Agent 同工作区冲突预警。
   - 新增 Work Review 本地 Git Commit/Diff 统计关联、一键脱敏站会日报/周期汇总导出、SQLite FTS5 全文索引与 `⌘K` 全局命令面板。
4. **Wave 3 — 跨会话工具/MCP 可观测与生态扩张**：
   - 在分析页新增全局工具与 MCP 可靠性排行（耗时 / P95 / 错误率 / 调用数）。
   - 在设置 → Agent 接入新增只读 Agent 环境与 MCP 审计中心及事实型能力覆盖矩阵。
   - 新增 OpenCode、Gemini CLI 适配器以及 Claude Code Agent Teams 子会话折叠。
   - 新增默认关闭的本地 OTLP/HTTP 接收端（`127.0.0.1:43180`）、零依赖 `codepal` 伴侣 CLI、首屏自动发现引导与 Homebrew Cask 模板。

## `v1.4.0` 之后的重点方向

### 1. 多 Agent 实景校准与 Trace 还原度
- 持续扩充 OpenCode、Gemini CLI、Antigravity 与 Claude Code Agent Teams 子会话树的真实样本覆盖与工具 Span 关联精度。
- 提升 Antigravity、OpenCode、Gemini CLI 等终端/部分支持工具的一键跳转可靠性。

### 2. 分发体验与伴侣 CLI 内置
- 将 `codepal` CLI 入口随 macOS 正式包一同分发，并在应用内提供可选的 PATH 安装引导。
- 发布官方 Homebrew Cask Tap，并与 `release:cut` / GitHub Releases 自动化同步。

### 3. 更深入的本地可观测与 Popover 交互
- 支持跨会话 Trace 对比，并在偏好设置中开放异常诊断阈值自定义。
- 持续打磨菜单栏 Popover 快捷操作（如一键复制交接包、按待关注/运行中快速筛选）。
- 持续保持每次变更通过完整 `verify:gate`（lint + pricing + CLI 冒烟 + 单测 + 构建 + Electron E2E）。

### 4. 可选的 CodePal 托管 ACP 会话（审慎推进）
- 始终保持外部观察到的原生会话为只读，不注入自由文本。
- 待本地任务控制塔与可观测工作流进一步沉淀后，再评估由用户显式发起的 CodePal 托管 ACP 交接会话。

## 明确暂缓 / 不做

- 本地推理代理 / 多模型 API 转发
- 原生审批拦截或向非托管会话注入自由文本
- 无人确认的后台自动执行队列 / 自动合并 / 自动审批
- 任何形式的团队绩效排名、个人生产力打分或未经隐私契约重设计的云同步
