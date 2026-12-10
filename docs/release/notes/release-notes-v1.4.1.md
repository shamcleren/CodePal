## Menu Bar Quota Reliability & Polish · 菜单栏额度稳定性与体验修复

- **Antigravity & Codex Menu Bar Resilience**: Increased the `agy /usage` lookup timeout from 8s to 20s, preserved the last valid reading as bounded `stale` (up to 1 hour, capped at reset) on transient timeouts instead of flashing `—` in the macOS menu bar, and added 1-minute retry recovery.
- **Settings Localization Polish**: Localized the build runtime badge in Settings → Agent Integrations so English users no longer see a Chinese dev-build label.
- **Documentation & Visual Alignment**: Added repository `LICENSE`, refreshed pure English and Simplified Chinese `v1.4.0` screenshots, and aligned bilingual READMEs, GitHub Pages, and support docs.

中文｜CodePal v1.4.1 修复了 Antigravity（及 Codex）在 macOS 菜单栏偶发变为 `—` 的问题：将 `agy /usage` 查询超时由 8 秒提升至 20 秒，单次瞬时超时时保留有界 `stale` 读数（最长 1 小时且不超过重置时间）并在 1 分钟后自动快速重试，不再立刻清空菜单栏；同时修复了英文界面设置页构建标签混入中文的问题，并完成双语 README、中英文分语言截图、产品页与支持文档的全面对齐。
