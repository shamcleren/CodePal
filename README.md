<h1 align="center">
  <img src="docs/assets/icon.png" width="56" alt="CodePal icon" valign="middle" />
  <span valign="middle">CodePal</span>
</h1>

<p align="center"><strong>Local-first Mission Control & Agent Observability for multi-agent developers — live sessions, macOS menu bar Popover, unified subscription quota pacing, Langfuse-style tracing, and Git-grounded work memory.</strong></p>

<p align="center">
  <a href="#install"><img src="https://img.shields.io/badge/platform-macOS%20(arm64)-blue" alt="platform macOS arm64" /></a>
  <a href="https://github.com/shamcleren/CodePal/releases"><img src="https://img.shields.io/github/v/release/shamcleren/CodePal?label=version&color=green" alt="latest release version" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-yellow" alt="MIT license" /></a>
  <a href="https://github.com/shamcleren/CodePal"><img src="https://img.shields.io/github/stars/shamcleren/CodePal?style=flat&label=stars" alt="GitHub stars" /></a>
  <br/>
  <a href="https://github.com/shamcleren/CodePal/releases"><strong>Download from Releases</strong></a>
  ·
  <a href="https://shamcleren.github.io/CodePal/"><strong>Product Page</strong></a>
  ·
  <a href="./README.zh-CN.md">简体中文</a>
</p>

---

## Why CodePal

Running 3–5 AI coding agents in parallel splits your attention across terminals, IDEs, and vendor dashboards:

- one session is running in Cursor or Codex while another waits for approval in Claude Code
- subscription limits, burn rates, token usage, and cache hit signals are scattered across local logs and vendor CLIs
- completed work is buried inside transcripts instead of becoming a Git-grounded daily review
- hooks, MCP server configs, and integration health drift quietly across tools

CodePal pulls all of that into one local macOS workspace and menu bar companion — without proxying your API requests or intercepting your native agent loops.

## Non-Intrusive by Design

CodePal is a **dashboard and observability layer**, not a proxy or middleman.

- **Zero request proxy.** CodePal never intercepts model API traffic or routes prompts through a local proxy.
- **Native flow untouched.** Approvals, tool execution, and prompts stay inside Claude Code, Cursor, Codex, Antigravity, CodeBuddy, OpenCode, and Gemini CLI. CodePal never blocks or rewrites them.
- **Fail-open everywhere.** All hooks, transcript watchers, CLI quota readers, and lock-free Git probes (`GIT_OPTIONAL_LOCKS=0`) fail open. If CodePal is closed or updating, your agents keep running untouched.
- **No bossware.** Diagnostics measure workflow health, quota pacing, cache efficiency, and tool friction strictly for the individual developer — never team leaderboards or productivity scoring.

## Preview

![CodePal Sessions Overview](docs/assets/codepal-dashboard-preview.png)

<p align="center">
  <a href="https://shamcleren.github.io/CodePal/"><strong>Explore the Product Page</strong></a>
</p>

| Subscription Quotas & Burn-Rate Pacing | Usage Analytics & Cache ROI |
|:---:|:---:|
| ![CodePal Subscription Quotas](docs/assets/quotas-overview.png) | ![CodePal Analytics](docs/assets/analytics-overview.png) |

| Git-Grounded Work Review | Agent Environment & MCP Audit |
|:---:|:---:|
| ![CodePal Work Review](docs/assets/work-review.png) | ![CodePal Agent Environment Audit](docs/assets/settings-focus.png) |

## What You Get

