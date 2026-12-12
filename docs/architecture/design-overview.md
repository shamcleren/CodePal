# Design Overview

## What CodePal Is

CodePal is a **local-first Mission Control and Agent Observability layer** for heavy multi-agent developers on macOS.

Modern engineering workflows no longer live inside a single AI IDE. Developers routinely run **3–5 coding agents in parallel** — Claude Code in terminals, Codex CLI / App on background branches, Cursor or JetBrains for interactive editing, Antigravity / Gemini for exploration, and CodeBuddy for enterprise repositories. Frontier labs each build closed single-vendor command centers, leaving cross-agent attention, quota pacing, cost/cache auditing, and engineering work memory fragmented.

CodePal sits above all of them as a **non-intrusive, zero-proxy, personal-first desktop layer** that combines:

1. **Ambient Entry (Menu Bar + Popover + `⌘K` Palette)**: glanceable live running/attention status + pinned subscription quotas in the macOS menu bar, an instant Popover for 1-click session jump without window switching, and an in-app command palette over local session memory.
2. **Live Mission Control (`Sessions`)**: project-scoped list and board with shared filters, priority Attention Queue, real-time anomaly diagnostics (tool retry loops, cache-hit collapse, context cliff, cost spikes), Git branch/worktree awareness + concurrent-workspace collision alerts, and 1-click cross-agent Handoff Pack export.
3. **Subscription Quota & Burn-Rate Guard (`Quotas`)**: official CLI / status-derived remaining allowances across Claude Code, Codex, Cursor, and Antigravity, native macOS menu bar stacked pins, 24h/7d/30d burn curves, deterministic burn-velocity / time-to-exhaustion (TTE) pacing forecasts, and threshold/reset alerts.
4. **Local Agent Observability (`Analytics` + Session Trace Analysis)**: Langfuse-inspired per-turn trace inspection (latency, TTFT, tokens, cost, tool P50/P95 & error rates), Prompt Cache Savings ROI, multi-dimensional LTTB trend charts, remote-synced model pricing trends, and offline HTML reports.
5. **Engineering Work Memory (`Work Review`)**: project-grouped daily timeline pairing observed sessions with read-only local Git commits/diff stats, SQLite FTS5 full-text memory search across past conversations, and 1-click deterministic standup/weekly Markdown exports.

## Trust & Privacy Boundaries

CodePal is deliberately **stronger on visibility, diagnostics, and local memory than on intrusive execution control**:

- **Zero request proxy**: the earlier Provider Gateway / HTTP proxy and remote LLM report path were retired in v1.3.19+. CodePal never intercepts inference traffic or stores upstream API keys to proxy models.
- **Native flow untouched**: approvals, tool execution, and prompts stay inside Claude Code / Codex / Cursor / Antigravity / CodeBuddy. CodePal never blocks or intercepts native approval loops.
- **Gracefully degradable (fail-open)**: hooks, transcript watchers, official CLI quota checks, and read-only Git probes fail open. Closing or crashing CodePal never stalls an active coding agent.
- **Local-first by default**: session transcripts, token history, quota samples, and Git metadata stay in local SQLite (`~/Library/Application Support/CodePal/history.sqlite`) with explicit retention and redaction controls.
- **No bossware**: workflow-health, cache efficiency, and tool friction diagnostics exist strictly to help individual developers eliminate waste and stall time — never for team leaderboards or developer scoring.

## Architecture Shape

CodePal follows a single normalized local pipeline:

`hooks / transcript watchers / official CLI quota readers / read-only git probe -> main process ingress & services -> sessionStore + usageStore + historyStore (SQLite + FTS5) -> Electron IPC -> renderer workspace & tray popover`

Main responsibilities:

- `src/adapters/`
  Normalize upstream agent-specific hooks, logs, and transcripts into shared `SessionRecord` / `ActivityItem[]` semantics.
- `src/main/`
  - `ingress/`, `hook/`, `claude/`, `codex/`, `codebuddy/`, `jetbrains/`, `antigravity/`: live agent ingestion and transcript parsing.
  - `session/`: `sessionStore`, `actionBroker`, adaptive polling, broadcast throttling.
  - `usage/`: `usageStore`, official CLI quota readers (`accountQuotaCli`, `cursorCliQuota`, `claudeQuotaService`, `accountQuotaRuntime`), menu bar formatter (`accountQuotaMenu`), quota burn-rate calculations.
  - `history/`: SQLite `historyStore` (sessions, activities, FTS5 search, token usage, quota samples, model pricing), `usageBackfill`, `projectAttribution`, `sessionActivityAnalysis` (Langfuse-style per-turn trace & tool stats).
  - `git/`: read-only cached local Git context probe (branch, worktree detection, dirty state, daily commit/diff correlation).
  - `tray/` & `window/`: 2x template bitmap renderer (`quotaTrayImage`) with live session badge + stacked quota pins, main workspace window (`960×790` responsive), and lightweight macOS Menu Bar Popover window.
  - `jump/`, `notification/`, `integrations/`, `pricing/`, `report/`, `update/`: click-to-jump dispatch, native macOS notifications, safe config diagnostics/repair, remote pricing manifest sync, HTML export, signed auto-updates.
