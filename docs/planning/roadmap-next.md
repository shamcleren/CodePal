# Roadmap Next

## Purpose

This roadmap separates the original v1.4.0 milestones from ongoing development. See the [latest release](https://github.com/shamcleren/CodePal/releases/latest) for shipped changes and the [product tour](https://shamcleren.github.io/CodePal/) for a preview of main.

## Product Positioning

CodePal sits above fragmented first-party AI tools (Claude Code, Codex, Cursor, Antigravity, CodeBuddy, JetBrains, OpenCode, and Gemini CLI) without replacing them or intercepting their requests.

**CodePal is:**
- A **lightweight ambient companion** (macOS menu bar live status + interactive Popover + `⌘K` Command Palette)
- A **cross-agent mission control panel** (Attention Queue, live anomaly diagnostics, Git worktree/collision awareness, click-to-jump, 1-click cross-agent Handoff Pack)
- A **unified subscription quota & burn-rate navigator** (Claude Code + Codex + Cursor + Antigravity, 24h/7d/30d burn curves, pacing forecasts, threshold/reset alerts)
- A **local-first Langfuse-style observability tool for coding agents** (per-turn trace spans, P50/P95 latency, TTFT, Global Tool & MCP Reliability Rankings, Prompt Cache Savings ROI)
- An **engineering work memory layer** (Work Review correlated with local Git commits/diffs, SQLite FTS5 full-text search, deterministic standup/range Markdown export)

**CodePal is not:**
- A local HTTP request proxy / API router (retired in v1.3.19+)
- A native approval interceptor or replacement IDE
- An autonomous background scheduler / auto-merger
- Bossware or a developer productivity-scoring dashboard

## Shipped in `v1.4.0` (Waves 0–3 Complete on `main`)

1. **Wave 0 — Baseline & Narrative Alignment**:
   - Reconciled docs and product architecture around the zero-proxy 4-view workspace (`Sessions`, `Quotas`, `Analytics`, `Work Review`), official subscription quotas, Antigravity transcripts/usage, and Langfuse-style Session Analysis.
2. **Wave 1 — Quota Completeness, Live Diagnostics & Cross-Agent Handoff**:
   - Unified **Claude Code** (`statusLine` `rate_limits`) alongside Codex, Cursor, and Antigravity in Quotas, menu bar pins, and trend charts.
   - Added deterministic burn-rate pacing (TTE vs reset countdown), healthiest-pool recommendation bar, and low/reset macOS notifications.
   - Added real-time deterministic session diagnostics (Tool Thrash, Cache Drop, Context Cliff ≥ 85%, Cost Spike), direct Trace Analysis buttons, Prompt Cache Savings ROI, and 1-click redacted cross-agent Handoff Packs.
3. **Wave 2 — Ambient Entry, Git Grounding & Full-Text Memory**:
   - Added macOS menu bar live status indicators + interactive left-click Popover.
   - Added lock-free read-only Git context (`GIT_OPTIONAL_LOCKS=0`), branch/worktree badges, and same-workspace concurrent-agent collision alerts.
   - Correlated `Work Review` with daily local Git commits & diff stats, added 1-click redacted Standup / Range Markdown export, SQLite FTS5 full-text search, and the `⌘K` Command Palette.
4. **Wave 3 — Cross-Session MCP/Tool Observability & Ecosystem Expansion**:
   - Added Global Tool & MCP Reliability Rankings in Analytics.
   - Added Read-Only Agent Environment & MCP Auditor with factual Agent Capability Matrix in Settings → Agent Integrations.
   - Added OpenCode watcher/adapter, Gemini CLI watcher/adapter, and Claude Code Agent Teams subagent folding.
   - Added opt-in loopback-only OTLP/HTTP JSON receiver (`127.0.0.1:43180`), zero-dependency `codepal` Companion CLI, first-run auto-discovery onboarding, and Homebrew Cask template.

## Post-`v1.4.0` Priorities

### 1. Multi-Agent Calibration & Trace Fidelity
- Expand real-session fixture coverage and transcript/tool-span normalization for OpenCode, Gemini CLI, Antigravity, and Claude Code Agent Teams subagent hierarchies.
- Improve click-to-jump reliability for terminal-hosted and partial-jump agents (Antigravity, OpenCode, Gemini CLI).

### 2. Packaging, Companion CLI & Distribution
- Bundle the `codepal` CLI entrypoint inside macOS release packages with an optional "Install `codepal` CLI to PATH" helper.
- Publish and automate an official Homebrew Cask tap synced with `release:cut` / GitHub Releases.

### 3. Deeper Local Observability & Popover Ergonomics
- Add cross-session trace comparison and configurable anomaly-diagnostic thresholds in Preferences.
- Refine Menu Bar Popover quick actions (e.g., direct handoff copy, quick filter by Attention / Running).
- Keep automated `verify:gate` (lint + pricing + CLI smoke + Vitest + production build + Electron E2E) green across every change.

### 4. Opt-In CodePal-Owned ACP Sessions (Deferred)
- Keep observed external native sessions strictly read-only.
- Evaluate explicit user-started, CodePal-owned ACP handoff sessions only after local mission-control and observability workflows mature further.

## Explicitly Deferred

- Local inference proxy / multi-provider API routing
- Native approval interception or unowned-session text injection
- Autonomous execution queues / auto-merge / auto-approval
- Team surveillance, developer productivity scoring, or cloud sync without a redesigned opt-in privacy contract