- **macOS Menu Bar Live Status & Interactive Popover**: glanceable running/attention indicators alongside pinned subscription quotas in the menu bar; left-click opens a compact Popover for 1-click session jump, quota glance, and quick actions without window switching.
- **Unified Mission Control & Attention Queue**: active, waiting, completed, errored, and restored sessions grouped by project, with read-only **Git branch / worktree badges** and **same-workspace concurrent-agent collision alerts**.
- **Real-Time Anomaly Diagnostics**: locally detects **tool retry loops (≥3 consecutive errors)**, **prompt cache drops (<25% hit rate)**, **context cliffs (≥85%)**, and **cost spikes (≥\$5)** — promoting critical issues directly into the Attention Queue.
- **1-Click Cross-Agent Handoff Pack**: copy a redacted Markdown context brief (project, Git branch, objective, touched files, progress, last error) from any session to switch agents seamlessly when hitting quota or context limits.
- **Unified Subscription Quotas & Burn-Rate Pacing**: track **Claude Code**, **Codex**, **Cursor**, and **Antigravity** allowances from official local CLIs / `statusLine`, pin up to 12 pools to the menu bar, inspect 24h/7d/30d burn curves, see projected Time-to-Exhaustion vs reset countdown, and receive low/reset alerts.
- **Langfuse-Style Local Agent Observability**: per-turn latency/tokens/cost trace charts, P50/P95 turn latency, TTFT, **Global Tool & MCP Reliability Rankings** across sessions, **Prompt Cache Savings ROI**, remote-synced model pricing trends, and offline HTML reports.
- **Git-Grounded Work Review & `⌘K` Full-Text Memory Search**: daily project reviews correlated with local Git commits & diff stats, 1-click redacted Standup / Range Markdown export, and SQLite FTS5 full-text search (`⌘K`) across persisted history.
- **Read-Only Agent Environment & MCP Auditor**: inspect installed agents, deduplicated & redacted MCP server configs (with high-MCP context overhead warnings), instruction files, hook health, and a factual Agent Capability Matrix in **Settings → Agent Integrations**.
- **Opt-In Local OTLP Receiver & Companion CLI**: loopback-only (`127.0.0.1:43180`, disabled by default) OTLP/HTTP JSON telemetry ingest in **Settings → Advanced**, plus the zero-dependency `codepal` CLI (`status`, `quota`, `digest`, `search`).
- **Bilingual UI & Semantic Themes**: English and Simplified Chinese, plus `graphite-ops` dark, `paper-ops` light, and Follow system theme.

## Subscription Quotas

The **Quotas** view aggregates official local allowances and reset countdowns across four providers, records local history for 24h/7d/30d burn curves, estimates **burn velocity & Time-to-Exhaustion (TTE)**, and highlights the pool with the most headroom. Click **Pin** on any window to surface it in Sessions and the macOS menu bar.

