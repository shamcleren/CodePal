## CodePal v1.12.0

- **Flag snowballing long sessions (`session_bloat`).** CodePal now detects long-running threads that keep accumulating massive cached input reads (100M+ warning, 300M+ critical for active sessions) even when prompt cache hit rate stays high, prompting you to copy a handoff summary and start a fresh session.
- **Jump straight into Orca for Orca-hosted sessions.** When a Codex, Antigravity, or Claude session is hosted inside Orca, clicking Jump now checks Orca's local session records read-only, activates the matching Orca git-worktree or Orca app, and avoids opening the standalone Codex or Antigravity app by mistake.
- **Sharper Langfuse v4 / OTLP export and turn diagnostics.** Exported turns now populate `langfuse.environment` by agent, explicit `langfuse.observation.model.name`, `WARNING`/`ERROR` levels, status messages, and diagnostic tags (`diag:session_bloat`, `diag:cache_drop`, `diag:cost_spike`, `diag:tool_thrash`, `diag:tool_error`). Cold-start turn 0 is excluded from `cache_drop`, passive system heartbeat notes no longer stretch turn durations across idle gaps, and manual recent-session sync now reads persisted SQLite history reliably.

### 中文

- **新增「长会话滚雪球」自动预警（`session_bloat`）。** 即使提示词缓存命中率很高，当单条长会话累计缓存读持续滚雪球（1 亿 Token 预警，活跃会话达 3 亿升级为严重提醒并进入注意力队列）时，CodePal 会在会话行和菜单栏提醒你复制交接摘要后重开新会话。
- **支持 Orca 感知跳转。** 对托管在 Orca 里的 Codex、Antigravity、Claude 等会话，点击跳转时会只读识别本机 Orca 会话记录，自动切到对应 Orca worktree 或激活 Orca 窗口，不再误跳独立 Codex 或 Antigravity 应用；原生非 Orca 会话保持原有跳转逻辑不变。
- **升级 Langfuse v4 / OTLP 后台导出与回合诊断。** 导出数据补充按 Agent 归类的 `langfuse.environment`、显式模型名、`WARNING`/`ERROR` 级别、原因摘要以及 `diag:*` 诊断标签；排除首轮冷启动的 `cache_drop` 误报，隔离历史截断与长空闲断层并排除系统心跳对单轮耗时的拉伸，同时修复手动「同步近期会话」漏扫 SQLite 历史会话的问题。
