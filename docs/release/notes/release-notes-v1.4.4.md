## Multi-Agent Mission Board, Agent Filters & Quick-Jump · 多 Agent 态势看板、筛选芯片与一键直达

- **Live Mission Board View (`List` / `Board` Switcher)**: Added a 3-lane live Mission Control Board (`Running` · `Needs attention` · `Just finished`) in Sessions so developers running 4–6 agents in parallel can see every active, blocked, and recently completed task at a glance, jump straight to the real agent, or click any card to inspect its briefing and multi-agent timeline.
- **Agent Filter Chips**: Added a compact per-agent filter strip (shown automatically when sessions span 2+ agents) with live running indicators and counts to isolate Antigravity, Claude Code, Codex, Cursor, or IDE tasks in one click.
- **Inline 1-Click Real-Agent Jump**: Added a quick-jump (`↗`) button directly on collapsed session rows (always visible on active running/waiting/error rows) so you can switch straight to the native agent without expanding the row first.
- **Subagent Badges & Running Quiet-Stall Heartbeat**: Surfaced folded subagent counts (`N subagents`) and a `Quiet Xm` warning pill on running sessions that have had no new output for ≥ 3 minutes.
- **Menu Bar Popover "Just Finished" Section**: Extended the macOS Menu Bar Popover with recently completed sessions (last 30 minutes), subagent counts, and quiet-stall cues so background completions are immediately actionable with 1-click jump.

中文｜CodePal v1.4.4 专为多 Agent 并行场景增加了一层任务态势观测能力：
- **多 Agent 态势看板视图（列表 / 态势看板一键切换）**：在会话页新增三列实时看板（进行中 · 待关注 · 刚完成），并行跑 4–6 个 Agent 时一眼看清谁在跑、谁卡住、谁刚完成，每张卡片支持一键直达真实 Agent 或点击查看摘要与多 Agent 协作时间线。
- **按 Agent 类型快速筛选芯片**：多工具并行时自动展示 Agent 筛选栏（含实时运行绿点与计数），一键隔离查看 Antigravity / Claude Code / Codex / Cursor 等单个 Agent 的全部任务。
- **行内一键直达跳转**：折叠态 Session 行右侧新增 `↗` 快捷跳转按钮（运行中/等待/错误行常驻显示），无需展开即可 1 秒切回原生 Agent。
- **子 Agent 徽标与运行静默告警**：在列表、看板与 Popover 中直接展示子 Agent 数量（如 `2 子 Agent`），并对连续 ≥ 3 分钟无新输出的运行中任务标出 `静默 X 分钟` 提醒。
- **菜单栏 Popover「最近完成」栏**：后台 Agent 跑完后自动出现在 Popover 的「最近完成」（30 分钟内）列表中，不再空白隐藏，支持一键直达验收。
