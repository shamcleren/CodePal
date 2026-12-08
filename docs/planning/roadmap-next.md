# Roadmap Next

## Purpose

This roadmap guides CodePal's evolution beyond the **v1.3.34** baseline into the definitive **local-first Mission Control & Agent Observability layer** for multi-agent developers on macOS.

## Product Positioning

CodePal sits above fragmented first-party AI tools (Claude Code, Codex, Cursor, Antigravity, CodeBuddy, JetBrains, and emerging CLI agents) without replacing them or intercepting their requests.

**CodePal is:**
- A **lightweight ambient companion** (macOS menu bar live status + interactive Popover + `⌘K` Command Palette)
- A **cross-agent mission control panel** (Attention Queue, live anomaly diagnostics, Git worktree/collision awareness, click-to-jump, 1-click cross-agent Handoff Pack)
- A **unified subscription quota & burn-rate navigator** (Claude Code + Codex + Cursor + Antigravity, pacing forecasts, threshold/reset alerts)
- A **local-first Langfuse-grade observability tool for coding agents** (per-turn trace spans, P50/P95 latency, tool error rates, Prompt Cache ROI)
- An **engineering work memory layer** (Work Review correlated with local Git commits/diffs, SQLite FTS5 full-text search, deterministic standup/weekly Markdown export)

**CodePal is not:**
- A local HTTP request proxy / API router (retired in v1.3.19+)
- A native approval interceptor or replacement IDE
- An autonomous background scheduler / auto-merger
- Bossware or a developer productivity-scoring dashboard

## Execution Waves

### Wave 0: Baseline & Narrative Alignment (Complete)
- Reconcile `AGENTS.md`, `design-overview.md`, `current-status.md`, and `roadmap-next.md` with the real `v1.3.34` architecture (retired Provider Gateway, 4-view workspace, official subscription quotas, Antigravity transcripts, Langfuse-inspired Session Analysis).

### Wave 1 (`v1.4.0`): Quota Completeness, Live Diagnostics & Cross-Agent Handoff (Implemented on branch)
1. **Unify Claude Code into Subscription Quotas**:
   - Promote `claude` into `ACCOUNT_QUOTA_PROVIDERS` alongside `codex`, `cursor`, and `antigravity`.
   - Bridge live and cached Claude statusLine `rate_limits` (5h / 7d windows) into `AccountQuotaDashboard`, `PinnedQuotaStrip`, macOS Menu Bar pins, and `AccountQuotaTrend`.
2. **Quota Burn-Rate Pacing (TTE) & Smart Alerts**:
   - Compute deterministic burn velocity (`%/hour`) and projected Time-to-Exhaustion vs Reset Countdown from SQLite `AccountQuotaSample` history.
   - Surface pacing status (`safe` / `fast` / `critical`), a "Healthiest Quota Pool" recommendation bar, and optional macOS notifications for low-quota thresholds and quota resets.
3. **Real-Time Session Diagnostic Engine & Cache ROI**:
   - Automatically detect and surface 4 deterministic signals on session rows and the Attention Queue:
     - **Tool Thrash**: repeated consecutive tool errors (≥ 3)
     - **Cache Drop**: low prompt cache hit rate (< 30% on multi-turn runs)
     - **Context Cliff**: context pressure ≥ 85%
     - **Cost Spike**: session spend exceeding threshold
   - Add direct **Trace Analysis** button on session rows and a **Prompt Cache Savings ROI** metric card in Analytics.
4. **1-Click Cross-Agent Handoff Pack**:
   - Generate deterministic, redaction-aware Markdown context briefs (project, Git branch, objective, key touched files, recent progress, last error) from any session so users can switch agents seamlessly when hitting quota caps or context cliffs.

### Wave 2 (`v1.5.0`): Ambient Entry, Git Grounding & Full-Text Engineering Memory (Implemented on branch)
1. **macOS Menu Bar Live Status & Interactive Popover**:
   - Upgrade menu bar rendering to pair live running / needs-attention status indicators with pinned quota bars.
   - Left-click opens a sleek ~380px Popover showing Needs Attention (1-click Jump), Running Agents, Quota Pacing bars, and Quick Actions (`Open Workspace`, `Copy Standup`, `Refresh Quotas`).
2. **Read-Only Git Branch / Worktree Awareness & Collision Detection**:
   - Lightweight cached read-only Git probe for known session `projectPath`s: branch name, worktree identity, dirty state.
   - Display branch badges on session rows and alert when ≥ 2 active running sessions operate inside the same physical working tree (file-overwrite collision risk).
3. **Git-Grounded Work Review & Deterministic Standup Export**:
   - Correlate daily project groups in `Work Review` with local Git commits and diff stats (`commits · files · +ins/-del`).
   - Add 1-click Copy Standup / Weekly Summary Markdown with optional path/secret redaction.
4. **SQLite FTS5 Memory Search & `⌘K` Command Palette**:
   - Index normalized session titles, prompts, tool calls, and assistant summaries with SQLite FTS5.
   - Add a `⌘K` Command Palette for instant cross-history search, session jump, view switching, and quick exports.

### Wave 3 (`v1.6.0`): Cross-Session MCP/Tool Observability & Ecosystem Expansion (Implemented on branch)
1. **Global Tool & MCP Reliability Rankings** in Analytics (cross-session P50/P95 latency, error rate, total wait time per tool/MCP server).
2. **Read-Only Agent Environment Auditor** in Settings → Integrations (unified MCP config inventory, hook health, factual Agent Capability Coverage Matrix).
3. **2026 Agent Expansion**: OpenCode adapter, Gemini CLI adapter, and Claude Code Agent Teams / Subagent hierarchy grouping.
4. **Standardized Ingestion & Distribution**: opt-in local OTLP/HTTP receiver for OTel-capable coding agents, companion CLI (`codepal status` / `quota` / `digest`), Homebrew Cask, and 30-second first-run auto-discovery onboarding.

## Explicitly Deferred
- Local inference proxy / multi-provider API routing
- Native approval interception or unowned-session text injection
- Autonomous execution queues / auto-merge / auto-approval
- Team surveillance, developer productivity scoring, or cloud sync without a redesigned opt-in privacy contract
