# Privacy and Data Boundaries

CodePal is a local-first, monitoring-first desktop application. It reads local session state, activity logs, quota signals, and read-only Git metadata so you can observe multiple coding agents in one macOS panel.

This document explains what CodePal reads, what it does not read, and what leaves your machine.

## What CodePal Reads

CodePal reads these local sources when the corresponding integration or feature is enabled:

- **Dashboard**, the default Workbench view, reads local Orca items, changes, wait notes, excerpts of recent item updates, pending questions, dispatch titles and metadata, turn times and native session identifiers from `bot-items.sqlite`, `orchestration.db` and `agent-session-domain.db` under the Orca Application Support directory when opened or refreshed. It joins those records to local CodePal token usage. Limits and the latest decision per item (ID, choice, time) stay in renderer local storage separately from session history. Clear a choice in the item detail. This feature does not write to Orca, contact an agent or send data over the network.
- **[Project MCP](../../scripts/owner-mcp/README.md)** is opt-in. CodePal edits the selected client’s user-level entry or manages a single bot’s own tool through the local Orca CLI. New connections expose all identifiable projects to every workspace in that client or to the selected bot. Context detection uses client workspace roots, the working directory, local bot identity and dispatch history. Per-bot defaults stay under `CodePal/mcp-defaults` in Application Support. These defaults do not restrict access. Cross-product queries aggregate all identifiable projects. Evidence can include structured exit codes from visible Orca tool events in the same session and dispatch interval. Legacy single-project bindings stay scoped until explicitly expanded. Tools return titles, states, guidance, links, recent runs and extracted check evidence. Raw transcripts, full reports and tool output are excluded. Item and wait note excerpts are separately opt-in. Clients may send sensitive titles or excerpts to a model and incur charges. Reload the client after disconnecting to stop old processes.
- **Local session & transcript logs**:
  - Claude Code: `~/.claude/projects/**/*.jsonl` (plus `statusLine` snapshots when configured)
  - Codex: `~/.codex/sessions/**/*.jsonl` (plus optional `~/.config/magpie/usage.jsonl` gap fill when present)
  - Cursor: local hook events and transcript paths emitted by Cursor hooks
  - Antigravity: hook status events, `~/.gemini/antigravity{,-cli}/brain/<conversation>/.system_generated/logs/transcript.jsonl` for activity timelines, and `~/.gemini/antigravity{,-cli}/conversations/*.db` for token usage
  - CodeBuddy & JetBrains (GoLand / PyCharm): `~/.codebuddy/projects/**/*.jsonl`, hook events, and shared JetBrains CodeBuddy plugin logs (`~/.gongfeng-copilot/gongfeng-chat-agent/log/chat-agent.log`)
  - OpenCode & Gemini CLI: `~/.local/share/opencode/storage` and `~/.gemini/tmp` (chat checkpoints)
- **Local integration & environment config files**:
  - Hook configs such as `~/.cursor/hooks.json`, `~/.codebuddy/settings.json`, `~/.codex/config.toml`, `~/.claude/settings.json`, and CodePal's own `settings.yaml`
  - Read-only **Agent Environment & MCP Audit** scans local MCP server definitions to report server names, transport types, and deduplication counts — **secret env values, API keys, tokens, cookies, and auth headers are never read or displayed**
- **Read-only Git context**:
  - Lightweight lock-free Git queries (`GIT_OPTIONAL_LOCKS=0`) on known session project directories to detect branch/worktree identity, dirty state, and daily commit/diff counts
- **Official CLI quota summaries**:
  - Quota windows returned by installed vendor CLIs (`codex`, `cursor-agent`, `agy`) and Claude Code `statusLine`
- **Opt-in local OTLP telemetry (disabled by default)**:
  - When explicitly enabled in **Settings → Advanced**, a loopback-only HTTP server on `127.0.0.1:43180` accepts local OTLP/HTTP JSON traces, logs, and metrics

