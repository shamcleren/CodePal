<h1 align="center">
  <img src="docs/assets/icon.png" width="54" alt="" valign="middle" />
  CodePal
</h1>

<p align="center"><strong>Keep your coding agents in view from one Mac window.</strong></p>
<p align="center">
  <a href="https://github.com/shamcleren/CodePal/releases/latest"><img src="https://img.shields.io/github/v/release/shamcleren/CodePal?label=macOS&amp;color=48ba9b" alt="Latest macOS release" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-6e9cde" alt="MIT" /></a>
</p>
<p align="center">
  <a href="https://github.com/shamcleren/CodePal/releases/latest"><strong>Download for Mac</strong></a> ·
  <a href="https://shamcleren.github.io/CodePal/?lang=en">Interactive tour and 18s demo</a> ·
  <a href="#install">Install</a> · <a href="./README.zh-CN.md">简体中文</a>
</p>

CodePal groups live sessions by project, shows which ones need you and tracks subscription quotas from the macOS menu bar. Return to the original tool for approvals and replies.

> **Main branch preview** · The screenshots and video use demo data. The [current release](https://github.com/shamcleren/CodePal/releases/latest) may have a different interface. To try this preview, [run the source build](#quick-start-development).

![The session board separates attention, running and recent work across projects](docs/assets/session-board.png)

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

Open **Settings → Agent Integrations** and connect Codex, Claude Code, Cursor, Antigravity or an individual Orca bot. The [read-only MCP tools](scripts/owner-mcp/README.md) infer project context for decisions, preflight checks, handoffs and evidence. Set a default per bot or specify a project when asking. Use `codepal_compare` to compare observed spend, lead time and risks across products. Client-wide connections apply to all workspaces. Handoff excerpts are opt-in.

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
