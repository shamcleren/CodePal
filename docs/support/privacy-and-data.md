# Privacy and Data Boundaries

CodePal is a local monitoring-first desktop app. It reads local session state, activity, and quota-related signals so you can see multiple agent workflows in one panel.

This document explains what CodePal reads, what it does not read, and what leaves your machine.

## What CodePal Reads

CodePal can read these local sources when the corresponding integration is enabled:

- local session and transcript logs such as `~/.codex/sessions/`, `~/.claude/projects/`, and `~/.codebuddy/projects/`
- local integration config files such as `~/.cursor/hooks.json`, `~/.codebuddy/settings.json`, `~/.codex/config.toml`, and CodePal's own `settings.yaml`
- usage events and status-line snapshots emitted by the agent
- quota summaries returned by supported commands in the installed vendor CLIs

The monitored session logs may contain prompts, tool calls, file paths, and assistant output. Treat those source files as sensitive local developer data.

## What CodePal Does Not Read By Default

CodePal does not try to:

- index your full filesystem
- read arbitrary browser cookies from your normal browser profile
- send prompts or transcript bodies to a CodePal cloud backend
- upload repository contents for telemetry
- inject freeform messages into upstream agents as part of the current monitoring-first baseline

## Network Access

Opening the session dashboard processes local activity. The following features can use the network.

- Application updates use GitHub Releases. Model pricing sync fetches a price manifest from the configured URL, which defaults to the project’s GitHub Pages site.
- Opening Quotas asks the official Codex CLI for `account/rateLimits/read` and compatible Antigravity CLIs for the built-in `/usage` command. Their pinned windows refresh about every five minutes. Each CLI manages its own sign-in. [Codex App Server](https://developers.openai.com/codex/app-server/) · [Antigravity CLI commands](https://antigravity.google/docs/cli/reference)
- For Cursor, CodePal opens the official CLI’s built-in `/usage` screen in a dedicated local working directory. The CLI handles sign-in and contacts Cursor. A successful reading is reused for 30 minutes. If a refresh fails after the CLI confirms the same account and team, CodePal may show the last reading for up to one hour from its original check, or until the reset date if earlier. Readings and the account comparison key stay in memory. Opening Quotas or pinning a Cursor pool enables a lookup, even with the editor closed. [Cursor staff discussion of this workflow](https://forum.cursor.com/t/is-a-local-script-that-reads-my-own-usage-from-the-clis-usage-screen-ok-under-the-terms/178652/4) · [Cursor terms](https://cursor.com/terms-of-service)
- Claude Code status-line data and CodeBuddy hook events are local monitoring inputs. A local token total is an observation of recorded activity. The provider determines account balances. [Claude status line](https://code.claude.com/docs/en/statusline) · [CodeBuddy Hooks](https://www.codebuddy.ai/docs/cli/hooks-guide)

CodePal does not currently include anonymous product telemetry or a remote analytics pipeline of its own.

## Local Storage

CodePal stores settings, quota pin preferences, updater state and optional SQLite history in its Electron app data directory.

CodePal's own settings file lives at:

- `~/Library/Application Support/codepal/settings.yaml`

When local history persistence is enabled, CodePal also stores:

- `~/Library/Application Support/codepal/history.sqlite`

That SQLite database contains CodePal-normalized session activity history plus a minimized debug subset of selected event fields. It is not the upstream tools' source of truth, and it remains subject to CodePal's configured retention days and storage cap.

Upstream integration data remains in the upstream tools' own directories. CodePal reads those paths but does not become their source of truth.

## Sensitive Data Notes

- upstream session logs may include sensitive prompts, code snippets, and internal paths
- CodePal's local history database may also contain normalized prompts, assistant replies, tool activity, and file paths copied from those upstream flows within the configured retention window
- account authentication belongs to the original tool or the browser opened by the user
- copied diagnostics are designed to summarize state without including cookies or transcript contents, but you should still review anything before sharing it externally

## How To Remove Local CodePal Data

If you want to clear CodePal-managed local state:

1. Quit CodePal.
2. Remove `~/Library/Application Support/codepal/`.
3. Remove or repair upstream hook/config files separately if you no longer want CodePal integrations enabled.

Inside the app, the "Clear persisted history" action only removes CodePal's own SQLite history data. It does not remove the summary sessions currently visible in memory, and it does not delete upstream transcript or session-log files.

Removing the CodePal app data directory does not delete upstream session logs produced by Cursor, Claude Code, Codex, or CodeBuddy.

## Current Limits

This document describes the current v1 monitoring-first product baseline. If CodePal later adds telemetry, cloud sync, or broader outbound control flows, this document should be updated before those changes are treated as release-ready.