- **Claude Code**: reads official Claude Code `statusLine` `rate_limits` live and cached snapshots (`5h` / `7d`).
- **Codex**: queries the signed-in official Codex CLI local App Server (`account/rateLimits/read`).
- **Cursor**: runs the signed-in official `cursor-agent` built-in `/usage` view in an isolated local working directory (reused for the configured auto-refresh interval, default 5 minutes; configurable 5 / 10 / 15 / 30 / 60 min).
- **Antigravity**: calls the read-only `/usage` command from the official [Antigravity CLI](https://antigravity.google/docs/getting-started/?tab=cli) without sending model requests or reading Google credentials.

## Supported Agents

| Agent | Live Sessions | Transcripts | Usage Analytics | Subscription Quotas | Jump |
|:---|:---:|:---:|:---:|:---:|:---:|
| **Claude Code** *(+ Agent Teams folding)*¹ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Cursor** | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Codex** | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Antigravity**² | ✅ | ✅ | ✅ | ✅ | Partial |
| **CodeBuddy** | ✅ | ✅ | ✅ | Partial | ✅ |
| **GoLand / PyCharm**³ | ✅ | ✅ | ✅ | — | ✅ |
| **OpenCode** | ✅ | ✅ | ✅ | — | Partial |
| **Gemini CLI** | ✅ | ✅ | ✅ | — | Partial |

1. Claude-hook-compatible forks (Qoder, Qwen, Factory) are also recognized through the shared Claude hook path.
2. Enable **Antigravity** in **Settings → Agent Integrations**. Official [Google Antigravity Hooks](https://antigravity.google/docs/hooks) report live session status; CodePal also reads local `~/.gemini/antigravity{,-cli}/brain/<conversation>/.system_generated/logs/transcript.jsonl` for activity timelines and `~/.gemini/antigravity{,-cli}/conversations/*.db` for token analytics. Everything stays on your Mac.
3. GoLand and PyCharm flow through the shared CodeBuddy JetBrains plugin watcher path.

## Privacy Boundary

CodePal is local-first and monitoring-first:

- reads local agent session logs, transcripts, and read-only Git metadata only for supported local paths
- stores normalized history and quota samples locally in `~/Library/Application Support/CodePal/history.sqlite` (and legacy `codepal/` path if present) with explicit retention and clear controls
- never uploads prompts, transcripts, credentials, or repository contents to a CodePal cloud backend
- never reads or displays secret env values, tokens, or auth headers during Environment & MCP Audits
- outbound network calls are limited to official GitHub Releases update checks, the model pricing manifest (`https://shamcleren.github.io/CodePal/model-pricing.json`), and vendor-owned CLIs when refreshing quotas

See [Privacy and Data Boundaries](docs/support/privacy-and-data.md) for full details.

## Install

**Requirements:** macOS 14 (Sonoma) or later on **Apple Silicon (`arm64`)**.

1. Open [GitHub Releases](https://github.com/shamcleren/CodePal/releases).
2. Download the latest `CodePal-*-arm64.dmg` or `.zip`.
3. Move `CodePal.app` into `/Applications`.
4. Launch CodePal — connected agents are auto-discovered locally.

Release builds are signed and notarized by Apple, so macOS Gatekeeper opens them without a security warning.

> A Homebrew Cask manifest is maintained in-repo at [`packaging/homebrew/codepal.rb`](packaging/homebrew/codepal.rb) for local or custom-tap installation.

## Companion CLI

CodePal includes a zero-dependency Node CLI ([`scripts/codepal-cli.mjs`](scripts/codepal-cli.mjs)) that reads your local `history.sqlite` in read-only mode (available from a local clone of this repository; not yet bundled inside the `.dmg`):

```bash
# Run directly from the repository
node scripts/codepal-cli.mjs status [--limit 15] [--json]
node scripts/codepal-cli.mjs quota [--json]
node scripts/codepal-cli.mjs digest [--days 1] [--en|--zh] [--json]
node scripts/codepal-cli.mjs search "<query>" [--limit 10] [--json]

# Or link globally as `codepal`
npm link
codepal status
```

## What's Next

With `v1.4.0` shipping unified quotas, live anomaly diagnostics, Menu Bar Popover, Git-grounded Work Review, FTS5 `⌘K` search, Tool/MCP observability, Environment Auditor, OpenCode / Gemini CLI / Agent Teams, local OTLP ingest, and the companion CLI, upcoming focus areas are:

- **Deeper multi-agent calibration & trace fidelity**: expand real-session coverage for OpenCode, Gemini CLI, Antigravity, and Claude Agent Teams subagent trees.
- **Smoother distribution & CLI bundling**: bundle the `codepal` CLI entrypoint with macOS releases and publish an official Homebrew Cask tap.
- **Richer local observability**: cross-session trace comparison, smarter anomaly thresholds, and streamlined Popover quick actions.
- **Opt-in CodePal-owned ACP sessions (deferred)**: keep observed native sessions strictly read-only while exploring explicit user-started ACP handoff sessions.
- **Personal local control tower first**: keep the free local workflow fast, private, and reliable before evaluating any optional shared ops visibility.

See [docs/planning/roadmap-next.md](docs/planning/roadmap-next.md) for full roadmap details.

## Quick Start (Development)

```bash
git clone https://github.com/shamcleren/CodePal.git
cd CodePal
npm ci
npm run dev            # launch Electron app in dev mode
npm test               # run Vitest unit & integration suite
npm run lint           # run ESLint
npm run pricing:check  # validate model pricing manifest
npm run test:e2e       # build and run Playwright Electron E2E suite
npm run verify:gate    # full zero-regression gate (lint + pricing + CLI + tests + build + E2E)
npm run dist:mac:dir   # fast local unsigned .app bundle (no Apple credentials needed)
npm run dist:mac       # build .dmg / .zip (signed & notarized when Apple credentials are set)
```

To produce a signed and notarized build, set `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, and `APPLE_TEAM_ID` before running `npm run dist:mac`.

## Troubleshooting

**Sessions not showing up**
Verify that the target agent (Cursor, Claude Code, Codex, Antigravity, CodeBuddy, GoLand/PyCharm, OpenCode, or Gemini CLI) has an active or recent session, then open **Settings → Agent Integrations** to check hook readiness and the read-only **Agent Environment & MCP Audit**.

**Subscription quotas not refreshing**
Ensure the corresponding vendor CLI (`codex`, `cursor-agent`, or `agy`) is signed in locally, or that Claude Code `statusLine` reporting is enabled. See [Troubleshooting](docs/support/troubleshooting.md) for per-provider checks.

## Privacy and Support

- [Privacy and Data Boundaries](docs/support/privacy-and-data.md)
- [Support Scope](docs/support/support-scope.md)
- [Troubleshooting](docs/support/troubleshooting.md)
- [Report an Issue](https://github.com/shamcleren/CodePal/issues/new/choose)

## Development

<details>
<summary>Internal docs</summary>

- [AGENTS.md](AGENTS.md) — project conventions and guardrails
- [docs/architecture/design-overview.md](docs/architecture/design-overview.md) — architecture overview
- [docs/context/current-status.md](docs/context/current-status.md) — shipped baseline and validation status
- [docs/planning/roadmap-next.md](docs/planning/roadmap-next.md) — product roadmap
- [docs/README.md](docs/README.md) — full documentation map
- [packaging/homebrew/codepal.rb](packaging/homebrew/codepal.rb) — Homebrew Cask manifest

</details>

## License

[MIT](LICENSE)
