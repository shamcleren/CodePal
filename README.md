<h1 align="center">
  <img src="docs/assets/icon.png" width="54" alt="" valign="middle" />
  CodePal
</h1>

<p align="center"><strong>Track what your coding agents spend, what they finish and where they need you.</strong></p>
<p align="center">
  <a href="https://github.com/shamcleren/CodePal/releases/latest"><img src="https://img.shields.io/github/v/release/shamcleren/CodePal?label=macOS&amp;color=48ba9b" alt="Latest macOS release" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-6e9cde" alt="MIT" /></a>
</p>
<p align="center">
  <a href="https://github.com/shamcleren/CodePal/releases/latest"><strong>Download for Mac</strong></a> ·
  <a href="https://shamcleren.github.io/CodePal/?lang=en">Product tour and session demo</a> ·
  <a href="#install">Install</a> · <a href="./README.zh-CN.md">简体中文</a>
</p>

CodePal is a local-first workbench for macOS. Group Claude Code, Codex, Cursor and other sessions by project, spot failures and pending replies, and check your quotas. If you dispatch work through Orca, compare active time, measured tokens, estimated costs and lead times across products.

![The dashboard compares three products over seven days and flags a decision, repeated failures and work after closure](docs/assets/owner-dashboard.png)

**Start with spend, then decide what to do.** In this demo, Atlas accounts for 66.4% of measured tokens over seven days. Item #81 failed ten times in a row. Check the errors before retrying. Item #84 needs a decision on two-way sync for the first release. Open it to reply in Orca.

[Session board](docs/assets/session-board.png) · [Dashboard metrics](docs/architecture/owner-dashboard.md) · [Read-only MCP setup](scripts/owner-mcp/README.md)

## A day with CodePal

| When you need to… | In CodePal |
| --- | --- |
| Check a stalled task | Open **Needs attention**. Select a project and filter by agent. The list and board keep the same filters. A same-directory warning means two sessions are active there. Check which files they touch. |
| Read while agents run | Expand a session in the list and open its raw log. Scroll up to hold your place. **New activity ↓** takes you back to the latest message. Collapse the session to restore live sorting. |
| Respond to a request | Click a session title in the menu bar to inspect it. **Jump** returns to the original tool where supported. Some tools can only bring the app window forward. |
| Find an earlier decision | **⌘F** filters sessions. **⌘K** searches live sessions and indexed local history, or opens a workspace view. |
| Switch agents | Inspect the latest reply, error and subagent results. Copy a Markdown handoff with the objective, branch and touched files when available. Review it before sharing. |
| Plan the next run | Pin quotas and compare projected exhaustion with reset times. Check local traces, token usage, estimated costs, tool errors and cache savings in Analytics. |
| Review Orca work across projects | The **Workbench** opens on **Dashboard**. Check for work after closure, costly stalls and shared blockers. Switch to **Sessions** or **Review** with your project or linked item in scope. Decisions stay local. |
| Write a daily update | Work Review groups sessions alongside Git commits and diff statistics. Copy the selected time range as Markdown. |

[Project list](docs/assets/codepal-dashboard-preview.png) · [Session details](docs/assets/session-briefing.png) · [Search](docs/assets/command-search.png) · [Work Review](docs/assets/work-review.png) · [Integration audit](docs/assets/settings-focus.png)

| Subscription quotas | Usage analytics |
|:---:|:---:|
| ![Allowances, reset times and a forecast](docs/assets/quotas-overview.png) | ![Token usage by project and estimated cost](docs/assets/analytics-overview.png) |

## Subscription Quotas

Pin up to 12 allowance windows. Estimates depend on recent local samples and can change as usage changes. The following sources provide quota data.

