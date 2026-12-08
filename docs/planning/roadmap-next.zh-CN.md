# CodePal 产品路线图（Roadmap Next）

## 文档目的

本路线图基于已发布的 **`v1.3.34`** 真实基线，规划 CodePal 向 **“面向多 Agent 重度开发者的本地任务控制塔 × Agent 可观测工作台”** 演进的优先级与分波次落地顺序。

## 产品定位

在 2026 年多 Agent 并行工作流时代，开发者通常同时混用 Claude Code、Codex、Cursor、Antigravity、CodeBuddy、JetBrains 等 3–5 个工具。各大厂商只关注自家封闭生态，而 CodePal 作为**零代理、非侵入、纯本地**的中立控制塔与可观测层横跨其上。

**CodePal 是：**
- **零打断轻入口**：macOS 菜单栏实时状态 + 交互式 Popover 快捷面板 + `⌘K` 全局命令面板
- **多 Agent 任务控制塔**：待关注队列、实时异常诊断（工具死循环 / 缓存骤降 / 上下文悬崖 / 费用异动）、Git 分支/Worktree 感知与双 Agent 冲突预警、一键跳转与一键跨 Agent 交接包
- **统一订阅额度领航员**：覆盖 Claude Code / Codex / Cursor / Antigravity 四大主力，提供菜单栏常驻、燃速预测（TTE vs 重置倒计时）与低额/重置提醒
- **本地版 Coding Agent Langfuse**：按 Turn 拆解 Trace 耗时/TTFT/Token/费用、工具 P50/P95 与错误率、Prompt Cache 省钱 ROI、远程定价趋势与离线 HTML 报告
- **可追溯的工程工作记忆**：Work Review 关联本地 Git Commit/Diff 成果、SQLite FTS5 全文记忆检索、一键脱敏站会日报/周报导出

**CodePal 不是：**
- 本地 HTTP 请求代理 / API 路由（已在 v1.3.19+ 退役）
- 原生审批拦截器或替代 IDE
- 无人值守的后台自动调度器 / 自动合并器
- 团队监工台或个人开发者绩效打分工具（拒绝 bossware）

## 分波次执行计划

### Wave 0：基线与文档体系对齐（已完成）
- 将 `AGENTS.md`、`design-overview.md`、`current-status.md`、`roadmap-next.md` 对齐到 `v1.3.34` 真实实现（退役 Provider Gateway、4 栏工作台、官方订阅额度、Antigravity 转录、类 Langfuse 单会话分析）。

### Wave 1（`v1.4.0`）：额度全覆盖、实时异常诊断与跨 Agent 交接（已落地分支）
1. **Claude Code 正式纳入订阅额度体系**：接入 `AccountQuotaDashboard`、`PinnedQuotaStrip`、macOS 菜单栏 Pin 与 `AccountQuotaTrend`（桥接 `claudeStatusLine` `rate_limits` 实时与缓存快照）。
2. **全平台额度燃速预测（TTE）与通知**：基于 SQLite 历史采样计算消耗速率（%/h）、预计耗尽时间 vs 重置时间、展示最宽裕额度池推荐，并支持低额度阈值与重置完成通知。
3. **实时会话异常诊断引擎 + Cache 省钱 ROI**：自动识别工具连续报错死循环（Tool Thrash）、缓存命中率骤降（Cache Drop）、上下文悬崖（Context Cliff ≥ 85%）与单会话费用异动（Cost Spike），直出徽章与待关注队列；在会话行提供 `Trace 分析` 直达按钮，在 Analytics 新增 Prompt Cache 累计节省费用卡片。
4. **一键跨 Agent 交接上下文包（Handoff Pack）**：纯本地确定性生成结构化脱敏 Markdown（项目、分支、目标、改动文件、近期进展、最后报错），在额度见底或上下文满载时一键切去其他 Agent 续跑。

### Wave 2（`v1.5.0`）：轻入口交互形态跃迁、Git 成果联动与 FTS5 记忆搜索（已落地分支）
1. **macOS 菜单栏实时角标 + 交互式 Popover**：菜单栏融合运行/待关注状态角标与固定额度条；左键弹出约 380px 快捷面板，无需切大窗口即可查看待处理、一键跳转、看额度燃速与复制日报。
2. **只读 Git 分支 / Worktree 感知与冲突预警**：轻量缓存读取仓库分支与 worktree 信息，在会话卡片展示分支徽标，并在 ≥ 2 个运行中 Agent 指向同一物理工作区时发出覆盖风险提醒。
3. **Git 成果关联的工作回顾 + 一键日报/周报导出**：在 `Work Review` 中按日按项目关联本地 Commit 与 Diff 统计（提交数、文件数、增删行），支持一键复制站会日报 / 周报 Markdown（含脱敏开关）。
4. **SQLite FTS5 全文记忆检索 + `⌘K` 命令面板**：对历史会话标题、Prompt、工具调用和摘要建立本地 FTS5 索引，通过 `⌘K` 毫秒级检索过往排障记忆、秒跳会话与执行快捷操作。

### Wave 3（`v1.6.0`）：全局工具/MCP 可观测与生态扩张（已落地分支）
1. **Analytics 全局工具与 MCP 耗时/错误率排行**
2. **Agent 环境体检中心**（只读 MCP/Hook 清单审计 + 事实型能力覆盖矩阵）
3. **生态扩展**：OpenCode、Gemini CLI 适配器与 Claude Code Agent Teams 子会话树归组
4. **标准接入与分发**：可选本地 OTLP 接收端、伴侣 CLI（`codepal status` / `quota` / `digest`）、Homebrew Cask 与 30 秒首屏冷启动引导

## 明确暂缓 / 不做
- 本地推理代理 / 多模型 API 转发
- 原生审批拦截或向非托管会话注入自由文本
- 无人确认的后台自动执行队列 / 自动合并 / 自动审批
- 任何形式的团队绩效排名、个人生产力打分或未经隐私契约重设计的云同步
