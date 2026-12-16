## CodePal v1.5.1

- **Lower background CPU and memory usage.** Claude Code and JetBrains log watchers now stream only newly appended bytes asynchronously instead of re-reading full logs on every poll; OpenCode and Gemini watchers skip unchanged sessions before parsing JSON.
- **Faster startup and quieter disk writes.** SQLite now runs with WAL `synchronous=NORMAL`, batched transactions for event bursts, incremental startup usage backfill that skips unchanged history files, and conditional `VACUUM` only when expired rows are actually pruned.
- **Smoother multi-agent UI and menu bar idle.** Hidden main and popover windows pause IPC broadcasts, 1-second elapsed timers, and background Git polling until reopened; Git status probes are capped at 4 concurrent commands with worktree caching, and renderer row updates avoid repetitive JSON serialization.

### 中文

- **显著降低后台 CPU 与内存占用。** Claude Code 与 JetBrains 日志监听改为异步增量读取新增字节，不再每轮整文件同步读取；OpenCode 与 Gemini 监听在解析 JSON 前先跳过未变更会话。
- **启动更快、磁盘写入更轻。** SQLite 启用 WAL `synchronous=NORMAL`、事件批量事务提交、启动历史用量回填按文件指纹增量跳过，并改为仅在确实清理过期记录后才执行 `VACUUM`。
- **界面更跟手、常驻菜单栏更省电。** 主窗口或托盘弹窗隐藏时暂停无效 IPC 广播、1 秒计时器与后台 Git 轮询，恢复可见时立即同步；限制 Git 状态并发探测并缓存 worktree 状态，同时减少渲染层高频 `JSON.stringify` 比对与 Markdown 重复渲染。
