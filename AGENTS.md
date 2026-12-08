# CodePal Agent Guide

This repository relies on the local superpowers workflow and strict local-first, non-intrusive product guardrails.

## Start Every Session

1. Read `README.md`.
2. Read `docs/architecture/design-overview.md`.
3. Read `docs/context/current-status.md`.
4. Read `docs/planning/roadmap-next.md` for active priorities and scope boundaries.
5. For larger changes, check `docs/README.md` before editing code.

## Project Goal

CodePal is a **local-first Mission Control and Agent Observability layer** for heavy multi-agent developers on macOS.
It unites four local surfaces without acting as a proxy, approval interceptor, or replacement IDE:

1. **Live Mission Control (`Sessions` + Menu Bar Popover)**: unified multi-agent session status, attention queue, live anomaly diagnostics, Git worktree/collision context, and click-to-jump back to the native tool.
2. **Subscription Quota & Burn-Rate Guard (`Quotas` + Native Menu Bar Pins)**: official CLI/status-derived remaining allowances, 24h/7d/30d quota trend curves, burn-rate pacing (time-to-exhaustion vs reset), and low/reset alerts.
3. **Local Agent Observability (`Analytics` + Session Trace Analysis)**: Langfuse-inspired per-turn trace timelines (latency, TTFT, tokens, cost, tool P50/P95 & error rates), prompt cache savings ROI, model pricing history, and offline HTML reports.
4. **Engineering Work Memory (`Work Review` + Full-Text Memory Search)**: project-attributed daily work review paired with local Git outcomes, SQLite FTS5 memory search (`⌘K`), and deterministic standup/handoff Markdown export.

## Current Baseline

- Shipped release baseline: **v1.3.34** (`origin/main`)
- Desktop stack: Electron + React 19 + TypeScript + electron-vite + Vitest + Tailwind CSS
- Supported agents: Cursor, Claude Code (plus Qoder / Qwen / Factory hook-compatible forks), Codex, Antigravity (Gemini), CodeBuddy, and GoLand / PyCharm (shared CodeBuddy JetBrains path)
- Request proxy / Provider Gateway and remote LLM report generation have been **retired**; startup only attempts safe restoration of legacy routes if still selected
- Native sessions remain observe-only for approvals and prompt execution; CodePal never blocks or intercepts native agent loops

## Commands

Run these from the repository root:

```bash
npm ci
npm run dev
npm test
npm run test:e2e
npm run lint
npm run build
npm run pricing:check
npm run verify:gate
npm run release:cut -- 1.4.0 --commit --push
```

### Zero-Regression Automated Release Pipeline

- Every feature or optimization PR/commit must pass `npm run verify:gate` (ESLint + `pricing:check` + CLI smoke + full Vitest suite + production build + Electron E2E + `git diff --check`).
- GitHub Actions enforces:
  - `CI` (`ci.yml`): lint, pricing manifest check, CLI smoke, unit/integration tests, production build, and tag metadata consistency check.
  - `E2E` (`e2e.yml`): full macOS Electron Playwright E2E suite on both `pull_request` and `push` to `main`.
  - `Release` (`release.yml`): runs the full `verify:gate` (including Electron E2E + version/release-notes consistency check) BEFORE signed & notarized `dist:mac` packaging, verifies both local and re-downloaded GitHub assets (`codesign` + `spctl` + `latest-mac.yml`), and only then publishes `--draft=false --latest`.
- Use `npm run release:cut -- <version> [--commit] [--push]` to atomically bump `package.json`, `package-lock.json`, and `packaging/homebrew/codepal.rb`, validate `docs/release/notes/release-notes-v<version>.md`, run the full regression gate, and tag/push safely.

## Guardrails

- **Non-intrusive & zero-proxy**: never intercept native approvals, inject prompts into unowned native sessions, or re-introduce a local HTTP inference proxy.
- **Fail-open everywhere**: hooks, file watchers, CLI quota readers, and read-only Git probes must never stall or degrade the user's coding agents.
- **Shared model over renderer forks**: keep `src/shared/`, `src/main/`, and `src/renderer/` aligned; push agent-specific normalization to `src/adapters/` and `src/main/`.
- **Bilingual + semantic themes**: preserve English & Simplified Chinese (`src/renderer/i18n.tsx`) and both semantic themes (`graphite-ops` dark / `paper-ops` light) without hard-coded raw colors.
- **Model pricing manifest**: keep model pricing remotely manageable through `https://shamcleren.github.io/CodePal/model-pricing.json`; if pricing changes, follow `docs/model-pricing-maintenance.md`, update `docs/model-pricing.json`, run `npm run pricing:check`, and keep `DEFAULT_MODEL_PRICING_REMOTE_URL` plus `config/settings.template.yaml` aligned.
- **No bossware**: measure workflow health, quota pacing, cache efficiency, and tool friction for the individual developer — never team rankings or developer productivity scoring.
- Do not vendor external skill libraries into this repo; keep only project-local guidance here.

## Active Priorities

- **Wave 1 (`v1.4.0`)**: unify Claude Code into Subscription Quotas + Menu Bar pins; add quota burn-rate pacing (TTE vs reset) and threshold/reset notifications; promote live diagnostic engine (Tool Thrash, Cache Drop, Context Cliff, Cost Spike) + Prompt Cache Savings ROI; add 1-click cross-agent Handoff Pack export.
- **Wave 2 (`v1.5.0`)**: add macOS menu bar live status indicator + interactive Popover; add read-only Git branch/worktree awareness and same-workspace concurrent-agent collision warning; correlate Work Review with local Git commits/diffs + 1-click Markdown standup export; add SQLite FTS5 full-text memory search + `⌘K` Command Palette.
- **Wave 3 (`v1.6.0`)**: cross-session Tool/MCP observability rankings, read-only Agent Environment & MCP audit, OpenCode + Gemini CLI + Claude Agent Teams hierarchy, optional local OTLP receiver, and Homebrew Cask / companion CLI.
