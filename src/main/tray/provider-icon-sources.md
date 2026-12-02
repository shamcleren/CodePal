# Quota provider marks

The Sessions strip uses the original provider app icons. Cursor and Antigravity
come from the macOS bundles (`Cursor.icns`, `icon.icns`). Codex reuses the
existing OpenAI app icon in `src/renderer/assets/codex-app-icon.png`.

`quotaProviderMarks.ts` contains 32×46 alpha masks derived from crops of the
same icon artwork, with the rounded tile removed so macOS can tint the marks
as template images. Provider marks are not loaded from Magpie.
