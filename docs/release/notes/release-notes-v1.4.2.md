## macOS Menu Bar Status Item Stability · macOS 菜单栏状态图标稳定性修复

- **Persistent Menu Bar Tray Identity (`NSStatusItem.autosaveName`)**: Passed a stable RFC 4122 UUID (`CODEPAL_TRAY_GUID`) when creating the Electron `Tray` so macOS ControlCenter persists CodePal's independent menu bar identity and position across relaunches and sibling menu bar toggles (preventing CodePal's tray icon from disappearing when toggling neighboring third-party apps on macOS 26+).

中文｜CodePal v1.4.2 为 Electron `Tray` 增加了固定 RFC 4122 UUID（`CODEPAL_TRAY_GUID`，对应 macOS 的 `NSStatusItem.autosaveName`），让系统 `ControlCenter` 持久化记住 CodePal 的独立菜单栏身份与位置，修复在 macOS 26+ 中开关相邻第三方菜单栏图标或菜单栏重排时 CodePal 图标连带消失的问题。
