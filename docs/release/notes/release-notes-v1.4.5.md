## Precise Codex Session Deep-Link Jump & Calm Overview Scrolling · Codex 精准会话直达跳转与概览态稳定滚动

- **Precise Codex Thread Deep-Link Jump (`codex://threads/<uuid>`)**: Upgraded Codex session jump across Mission Control (list, board, action bar) and the Menu Bar Popover to open the exact Codex desktop thread via `codex://threads/<session-uuid>` whenever a valid thread UUID is available, while preserving terminal-pane focus priority (`tmux`, WezTerm, kitty, iTerm2, Terminal.app) for Codex CLI sessions and safe fallback to app activation.
- **Zero Scroll Hijacking in Summary Overview Mode**: Disabled automatic upward history prefetching, scroll-anchoring jumps, and "Back to latest" controls while viewing the summary-first Session overview; moved the older-history status bar and explicit "Load older" button cleanly inside the expanded raw log view, and immediately cancel expand-time `ResizeObserver` anchoring on user wheel/touch scrolling.

中文｜CodePal v1.4.5 重点优化了 Codex 会话直达跳转精度与概览模式下的滚动交互体验：
- **Codex 精准会话直达跳转（`codex://threads/<uuid>`）**：在会话列表、态势看板、详情操作栏与菜单栏 Popover 中点击跳转 Codex 会话时，自动通过 macOS 深链 `codex://threads/<uuid>` 直达对应的具体会话线程（而非仅激活应用）；同时保持终端窗格优先策略（`tmux` / WezTerm / kitty / iTerm2 / Terminal.app），并在非 UUID 或无深链场景下平滑回退至应用激活。
- **概览态彻底消除滚动抖动与误触发加载**：在默认摘要概览模式下关闭上滑自动翻页预加载、滚动锚点回拉与“回到最新”按钮；将“上滑或点击加载更早历史”状态栏收进展开后的原始记录视图内，并在用户手动滚轮或触控板滚动时立即取消展开过渡期的自动滚底监听。
