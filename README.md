<h1 align="center">
  <img src="docs/assets/icon.png" width="56" alt="CodePal icon" valign="middle" />
  <span valign="middle">CodePal</span>
</h1>

<p align="center"><strong>Local-first Mission Control & Agent Observability for multi-agent developers — live sessions, menu bar Popover, subscription quota pacing, Langfuse-style tracing, and Git-grounded work memory on macOS.</strong></p>

<p align="center">
  <img src="https://img.shields.io/badge/platform-macOS-blue" alt="platform macOS" />
  <img src="https://img.shields.io/github/v/release/shamcleren/CodePal?label=version&color=green" alt="version" />
  <img src="https://img.shields.io/badge/license-MIT-yellow" alt="license MIT" />
  <img src="https://img.shields.io/github/stars/shamcleren/CodePal?style=flat&label=stars" alt="GitHub stars" />
  <br/>
  <a href="https://github.com/shamcleren/CodePal/releases"><strong>Download from Releases</strong></a>
  ·
  <a href="https://shamcleren.github.io/CodePal/"><strong>Product page</strong></a>
  ·
  <a href="./README.zh-CN.md">简体中文</a>
</p>

---

## Why CodePal

Running multiple AI coding agents means your attention is constantly split:

- one session is running in Cursor while another waits in a terminal
- token and cost signals are scattered across model providers and local logs
- finished work is buried inside transcripts instead of becoming a daily review
- integration health is spread across hooks, config files, terminals, and desktop clients

CodePal pulls that into one local panel that stays visible while you work, then turns the observed history into usage analytics and daily operations memory.

## Non-Intrusive by Design

CodePal is a dashboard, not a middleman. The agents you already use stay in charge of approval, execution, and output — CodePal just watches.

- **Native flow untouched.** Approval prompts, tool calls, and decisions still happen inside Claude Code / Cursor / Codex / CodeBuddy. CodePal never blocks, gates, or rewrites them.
- **Visibility-only default.** If CodePal is closed, crashing, or mid-update, your session keeps running exactly as if CodePal weren't installed. Every integration is additive.
- **Gracefully degradable.** All hooks fail open. The worst case is a missed status update in the dashboard — never a stuck agent.

## Preview

![CodePal Dashboard](docs/assets/codepal-dashboard-preview.png)

<p align="center">
  <a href="docs/assets/codepal-demo.mp4"><strong>Watch the scripted walkthrough video</strong></a>
  ·
  <a href="docs/index.html"><strong>Open the static product page</strong></a>
</p>

| Usage Analytics | Daily Work Review |
|:---:|:---:|
| ![CodePal Analytics](docs/assets/analytics-overview.png) | ![CodePal Work Review](docs/assets/work-review.png) |

## What You Get

- **macOS Menu Bar Live Status & Interactive Popover**: glanceable running/attention indicators alongside pinned subscription quotas in the menu bar; left-click opens a compact Popover for 1-click Jump without window switching.
- **Unified Mission Control & Attention Queue**: active, waiting, completed, errored, and restored sessions across supported agents grouped by project, with real-time **Git branch / worktree badges** and **same-workspace concurrent agent collision alerts**.
- **Real-Time Anomaly Diagnostics**: automatically detects **tool retry loops**, **prompt cache drops**, **context cliffs**, and **cost spikes** locally — promoting critical issues into Attention Queue.
- **1-Click Cross-Agent Handoff Pack**: copy a redacted Markdown context brief (project, Git branch, objective, touched files, progress, last error) from any session to switch agents seamlessly when hitting quota or context limits.
- **Unified Subscription Quotas & Burn-Rate Pacing**: track **Claude Code**, **Codex**, **Cursor**, and **Antigravity** allowances from official local CLIs / statusLine, pin pools to the menu bar, view 24h/7d/30d burn curves, see projected time-to-exhaustion vs reset countdown, and receive low/reset alerts.
- **Langfuse-Style Local Agent Observability**: per-turn latency/tokens/cost trace charts, P50/P95 latency, TTFT, **Global Tool & MCP Reliability Rankings** across sessions, **Prompt Cache Savings ROI**, remote-synced model pricing trends, and offline HTML reports.
- **Read-Only Agent Environment Auditor & Capability Matrix**: inspect installed agents, redacted MCP server configs (with high-MCP context overhead warnings), instruction files, hook readiness, and a factual Agent Capability Coverage Matrix in Settings → Integrations.
- **Opt-In Local OTLP Receiver & Companion CLI**: loopback-only (`127.0.0.1:43180`, disabled by default) OTLP/HTTP JSON telemetry ingest plus the zero-dependency `codepal` CLI (`codepal status`, `codepal quota`, `codepal digest`, `codepal search`).
- **Git-Grounded Work Review & `⌘K` Full-Text Memory Search**: daily project reviews correlated with local Git commits & diff stats, 1-click redacted Standup / Range Markdown export, and SQLite FTS5 full-text search (`⌘K`) across all persisted transcripts.
- **Bilingual UI & Semantic Themes**: English and Simplified Chinese, plus `graphite-ops` dark, `paper-ops` light, and Follow system theme.

