# Troubleshooting

## macOS blocks the app on first launch

Official GitHub Release builds are signed and notarized by Apple. If you are testing a local unsigned build (`npm run dist:mac:dir`), open:

- **System Settings → Privacy & Security**

Allow CodePal once, then relaunch it.

## Sessions are not showing up

Check these first:

- the upstream agent has an active or recent session
- open **Settings → Agent Integrations** to inspect hook health and run the read-only **Agent Environment & MCP Audit**
- verify the expected local log or storage path exists

Key local paths monitored by CodePal:

- Claude Code logs: `~/.claude/projects/`
- Codex sessions: `~/.codex/sessions/`
- Antigravity transcripts & usage: `~/.gemini/antigravity{,-cli}/brain/` and `~/.gemini/antigravity{,-cli}/conversations/`
- CodeBuddy logs: `~/.codebuddy/projects/`
- JetBrains CodeBuddy plugin (GoLand / PyCharm): `~/.gongfeng-copilot/gongfeng-chat-agent/log/chat-agent.log`
- OpenCode storage: `~/.local/share/opencode/storage`
- Gemini CLI checkpoints: `~/.gemini/tmp`
- Cursor hooks config: `~/.cursor/hooks.json`
- CodeBuddy hooks config: `~/.codebuddy/settings.json`
- Codex notify config: `~/.codex/config.toml`
- Claude Code config: `~/.claude/settings.json`

## Checking subscription quotas

- **Claude Code**: uses `statusLine` `rate_limits` snapshots emitted by Claude Code. Make sure CodePal's Claude integration is configured in **Settings → Agent Integrations** and run at least one Claude Code turn so fresh `5h` / `7d` readings are cached locally.
- **Cursor**: open `cursor-agent` in your terminal and run `/usage` (or sign in via `cursor-agent login`). `Auto` maps to **Cursor Models**, `API` maps to **Other Models**, and `Included` maps to **Total** (e.g., 64% used displays as 36% left). Successful readings are reused for your configured auto-refresh interval (default 5 minutes); after a failed lookup, you can retry via **Refresh quotas** after 10 seconds.
- **Codex & Antigravity**: confirm you are signed in via the official `codex` or `agy` CLI, then click **Refresh quotas**.
- **CodeBuddy**: check provider-side balances in CodeBuddy's own interface; CodePal's **Analytics** page shows locally recorded token usage.

## Companion CLI cannot find `history.sqlite`

The repository CLI (`node scripts/codepal-cli.mjs status|quota|digest|search`) looks for `history.sqlite` under `~/Library/Application Support/CodePal/` (falling back to `~/Library/Application Support/codepal/`). Launch CodePal once with local history enabled, or pass `CODEPAL_USER_DATA_DIR=/path/to/data` to point at a custom directory.

## Local OTLP receiver fails to bind

The optional loopback-only OTLP/HTTP receiver in **Settings → Advanced** is disabled by default and binds to `127.0.0.1:43180`. If another local process occupies that port, stop the conflicting process or change the port in `settings.yaml`, then click **Refresh status**.

## Update flow fails

If in-app update download or installation fails:

1. Copy diagnostics from **Settings → Advanced → Support**.
2. Download the latest signed `.dmg` or `.zip` from [GitHub Releases](https://github.com/shamcleren/CodePal/releases).
3. Report the issue with the copied diagnostics and your macOS version.

## Where to find local diagnostic sources

- **In-app diagnostics**: **Settings → Advanced → Support → Copy diagnostics**
- **CodePal settings**: `~/Library/Application Support/CodePal/settings.yaml` (or legacy `~/Library/Application Support/codepal/settings.yaml`)
- **CodePal SQLite history**: `~/Library/Application Support/CodePal/history.sqlite`

## What to include in a bug report

- affected agent, IDE, or surface (Sessions / Quotas / Analytics / Work Review / Popover / CLI)
- expected vs actual behavior
- whether it reproduces consistently
- copied diagnostics from **Settings → Advanced → Support**
- redacted screenshots or upstream log snippets when useful
