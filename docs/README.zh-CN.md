# 文档索引

这个目录按用途组织，建议按需查阅而非一次性通读。

## 当前基线

- `docs/context/current-status.md`
  当前已交付行为（`v1.4.0` 基线）、验证状态与已知缺口。
- `docs/architecture/design-overview.md`
  产品定位、隐私与信任边界、架构分层与能力范围。
- `docs/model-pricing.json`
  由 GitHub Pages 托管的远程模型价格清单（`https://shamcleren.github.io/CodePal/model-pricing.json`）。
- `docs/model-pricing-maintenance.md`
  维护模型价格表的检查清单。

## 规划

- `docs/planning/roadmap-next.md`
  `v1.4.0` 已交付里程碑及后续规划（英文）。
- `docs/planning/roadmap-next.zh-CN.md`
  同一份路线图的中文版本。
- `docs/planning/research/deep-research-report.md`
  早期产品方向调研资料。

## 发版

- `docs/release/notes/`
  GitHub Release 与应用内更新使用的发行说明（`release-notes-vX.Y.Z.md`），由发版工作流和 `npm run release:cut` 自动校验与读取。
- `docs/release/release-checklist.zh-CN.md`
  正式发版前的维护者检查清单。
- `docs/release/macos-signing-runbook.zh-CN.md`
  macOS 签名、公证、DMG 校验与更新元数据操作手册。
- `docs/release/macos-developer-id-setup.zh-CN.md`
  Developer ID 证书准备说明。
- `docs/release/release-assets.md` / `docs/release/release-assets.zh-CN.md`
  README、GitHub Pages 与发版页截图/视觉资产规范。

## 用户支持

- `docs/support/privacy-and-data.md` / `docs/support/privacy-and-data.zh-CN.md`
- `docs/support/support-scope.md` / `docs/support/support-scope.zh-CN.md`
- `docs/support/troubleshooting.md` / `docs/support/troubleshooting.zh-CN.md`

这些文档同时被应用内设置页与 README 直接引用。凡涉及数据读取、集成范围、订阅额度、CLI 或保留策略变更，需同步维护。

## 上下文与归档

- `docs/context/handoffs/`
  历史阶段 handoff 与局部实现记录。
- `docs/archive/`
  历史审计与早期准备度清单，不再作为当前主入口。

## 视觉资产与产品页

- `docs/assets/icon.png` — README 与产品页使用的应用图标。
- `docs/assets/codepal-dashboard-preview.png` / `codepal-dashboard-preview-zh.png` — 英文与简体中文 `v1.4.0` 会话总览主图（英文图同步镜像到 `hero-main.png` 保持旧链接兼容）。
- `docs/assets/quotas-overview.png` / `quotas-overview-zh.png` — 英文与简体中文 `v1.4.0` 订阅额度、燃速预测与趋势图截图。
- `docs/assets/analytics-overview.png` / `analytics-overview-zh.png` — 英文与简体中文 `v1.4.0` 用量分析与缓存省钱 ROI 截图。
- `docs/assets/work-review.png` / `work-review-zh.png` — 英文与简体中文 `v1.4.0` Git 成果关联工作回顾截图。
- `docs/assets/settings-focus.png` / `settings-focus-zh.png` — 英文与简体中文 `v1.4.0` 设置 → Agent 接入与只读 MCP 审计截图。
- `docs/index.html` — 静态 GitHub Pages 产品页（`https://shamcleren.github.io/CodePal/`）。
- `design/codepal-icon-redesign/` — 应用图标与 macOS 菜单栏图标矢量源稿。
- `promo/remotion-codepal/` — 可选 Remotion 宣传视频工程；运行 `npm run build && npm run promo:capture` 可重新生成脱敏截图素材。

避免继续向 `docs/` 顶层新增普通文档，优先按类别归入 `architecture/`、`planning/`、`release/`、`support/`、`context/` 或 `archive/`。