## Supported Agents

| Agent | Session | Usage |
|:---|:---:|:---:|
| **Cursor** | ✅ | ✅ |
| **Claude Code** | ✅ (+ Agent Teams folding) | ✅ |
| **Codex** | ✅ | ✅ |
| **Antigravity** | ✅ | ✅ |
| **CodeBuddy** | ✅ | ✅ |
| **GoLand / PyCharm*** | ✅ | ✅ |
| **OpenCode** | ✅ | ✅ |
| **Gemini CLI** | ✅ | ✅ |

\* GoLand and PyCharm flow through the shared CodeBuddy JetBrains plugin path.

Enable Antigravity in CodePal’s Integrations settings. Its official hooks report session IDs, workspace paths, model names, and turn status for activity after setup. CodePal skips prompts and transcripts for this integration. [Google Antigravity Hooks](https://antigravity.google/docs/hooks)

## Privacy Boundary

CodePal is local-first and monitoring-first:

- it reads local agent session/transcript logs only for supported integrations
- it does not upload prompts, transcripts, or repository contents to a CodePal cloud backend
- it does not become an approval interceptor or autonomous scheduler
- outbound actions are bounded, capability-gated, explicitly user-triggered, and limited to CodePal-owned sessions

See [Privacy and Data Boundaries](docs/support/privacy-and-data.md) for details.

## Install

1. Open [Releases](https://github.com/shamcleren/CodePal/releases).
2. Download the latest `.dmg` or `.zip` for macOS.
3. Move `CodePal.app` into `Applications`.
4. Launch — connected agents are picked up automatically.

Release builds are signed and notarized by Apple. No security prompt on open.

## What's Next

- **Cross-session Tool & MCP Observability**: aggregate slow/failing tools and MCP servers across all sessions plus a read-only Agent Environment Auditor.
- **2026 Agent Expansion**: OpenCode, Gemini CLI, and Claude Code Agent Teams / Subagent hierarchy grouping.
- **Local OTLP Ingest & Companion CLI**: opt-in local OpenTelemetry endpoint, Homebrew Cask distribution, and `codepal status / quota / digest` CLI.
- **Free local control tower first**: keep the personal local-first workflow complete and trustworthy before revisiting optional shared ops visibility.

See [docs/planning/roadmap-next.md](docs/planning/roadmap-next.md) for the full planning direction.

## Quick Start (Development)

```bash
git clone https://github.com/shamcleren/CodePal.git
cd CodePal
npm install
npm run dev        # launch in dev mode
npm run test       # run unit tests
npm run dist:mac   # build .dmg / .zip (requires Apple signing credentials)
```

To produce a signed and notarized build, set `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, and `APPLE_TEAM_ID` before running `dist:mac`.

## Troubleshooting

**Sessions not showing up**
Make sure the corresponding agent (Cursor / Claude Code / Codex / CodeBuddy) is actually running a session. Use the in-app diagnostics page to verify the integration path is healthy.

## Privacy and Support

- [Privacy and Data Boundaries](docs/support/privacy-and-data.md)
- [Support Scope](docs/support/support-scope.md)
- [Troubleshooting](docs/support/troubleshooting.md)
- [Report an Issue](https://github.com/shamcleren/CodePal/issues/new/choose)

## Development

<details>
<summary>Internal docs</summary>

- [AGENTS.md](AGENTS.md) — agent coding conventions
- [docs/architecture/design-overview.md](docs/architecture/design-overview.md) — architecture overview
- [docs/context/current-status.md](docs/context/current-status.md) — current status
- [docs/README.md](docs/README.md) — doc map
- [docs/index.html](docs/index.html) — static GitHub Pages product page
- [design/codepal-icon-redesign](design/codepal-icon-redesign) — refreshed app and macOS menu bar icon source artwork
- [promo/remotion-codepal](promo/remotion-codepal) — Remotion source for the short demo video

</details>

## License

MIT
