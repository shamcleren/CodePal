## Accurate Multi-Agent Jumps & Complete Main Session Actions · 全 Agent 精准跳转与主会话操作完善

- **Accurate Jumps Across Every Agent & Terminal**:
  - Fixed `tmux` jump to also select the target pane and bring the host terminal app (`iTerm`, `Terminal`, `Ghostty`, `WezTerm`, `kitty`, `Warp`, `WeTERM`, `Cursor`, `Visual Studio Code`) to the foreground.
  - Fixed iTerm2 and `Terminal.app` AppleScript matchers to fail cleanly (`error "not_found"`) instead of false-positive success, added iTerm2 matching by TTY, and normalized `terminalContext.app` via `appNameForOpen`.
  - Added read-only live CLI process TTY/tmux discovery (`ps` + `lsof` cwd) so active hook-less Claude Code, OpenCode, Gemini CLI, and Codex CLI sessions jump straight to the exact terminal tab/pane matching their workspace.
  - Added macOS app-bundle alias support (`CodeBuddy` → `CodeBuddy CN` / `CodeBuddy IDE`, `Codex` → `ChatGPT`, `iTerm` → `iTerm2`), dynamic JetBrains IDE resolution from `meta.editorName` (`IntelliJ IDEA`, `PyCharm`, `GoLand`, `WebStorm`, `CLion`, etc.), and safe folder-capability guards so Antigravity 2.0 activates cleanly without folder-open errors.
  - Fixed in-app session focus (from Work Review, `⌘K` Command Palette, Notifications, and Menu Bar Popover) to automatically open the list view when Board view was saved.
- **Complete Main Session Actions**:
  - Restored **Open Folder (`打开目录`)** in the main session action bar alongside **Jump (`跳转`)**, with real `shell.openPath` error checking and live feedback.
  - Fixed session deletion to also remove persisted records from SQLite history so deleted sessions never reappear after restart.
  - Unified External Approval jump buttons onto `actionBroker`, added folded multi-agent subagent outcomes to **Copy Handoff Pack**, surfaced inline error cues on quick-jump failures, and auto-hid the Menu Bar Popover after successful jumps.

中文｜CodePal v1.4.6 全面对齐了所有 Agent 的跳转精度，并补齐了主会话上的各项核心操作能力：
- **全 Agent 与全终端精准跳转**：
  - 修复 `tmux` 跳转只切后台窗格不拉起宿主终端的问题，现在会同步选中 pane 并自动激活外层终端应用；修复 iTerm2 / Terminal.app AppleScript 未命中时误报成功的问题，并补齐 iTerm2 按 TTY 精准定位及 `terminalContext.app` 规范化映射。
  - 新增只读活跃 CLI 进程 TTY/tmux 自动定位：即使未装 Hook，正在运行的 Claude Code / OpenCode / Gemini CLI / Codex CLI 会话也可按工作区目录直达对应终端标签或 tmux 窗格。
  - 完善桌面端应用别名与目录安全策略：兼容 `CodeBuddy CN.app`、`ChatGPT.app`（Codex）、JetBrains 动态识别具体 IDE（GoLand / PyCharm / IntelliJ IDEA / WebStorm 等），避免向 Antigravity 2.0 传入文件夹参数导致弹窗失败，并自动隐藏菜单栏 Popover。
  - 修复在看板视图下从工作回顾、`⌘K`、通知或 Popover 跳转到指定会话时未能自动切回列表并展开定位的问题。
- **主会话完整操作能力**：
  - 在主会话详情操作栏补齐「**打开目录**（Finder）」按钮并校验 `shell.openPath` 返回错误；修复删除会话未同步清理 SQLite 历史导致重启复活的问题；外部审批卡片统一走精准跳转链路；「复制交接包」自动纳入折叠后的多 Agent 协作结果；行内与看板快捷跳转失败时即时给出可见错误提示。