Monitored session logs may contain prompts, tool calls, file paths, and assistant output. Treat those source files as sensitive local developer data.

## What CodePal Does Not Do

CodePal does not:

- run a local HTTP request proxy or intercept LLM inference traffic (retired in v1.3.19+)
- intercept native approval prompts or inject freeform text into unowned native agent sessions
- index your full filesystem or read arbitrary browser cookies
- upload prompts, transcripts, credentials, or repository contents to a CodePal cloud backend
- collect anonymous product telemetry or run a remote analytics pipeline

## Network Access

Opening the session dashboard processes local activity only. The following features can use the network:

- **Application updates**: checks GitHub Releases for signed macOS updates.
- **Model pricing sync**: fetches the model pricing manifest from the configured URL, defaulting to `https://shamcleren.github.io/CodePal/model-pricing.json`.
- **Subscription quota checks**:
  - **Codex**: asks the installed official Codex CLI (`account/rateLimits/read`); pinned windows refresh on your configured interval (default 5 min). [Codex App Server](https://developers.openai.com/codex/app-server/)
  - **Antigravity**: calls the official Antigravity CLI built-in read-only `/usage` command without sending model prompts or reading Google credentials. [Antigravity CLI reference](https://antigravity.google/docs/cli/reference/)
  - **Cursor**: runs the official `cursor-agent` built-in `/usage` view in a dedicated local working directory; successful readings are reused for the configured auto-refresh interval (default 5 minutes; configurable 5 / 10 / 15 / 30 / 60 min), or up to 1 hour if a subsequent refresh fails on the same account/team, capped at the reset date. [Cursor staff discussion](https://forum.cursor.com/t/is-a-local-script-that-reads-my-own-usage-from-the-clis-usage-screen-ok-under-the-terms/178652/4) · [Cursor terms](https://cursor.com/terms-of-service)
  - **Claude Code & CodeBuddy**: `statusLine` snapshots and hook events are purely local inputs. [Claude status line](https://code.claude.com/docs/en/statusline) · [CodeBuddy Hooks](https://www.codebuddy.ai/docs/cli/hooks-guide)
- **Optional outbound OTLP traces** are separate from the local receiver. Export is off by default. If you configure and enable it, CodePal can send session metadata, prompts, assistant replies, tool inputs and outputs, and subagent content to the chosen endpoint. The connection test contacts that endpoint. Secret redaction is an optional pattern filter and is off by default. It cannot guarantee removal of sensitive content. Check the destination and its retention policy before enabling export.

## Local Storage

CodePal stores settings, quota pin preferences, updater state, and optional SQLite history in its Electron application support directory:

- `~/Library/Application Support/CodePal/settings.yaml` (legacy `~/Library/Application Support/codepal/` is also supported if present)
- `~/Library/Application Support/CodePal/history.sqlite` (normalized sessions, activity timelines, FTS5 search index, token usage, 30-day quota samples, and pricing history)

That SQLite database is not the upstream tools' source of truth. Detail retention defaults to 30 days, token analytics retention defaults to forever, and clear actions are always explicit in **Settings → Advanced**.

## Sensitive Data Notes & Redaction

- Upstream session logs and CodePal's local history database may contain prompts, code snippets, and local file paths within your configured retention window.
- Handoffs and Work Review exports can mask some secret patterns. Summaries and clipboard exports can still include paths, prompts or code. Review the text before sharing.
- Copied diagnostics summarize listener and integration state without including cookies or transcript bodies; still review before sharing externally.

## How To Remove Local CodePal Data

To remove all CodePal-managed local state:

1. Quit CodePal.
2. Delete `~/Library/Application Support/CodePal/` (and `~/Library/Application Support/codepal/` if present from earlier versions).
3. Optionally remove or restore CodePal hook entries in upstream agent config files (or use the one-click **Restore** action in **Settings → Agent Integrations** before uninstalling).

Clearing persisted history inside CodePal or removing CodePal's app data directory never deletes upstream logs produced by your coding agents.