- **Claude Code**: reads official Claude Code `statusLine` `rate_limits` live and cached snapshots (`5h` / `7d`).
- **Codex**: queries the signed-in official Codex CLI local App Server (`account/rateLimits/read`).
- **Cursor**: runs the signed-in official `cursor-agent` built-in `/usage` view in an isolated local working directory (reused for the configured auto-refresh interval, default 5 minutes; configurable 5 / 10 / 15 / 30 / 60 min).
- **Antigravity**: calls the read-only `/usage` command from the official [Antigravity CLI](https://antigravity.google/docs/getting-started/?tab=cli) without sending model requests or reading Google credentials.

## Supported Agents

| Agent | Live Sessions | Transcripts | Usage Analytics | Subscription Quotas | Jump |
|:---|:---:|:---:|:---:|:---:|:---:|
| **Claude Code** *(+ Agent Teams folding)*¹ | ✅ | ✅ | ✅ | ✅ | Context dependent |
| **Cursor** | ✅ | ✅ | ✅ | ✅ | Context dependent |
| **Codex** | ✅ | ✅ | ✅ | ✅ | Context dependent |
| **Antigravity**² | ✅ | ✅ | ✅ | ✅ | Partial |
| **CodeBuddy** | ✅ | ✅ | ✅ | Partial | Context dependent |
| **GoLand / PyCharm**³ | ✅ | ✅ | ✅ | — | Context dependent |
| **OpenCode** | ✅ | ✅ | ✅ | — | Partial |
| **Gemini CLI** | ✅ | ✅ | ✅ | — | Partial |

1. Claude-hook-compatible forks (Qoder, Qwen, Factory) are also recognized through the shared Claude hook path.
2. Enable **Antigravity** in **Settings → Agent Integrations**. Official [Google Antigravity Hooks](https://antigravity.google/docs/hooks) report live session status; CodePal also reads local `~/.gemini/antigravity{,-cli}/brain/<conversation>/.system_generated/logs/transcript.jsonl` for activity timelines and `~/.gemini/antigravity{,-cli}/conversations/*.db` for token analytics.
3. GoLand and PyCharm flow through the shared CodeBuddy JetBrains plugin watcher path.

## Privacy and control

- Session history and quota samples are stored locally. Manage retention and deletion in **Settings → Advanced**. The environment audit lists integrations and MCP servers.
- CodePal does not proxy model traffic or handle native approvals. Update checks, model pricing sync and vendor quota commands can use the network.
- The loopback OTLP receiver and outbound OTLP exporter are separate and disabled by default. If enabled, export can send prompts, replies and tool inputs and outputs to your configured endpoint. Review redaction settings and copied text before sharing.

Read the [privacy and data guide](docs/support/privacy-and-data.md).

## Install

Use **macOS 14 or later on Apple Silicon**. Download the signed, notarized arm64 DMG or ZIP from [the latest release](https://github.com/shamcleren/CodePal/releases/latest), move CodePal to Applications and launch it. Open **Settings → Agent Integrations** to check the tools you use.

A [Homebrew cask definition](packaging/homebrew/codepal.rb) is available for a local or custom tap.

## Agent integrations and Companion CLI

In **Settings → Agent Integrations**, connect Codex, Claude Code, Cursor, Antigravity or an individual Orca bot. Reload MCP or open a new bot chat and try asking the following.

> Compare spend and completed work across products for the last seven days. In my current project, which items need my answer and which failures should I investigate before retrying?

[Five read-only MCP tools](scripts/owner-mcp/README.md) cover product comparisons, decisions, preflight checks, handoffs and evidence. Everyday queries use project context or a default you set for the bot. `codepal_compare` covers all identifiable products by default. Legacy single-project connections keep their existing scope.

Dashboard calculations run locally without a model. On all-project connections, defaults only filter results. Clients may send results to a model. Handoff excerpts are opt-in.

Mac builds from this branch include the MCP server and [Companion CLI](scripts/codepal-cli.mjs). You can also run the CLI from source.

```bash
ELECTRON_RUN_AS_NODE=1 /Applications/CodePal.app/Contents/MacOS/CodePal /Applications/CodePal.app/Contents/Resources/codepal-cli.mjs status

# Run directly from the repository
node scripts/codepal-cli.mjs status [--limit 15] [--json]
node scripts/codepal-cli.mjs quota [--json]
node scripts/codepal-cli.mjs digest [--days 1] [--en|--zh] [--json]
node scripts/codepal-cli.mjs search "<query>" [--limit 10] [--json]

# Or link globally as `codepal`
npm link
codepal status
```

See the [roadmap](docs/planning/roadmap-next.md) for planned work.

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
