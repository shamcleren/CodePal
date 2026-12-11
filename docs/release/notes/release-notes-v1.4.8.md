## External Display Top-Bar Guard & Non-Activating Menu Bar Popover · 外接屏顶部防遮挡与无感菜单栏弹窗

- **Fixed Top Window Clipping on Multi-Display macOS**: Added `resolveEffectiveWorkArea` to detect secondary monitors where macOS reports `workArea.y === bounds.y` (0 top inset) while Window Server still renders a 30–33px menu bar, reserving the menu bar inset on show, maximize, restore, focus, move, resize, and display changes so traffic lights and the top drag bar are never hidden under the macOS menu bar.
- **Zero Main-Window Jump on Menu Bar Click**: Switched macOS Menu Bar Popover presentation from `show()` to `showInactive()` on the `NSPanel` so clicking the menu bar icon never activates `NSApp` or causes the background main window to jump or flicker in z-order, while auto-hiding the popover when the main window regains focus.
- **Antigravity Jump Improvements**: Added live `agy` CLI terminal process TTY/tmux discovery so Antigravity CLI sessions jump directly to their exact terminal tab/pane, and clarified the capability hint for Antigravity Desktop (`Antigravity.app`), which does not yet expose a public per-conversation deep-link URI.

中文｜CodePal v1.4.8 修复了外接显示器主窗顶部遮挡与点击状态栏导致主窗跳动的问题，并补充了 Antigravity CLI 精准定位：
- **彻底修复外接屏主窗顶部被 macOS 菜单栏遮挡**：定位到 macOS 26 外接显示器上系统 `NSScreen.visibleFrame` 返回 `0px` 顶部安全区、但 Window Server 实际仍绘制 30px 菜单栏的问题，导致红绿灯与顶部拖拽条被菜单栏吞掉。新增 `resolveEffectiveWorkArea` 自动按主屏菜单栏高度预留安全顶距，并在显示、最大化、还原、聚焦、移动、缩放与切屏时持续护栏。
- **点击 macOS 状态栏不再导致主窗跳动**：将菜单栏 Popover 弹出方式改为 macOS 非激活 `showInactive()`（配合 `NSPanel`），点击状态栏不再触发 App 激活或主窗层级抖动；同时在点击回主窗时自动收起 Popover。
- **Antigravity 跳转完善**：为 `agy` CLI 会话补齐活跃终端 TTY / tmux 窗格精准定位，并明确提示 Antigravity 桌面端（`Antigravity.app`）暂未公开单会话深链协议（目前桌面端仅支持激活窗口）。