- `src/shared/`
  Shared types and pure deterministic domain engines: `sessionDiagnostics` (tool thrash, cache drop, context cliff, cost spike), `quotaPacing` (burn velocity & TTE), `handoffPack` (cross-agent context export), `workItems`, `capabilityResolver`, `currency`, `modelPricing`, `projectAttribution`.
- `src/renderer/`
  React 19 desktop UI with semantic theme tokens (`graphite-ops` dark / `paper-ops` light, `Follow system`), bilingual i18n (`en` / `zh-CN`), 4-view workspace (`Sessions`, `Quotas`, `Analytics`, `Work Review`), `⌘K` Command Palette, Settings drawer, and compact Popover view.

## Capability Layers

### 1. Live Ingestion & Normalization Layer
- Hook ingress (TCP / Unix socket, fail-open executable entrypoint) + file watchers (`~/.claude/projects`, `~/.codex/sessions`, `~/.codebuddy/projects`, JetBrains CodeBuddy plugin, Antigravity transcripts).
- Subagent/subexecution folding (e.g., Codex subagents merged into parent sessions) and stable project attribution locked on first valid resolution.

### 2. Subscription Quota & Pacing Layer
- Official local CLI / status-line readers for **Claude Code**, **Codex**, **Cursor**, and **Antigravity** (no browser cookie scraping, no synthetic model calls).
- Unified pin preferences shared across the macOS Menu Bar bitmap, `Sessions` quota strip, and `Quotas` page.
- Local SQLite 30-day quota sample history enabling burn-velocity & Time-to-Exhaustion (TTE) vs reset pacing forecasts and proactive threshold/reset notifications.

### 3. Local Agent Observability & Live Diagnostics Layer
- Deterministic real-time detectors over active sessions and token telemetry:
  - **Tool Thrash** (≥ 3 consecutive tool errors or ≥ 4 failures in the last 6 tool results)
  - **Cache Drop** (prompt cache hit rate < 25% on ≥ 20K tokens across ≥ 6 activity items)
  - **Context Cliff** (context pressure ≥ 85% warning / ≥ 95% critical)
  - **Cost Spike** (session spend ≥ \$5 warning / ≥ \$10 critical)
- Langfuse-inspired per-turn Trace Analysis dialog (`SessionAnalysisDialog`): turn latency/tokens/cost bar comparison, P50/P95 turn latency, median TTFT, paired tool waterfall spans, and per-tool call/error/latency statistics.
- Prompt Cache Savings ROI and multi-dimensional Analytics (`today`/`7d`/`30d`/`custom`, `minute`/`hour`/`day` LTTB trends, remote-synced model pricing trends, CNY/USD display).

### 4. Engineering Memory & Non-Intrusive Action Layer
- Capability-gated `ActionBroker`: reliable click-to-jump (`tmux`, WezTerm, kitty, iTerm2, Ghostty, IDE fallback), 1-click **Cross-Agent Handoff Pack** (Markdown with optional redaction), list-level delete, and integration repair.
- Read-only local Git context correlation: branch/worktree badge on live sessions, concurrent-workspace collision warning, and daily commit/diff correlation inside `Work Review` plus 1-click Markdown standup/weekly report copy.
- SQLite FTS5 full-text memory search accessible from the `⌘K` Command Palette.

### 5. Opt-In & Deferred Layers
- **Outbound OTLP trace export** is separately opt-in. It can include prompts, responses and tool data. See [privacy and data boundaries](../support/privacy-and-data.md).
- **Local OTLP Receiver (Shipped in `v1.4.0`, Opt-in)**: loopback-only (`127.0.0.1:43180`, disabled by default) OTLP/HTTP JSON telemetry ingest for OTel-capable coding agents.
- **ACP Quick-Handoff Sessions (Deferred)**: strictly opt-in CodePal-owned ACP sessions without modifying observe-only native sessions.
- **Shared Ops Visibility / Cloud Sync (Deferred)**: remains explicitly deferred until individual local-first value is deeply established and an updated opt-in privacy model is designed.

## Source Of Truth

1. `README.md` / `README.zh-CN.md` — user-facing overview and install instructions
2. `docs/architecture/design-overview.md` — product positioning, trust boundaries, and architecture layers
3. `docs/context/current-status.md` — shipped implementation baseline, validation status, and active gaps
4. `docs/planning/roadmap-next.md` / `roadmap-next.zh-CN.md` — prioritized wave roadmap
