# Support Scope

This document defines what CodePal (`v1.4.0` baseline) treats as in-scope support for releases and issue triage.

## Platform

- **macOS 14 (Sonoma) or later**
- Officially packaged release architecture: **Apple Silicon (`arm64`)**
- Release artifacts are signed and notarized `.dmg` and `.zip` packages published via GitHub Releases

Intel macOS builds and Windows / Linux builds are outside the current officially operated release baseline.

## Supported Agent and IDE Paths

These paths are part of the current monitoring, observability, and usage baseline:

- **Claude Code** (including Agent Teams subagent folding; Claude-hook-compatible forks such as Qoder, Qwen, and Factory are also recognized)
- **Cursor**
- **Codex**
- **Antigravity**
- **CodeBuddy**
- **GoLand and PyCharm** through the shared CodeBuddy JetBrains plugin path
- **OpenCode**
- **Gemini CLI**

Official local subscription quota aggregation currently covers **Claude Code**, **Codex**, **Cursor**, and **Antigravity** (with partial visibility for CodeBuddy).

## Support Boundary

CodePal is local-first and monitoring-first. The supported baseline includes:

- live session visibility, Attention Queue, and macOS Menu Bar Popover
- real-time deterministic anomaly diagnostics, read-only Git context, and 1-click redacted Handoff Pack export
- subscription quota tracking, menu bar pins, burn-rate pacing (TTE), and low/reset alerts for supported providers
- local Usage Analytics, Langfuse-style per-turn Session Analysis, Global Tool & MCP Reliability Rankings, Prompt Cache ROI, and offline HTML reports
- Git-grounded Work Review, redacted Standup / Range Markdown export, and SQLite FTS5 `⌘K` memory search
- integration diagnostics/repair, Read-Only Agent Environment & MCP Audit, opt-in loopback-only OTLP/HTTP receiver, and the repository companion CLI

The following are outside the current support promise:

- a local HTTP inference proxy / API gateway (retired in v1.3.19+)
- native approval interception or freeform outbound text injection into unowned sessions
- autonomous background scheduling, auto-approval, or auto-merging
- unsupported JetBrains IDEs beyond the calibrated GoLand and PyCharm path
- cloud sync or team surveillance / developer productivity scoring

## What Makes An Issue In-Scope

Examples of in-scope issues:

- a supported integration stops appearing in the session list or loses transcript/usage parsing
- a supported quota provider (`Claude Code`, `Codex`, `Cursor`, `Antigravity`) stops refreshing or displays wrong reset/remaining percentages
- Settings diagnostics, Environment & MCP Audit, or one-click Hook Repair / Restore regresses
- the signed macOS release fails to launch, verify under Gatekeeper, or install updates

Examples that are out-of-scope or lower-confidence:

- unsupported OS platforms or Intel macOS packaging
- unsupported IDE variants
- unshipped roadmap features
- upstream tools changing undocumented log/CLI formats before recalibration

## Reporting Guidance

When reporting an issue, include:

- the agent or IDE involved
- expected vs actual behavior
- whether it reproduces consistently
- copied diagnostics from **Settings → Advanced → Support**
- screenshots or redacted upstream log excerpts when helpful
