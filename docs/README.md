# Docs Guide

Use this directory by purpose rather than trying to read everything in one pass.

## Current Baseline

- `docs/context/current-status.md`
  Current shipped behavior (`v1.4.0` baseline), validation status, known gaps, and implementation notes.
- `docs/architecture/design-overview.md`
  Product positioning, trust boundaries, architecture layers, and capability boundaries.
- `docs/model-pricing.json`
  Remote model pricing manifest served by GitHub Pages at `https://shamcleren.github.io/CodePal/model-pricing.json`. Keep this URL aligned with `DEFAULT_MODEL_PRICING_REMOTE_URL` and `config/settings.template.yaml`.
- `docs/model-pricing-maintenance.md`
  Checklist for keeping `model-pricing.json` complete, deduplicated, and aligned with supported agents.

## Planning

- `docs/planning/roadmap-next.md`
  Shipped `v1.4.0` milestones and post-`v1.4.0` product roadmap (English).
- `docs/planning/roadmap-next.zh-CN.md`
  Chinese version of the roadmap.
- `docs/planning/research/deep-research-report.md`
  Background research for local AI coding operations memory, workflow health, and trust boundaries.

## Release

- `docs/release/notes/`
  GitHub Release and in-app update notes (`release-notes-vX.Y.Z.md`); read automatically by the release workflow and `npm run release:cut`.
- `docs/release/release-checklist.zh-CN.md`
  Operator checklist before publishing a release.
- `docs/release/macos-signing-runbook.zh-CN.md`
  macOS signing, notarization, DMG validation, and updater metadata runbook.
- `docs/release/macos-developer-id-setup.zh-CN.md`
  Developer ID certificate setup notes.
- `docs/release/release-assets.md`
  Screenshot and media checklist for README, GitHub Pages, and GitHub Releases.
- `docs/release/release-assets.zh-CN.md`
  Chinese version of the release asset checklist.

## Support

- `docs/support/privacy-and-data.md` / `docs/support/privacy-and-data.zh-CN.md`
- `docs/support/support-scope.md` / `docs/support/support-scope.zh-CN.md`
- `docs/support/troubleshooting.md` / `docs/support/troubleshooting.zh-CN.md`

These are release-facing user documents linked directly from the app and README. Keep them updated whenever data collection, integrations, quotas, CLI, or retention behavior changes.

## Context And Archive

- `docs/context/handoffs/`
  Historical handoffs and narrow implementation notes. Read only when continuing a specific past thread.
- `docs/archive/`
  Historical audits and readiness checklists that are no longer primary operating docs.

## Assets & Product Page

- `docs/assets/icon.png` — App icon used in README and GitHub Pages.
- `docs/assets/codepal-dashboard-preview.png` / `codepal-dashboard-preview-zh.png` — English and Simplified Chinese `v1.4.0` Sessions Overview screenshots (`codepal-dashboard-preview.png` is also mirrored to `hero-main.png` for backward compatibility).
- `docs/assets/quotas-overview.png` / `quotas-overview-zh.png` — English and Simplified Chinese `v1.4.0` Subscription Quotas, burn-rate pacing, and trend chart screenshots.
- `docs/assets/analytics-overview.png` / `analytics-overview-zh.png` — English and Simplified Chinese `v1.4.0` Usage Analytics, Prompt Cache ROI, and trend screenshots.
- `docs/assets/work-review.png` / `work-review-zh.png` — English and Simplified Chinese `v1.4.0` Git-grounded Work Review screenshots.
- `docs/assets/settings-focus.png` / `settings-focus-zh.png` — English and Simplified Chinese `v1.4.0` Settings → Agent Integrations & Read-Only MCP Audit screenshots.
- `docs/index.html` — Static GitHub Pages product page served at `https://shamcleren.github.io/CodePal/`.
- `design/codepal-icon-redesign/` — App and macOS menu bar icon vector sources.
- `promo/remotion-codepal/` — Optional Remotion promo video source; regenerate sanitized input frames via `npm run build && npm run promo:capture`.

Avoid adding new top-level docs unless they are stable entry points. Prefer `architecture/`, `planning/`, `release/`, `support/`, `context/`, or `archive/`.
