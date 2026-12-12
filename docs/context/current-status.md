# Current Status

## Repository State

- Repository: `shamcleren/CodePal`
- [Latest stable release](https://github.com/shamcleren/CodePal/releases/latest) and [main branch preview](https://shamcleren.github.io/CodePal/) are separate. The preview uses synthetic sessions and quota history.
- On main, Sessions and the menu bar share attention rules. The list and board preserve project, tool and query filters. Session summaries and handoffs merge live activity with persisted history in chronological order.
- Run `npm run verify:gate` for the current release checks. See [release assets](../release/release-assets.md) when changing public screenshots or video.

## Concurrent sessions in [v1.5.0](../release/notes/release-notes-v1.5.0.md)

An expanded list row keeps the session order stable until it closes. The raw log follows the latest activity until you scroll up. When new activity arrives, use the footer button to resume. If the live buffer turned over while you were reading, CodePal requests a fresh history page when local history is available.

The Electron suite includes a nine-session regression test. Run `npm run perf:sessions` on macOS for three longer runs against the production build. Each run opens a 90-message conversation, scrolls to the middle and sends 384 synthetic status updates for 24 sessions across eight projects through local IPC. It checks that the same message stays in view, verifies waiting and error states, resumes live activity in a compact window and checks the final update. The test uses a temporary home and stub CLIs.

Compare the median renderer task and scripting times in milliseconds on the same machine with the same display settings. Frame intervals vary by refresh rate and window visibility. Timing is informational. Reading position and final states are assertions.

## Historical validation and release notes

- Stack: CodePal desktop shell + React + TypeScript + electron-vite + Vitest + Tailwind CSS
- Bootstrap status: complete
- Minimum acceptance baseline last refreshed on 2026-04-13:
  - `npm test`
  - `npm run lint`
  - `npm run build`
- Extended validation last fully refreshed on 2026-04-13:
  - `npm run test:e2e`
  - `npm run dist:mac`
- Focused post-release validation on 2026-04-13 also covered the expanded-session scroll regression:
  - `npx playwright test -c playwright.e2e.config.ts tests/e2e/codepal-session-expand-scroll.e2e.ts`
  - `npx playwright test -c playwright.e2e.config.ts tests/e2e/codepal-history-pagination.e2e.ts`
- Repository now also includes a minimal GitHub Actions CI workflow for `lint + test + build`
- Repository now also includes a separate macOS GitHub Actions workflow for Electron E2E runs on `main` and manual dispatch
- Release workflow validates macOS updater assets, including `latest-mac.yml`, dmg / zip artifacts, blockmap files, zip-extracted app signing, and dmg-mounted app signing
- v1.1.6 candidate validation on 2026-05-19:
  - `npm test -- src/adapters/codex/normalizeCodexLogEvent.test.ts src/main/session/sessionStore.test.ts src/renderer/sessionRows.test.ts`
  - `npm run lint`
  - `npm test`
  - `npm run build`
  - `npm run test:e2e`
  - `npm run dist:mac`
  - `git diff --check`
- v1.1.6 local macOS package completed on 2026-05-19:
  - `release/CodePal-1.1.6-arm64.dmg`
  - `release/CodePal-1.1.6-arm64.zip`
  - `release/CodePal-1.1.6-arm64.dmg.blockmap`
  - `release/CodePal-1.1.6-arm64.zip.blockmap`
  - `release/latest-mac.yml`
- v1.1.6 notarization returned `Accepted`, and the `.app` / `.dmg` staple steps completed locally.
- v1.1.7 release validation on 2026-05-19 covers the analytics-history follow-up patch:
  - `npm run lint`
  - `npm test`
  - `npm run build`
  - `npm run test:e2e`
  - `npm run release:mac`
  - `git diff --check`
- v1.1.7 macOS release artifacts:
  - `release/CodePal-1.1.7-arm64.dmg`
  - `release/CodePal-1.1.7-arm64.zip`
  - `release/CodePal-1.1.7-arm64.dmg.blockmap`
  - `release/CodePal-1.1.7-arm64.zip.blockmap`
  - `release/latest-mac.yml`
- v1.1.7 was pulled back to draft after release validation found the packaged app bundle could fail `codesign --verify` / Gatekeeper after app-level stapling wrote an invalid top-level `Contents/CodeResources` ticket.
- v1.1.8 hotfix validation on 2026-05-19 adds strict packaged-artifact gates:
  - `npm test -- src/main/history/usageBackfill.test.ts`
  - `npm run test:e2e -- tests/e2e/codepal-analytics.e2e.ts`
  - `npm run lint`
  - `npm test`
  - `npm run build`
  - `npm run test:e2e`
  - `npm run release:mac`
  - release hook verifies the build app, zip-extracted app, and dmg-mounted app with `codesign --verify`; zip/dmg app surfaces are also assessed with `spctl`.
  - release hook validates stapled DMG, refreshes dmg blockmap / `latest-mac.yml`, and rejects updater metadata whose size/hash no longer matches final artifacts.
  - release hook regenerates stale `latest-mac.yml` for the current version and redacts Apple notary secrets from release logs.
- v1.1.9 hotfix validation on 2026-05-19 covers legacy `history.sqlite` migration from the pre-`source_key` token usage schema and verifies the app can still open with history disabled when persistence startup fails.
- v1.1.10 patch validation on 2026-05-19 covers inflated analytics totals from duplicated local history imports, repeated Codex token snapshots, and Codex cached-input double counting.
- v1.0.3 through v1.3.34 are all shipped; **v1.4.0** shipped Waves 0–3 with automated zero-regression CI/E2E/Release verification gates (`npm run verify:gate`, `npm run release:cut`).
- v1.3.18–v1.3.34 highlights (shipped on `origin/main`):
  - retired local Provider Gateway / request proxy and remote LLM report generation (`a8f654f1`)
  - redesigned 4-view workspace (`Sessions`, `Subscription Quotas`, `Analytics`, `Work Review`) with sidebar/responsive navigation (`a6dacd14`)
  - added official CLI subscription quotas for Codex, Cursor (`/usage`), and Antigravity (`agy`), native macOS menu bar stacked quota pins, and 24h/7d/30d quota burn trend charts with Beijing-day alignment in Chinese (`v1.3.18`–`v1.3.34`)
  - added Antigravity transcripts, usage, model pricing matching, and CNY/USD local currency display (`v1.3.28`–`v1.3.32`)
  - added Langfuse-inspired Session Analysis dialog with per-turn trace bar chart, P50/P95 turn latency, TTFT, and per-tool call/error/latency statistics (`v1.3.19`, `v1.3.33`)
- Wave 0–3 optimizations implemented on `feat/mission-control-observability`:
  - **Wave 0**: aligned `AGENTS.md`, `README.md`, `README.zh-CN.md`, `docs/architecture/design-overview.md`, and `docs/planning/roadmap-next*.md` with `v1.3.34` and the "Local Mission Control × Agent Observability" positioning
  - **Wave 1A**: unified Claude Code (`claudeStatusLine` `rate_limits`) into `AccountQuotaProvider`, `AccountQuotaDashboard`, `PinnedQuotaStrip`, macOS menu bar bitmap (`quotaProviderMarks`), and `AccountQuotaTrend`; added deterministic quota burn-rate pacing (`quotaPacing.ts`), healthiest-pool navigator, and low/reset native notifications
  - **Wave 1B**: added real-time deterministic session diagnostics (`sessionDiagnostics.ts`: tool retry loops, cache-hit drop, context cliff, cost spike, same-workspace collision), 1-click redacted cross-agent Handoff Pack (`handoffPack.ts`), and Prompt Cache Savings ROI in `AnalyticsPage`
  - **Wave 2A**: added read-only lock-free Git context service (`gitContextService.ts`, `GIT_OPTIONAL_LOCKS=0`), branch/worktree badges on session rows, and live Git branch/dirty-file injection into Handoff Pack
  - **Wave 2B**: correlated `WorkReviewPage` with daily local Git commit/diff stats, added 1-click redacted Standup & Range Markdown export (`workReviewExport.ts`), added SQLite FTS5 trigram full-text memory search in `historyStore.ts`, and added `⌘K` Command Palette (`CommandPalette.tsx`)
  - **Wave 2C**: added live macOS menu bar session status title (`!attention ●running`) and interactive Menu Bar Popover (`createTrayPopoverWindow.ts`, `TrayPopover.tsx`)
  - **Wave 3A**: added cross-session Global Tool & MCP Observability (`globalToolObservability.ts`, `ToolObservabilityPanel.tsx`) in `AnalyticsPage`
  - **Wave 3B**: added read-only Agent Environment Auditor & factual Capability Coverage Matrix (`environmentAuditService.ts`, `EnvironmentAuditPanel.tsx`) in Settings → Integrations
  - **Wave 3C**: added OpenCode watcher/adapter (`opencodeSessionWatcher.ts`), Gemini CLI watcher/adapter (`geminiSessionWatcher.ts`), and Claude Code Agent Teams / subagent folding (`claudeAgentTeams.ts`)
  - **Wave 3D**: added opt-in loopback-only local OTLP/HTTP JSON receiver (`otlpReceiver.ts`, `OtlpReceiverPanel.tsx`, default disabled on `127.0.0.1:43180`) and zero-dependency `codepal` Companion CLI (`scripts/codepal-cli.mjs`)
  - **Wave 3E**: added 30-second first-run Auto-Discovery onboarding card in `SessionWorkspace.tsx` and Homebrew Cask template (`packaging/homebrew/codepal.rb`)
- v1.1.0 shipped: macOS notifications and sounds, session restore on app update, send-message UI scaffolding, click-to-navigate with `open -a` fallback
- v1.1.1 shipped: terminal metadata capture at hook time, capability-gated send-message (tmux / Ghostty), per-terminal precise jump dispatch
- v1.1.2 shipped: blocking-hook TTL fix, handshake for half-alive CodePal
- v1.1.3 shipped: removed Claude PreToolUse blocking hook, CodePal is now dashboard-only for Claude approval
- v1.1.4 shipped: Qoder / Qwen / Factory agent support, dashboard polish from dogfood pass
- v1.1.5 shipped: WezTerm / kitty / iTerm2 send-message and jump, updater double-spawn fix, notarization fix, E2E stability
- v1.1.6 shipped: standalone Analytics page and HTML reports, clearer Provider Gateway settings, Phase 1 dashboard polish, Codex subexecution merge/noise reduction
- v1.1.7 shipped: Claude / Codex usage backfill, longer analytics retention, readable Top Sessions, and clearer compact Analytics cards
- v1.1.8 shipped: macOS release hotfix for the v1.1.7 app bundle signature failure, plus stricter packaged-artifact validation
- v1.1.9 shipped: legacy analytics history migration startup fix, history-disabled startup fallback, and explicit startup failure logging
- v1.1.10 shipped: analytics duplicate cleanup, Codex token snapshot dedupe, and Codex cached-input accounting fix
- v1.1.11 shipped: Claude statusLine model-id enrichment, Codex timeline noise filtering, estimated cost per agent in usage strip, background hook startup fix
- v1.2.0 shipped: Report Facts + work items + operation flow + LLM report generation, attention queue banner, SVG line trend chart with LTTB, Work Health strip, agent filter chips, report settings panel, semantic built-in themes
- v1.3.0 shipped: Daily Work Review, project grouping / attribution across sessions and analytics, live session run and context metrics, persisted Analytics filters, review noise reduction
- v1.3.1 shipped: session noise filtering, unified token / cost formatting across monitoring surfaces, Analytics simplification, 30-day Work Review coverage, and Analytics / Work Review daily usage alignment
- v1.3.2 shipped: clean patch release from the CI-stable follow-up commit after v1.3.1 tag checks exposed timezone-sensitive Work Review / Analytics test expectations
- v1.3.3 shipped: compact assistant-attached tool markers, latest Codex model metadata, project/token-type Analytics trend grouping, and rounded Analytics summary cards
- v1.3.4 shipped: Provider Gateway vendor configuration polish, provider edit responsiveness fix, Analytics summary/trend refresh wiring, and Codex diagnostics legacy-hook suppression
- v1.3.5 shipped: Analytics chart-domain refresh fix and report-format alignment follow-up
- v1.3.6 shipped: Provider Gateway client mutation paths disabled while the safety model is tightened
- v1.3.7 shipped: safer opt-in Provider Gateway setup, startup safety hardening, Work Review light-theme polish, Follow system theme, and pricing sync refresh
- v1.3.8 shipped: cross-agent session lifecycle alignment, legacy reply / pending-action response UI disabled, and ACP Sessions documented as the next major operation-entry direction
- v1.3.9 shipped: macOS updater zip repackaging from the final signed app, final asset signing checks, post-upload release asset validation, and Daily Trend grouping by Agent / Model
- v1.3.10 shipped: stale updater-cache self-healing after completed installs, updater state alignment with the installed app version, locally configured CodeBuddy quota fetching through the authenticated browser session, and CodeBuddy cache-hit token parsing for OpenAI-compatible usage payloads
- v1.3.11 shipped: final release upload now re-uploads the rebuilt zip/dmg alongside refreshed blockmaps and `latest-mac.yml`, preventing updater metadata from pointing at a stale zip asset
- v1.3.12 shipped: update installation lifecycle fix so downloaded macOS updates can quit, replace, and relaunch CodePal reliably
- v1.3.13 shipped: verified CodeBuddy Code / IDE quota fetching, configurable quota refresh interval, available-percentage usage strip wording, and clearer cross-agent tool-call labels
- v1.3.14 shipped: macOS ShipIt install kickstart fallback plus startup self-healing for newer pending updater bundles already staged in the local cache
- v1.3.15 shipped: CodeBuddy Code login window display/error handling hardened, and the ShipIt install fallback carried forward for real in-app update validation
- v1.3.16 shipped: CodeBuddy login/quota windows detached from the main panel, session project attribution locked after first valid resolution, and stale ShipIt pending-update cache treated as a quiet no-op
- v1.3.17 shipped: model pricing history modal polish, non-current pricing event filtering, and test alignment for vendor filters / Provider Gateway health checks
- v1.3.5 validation covered the Analytics chart-domain refresh regression and report-format alignment follow-up found after v1.3.4:
  - `npm test -- src/renderer/components/AnalyticsPage.test.ts src/renderer/components/AnalyticsLineChart.test.tsx src/renderer/App.test.tsx`
  - `npm test -- src/main/report/generateHtmlReport.test.ts`
  - `npm run lint`
  - `npm run build`
  - `git diff --check`
- v1.3.8 local validation on 2026-06-07 covers lifecycle alignment, disabled native-session reply paths, ACP Sessions documentation, and release version bump:
  - `npm test`
  - `npm run lint`
  - `npm run build`
- v1.3.9 local validation on 2026-06-08 covers the macOS updater packaging hotfix, release asset validation hardening, and Daily Trend Agent / Model grouping:
  - `npm test -- src/main/releaseBuild/afterAllArtifactBuild.test.ts`
  - `npm test -- src/renderer/components/AnalyticsLineChart.test.tsx src/renderer/components/AnalyticsPage.test.ts src/renderer/projectViewPreferences.test.ts src/main/releaseBuild/afterAllArtifactBuild.test.ts`
  - `npm run lint`
  - `npm test`
  - `npm run build`
  - `git diff --check`
- v1.3.10 local validation on 2026-06-08 covers updater stale-pending self-healing, locally configured CodeBuddy quota compatibility, and CodeBuddy cache-hit token parsing:
  - `npm test -- src/main/update/updateService.test.ts src/main/usage/codebuddyQuotaService.test.ts src/shared/appSettings.test.ts src/main/settings/settingsService.test.ts`
  - `npm test -- src/main/codebuddy/codebuddySessionWatcher.test.ts src/main/ingress/hookIngress.test.ts src/main/update/updateService.test.ts src/main/usage/codebuddyQuotaService.test.ts src/shared/appSettings.test.ts`
  - `npm run lint`
  - `npm test`
  - `npm run build`
  - `git diff --check`
- v1.3.11 local validation on 2026-06-08 covers final release upload hardening plus the carried updater / CodeBuddy fixes:
  - `npm test -- src/main/releaseBuild/finalizeMacReleaseMetadataScript.test.ts src/main/codebuddy/codebuddySessionWatcher.test.ts src/main/ingress/hookIngress.test.ts src/main/update/updateService.test.ts src/main/usage/codebuddyQuotaService.test.ts src/shared/appSettings.test.ts`
  - `npm run lint`
  - `npm test`
  - `npm run build`
  - `git diff --check`
- v1.3.13 local validation on 2026-06-09 covers CodeBuddy quota fetching/display, refresh configuration, available-percentage usage strip wording, and the carried cross-agent tool-call label cleanup:
  - `npm test -- src/renderer/components/UsageStatusStrip.test.tsx src/renderer/App.test.tsx`
  - `npm test -- src/renderer/components/AnalyticsPage.test.ts src/renderer/components/UsageStatusStrip.test.tsx`
  - `npm run lint`
  - `npm test`
  - `npm run build`
  - `git diff --check`
- v1.3.14 local validation on 2026-06-09 covers the macOS updater install handoff after the update package has downloaded but ShipIt remains pending under launchd:
  - `npm test -- src/main/update/macShipItKickstart.test.ts src/main/startupSafety.test.ts`
  - `npm run lint`
  - `npm test`
  - `npm run build`
  - `npm run test:e2e`
  - `git diff --check`
- v1.3.15 local validation on 2026-06-09 covers the CodeBuddy Code login window hardening plus the updater verification release target used to validate the fixed in-app install flow from v1.3.14:
  - `npm test -- src/main/usage/codebuddyQuotaService.test.ts`
  - `npm run lint`
  - `npm test`
  - `npm run build`
  - `npm run test:e2e`
  - `git diff --check`
- v1.3.16 local validation on 2026-06-09 covers CodeBuddy login-window detachment, stable session project attribution, and stale ShipIt pending-cache handling:
  - `npm test -- src/main/update/macShipItKickstart.test.ts`
  - `npm test -- src/main/session/sessionStore.test.ts src/main/history/historyRuntime.test.ts src/main/usage/codebuddyQuotaService.test.ts src/main/usage/codebuddyQuotaWindow.test.ts`
  - `npm run lint`
  - `npm test`
  - `npm run build`
  - `npm run test:e2e`
  - `git diff --check`
- v1.3.17 local validation on 2026-06-10 covers model pricing history modal polish, non-current pricing event filtering, Analytics vendor-filter preference alignment, and Provider Gateway health-check dedupe expectations:
  - `npm test -- src/main/history/historyStore.test.ts -t "omits non-current models from pricing change events"`
  - `npm test -- src/main/history/historyStore.test.ts src/shared/pricingHistory.test.ts src/renderer/components/ModelPricingTrendChart.test.tsx`
  - `npm test -- src/renderer/components/AnalyticsPage.test.ts src/renderer/components/ModelPricingTrendChart.test.tsx`
  - `npm test -- src/renderer/projectViewPreferences.test.ts src/main/gateway/claudeDesktopGateway.test.ts`
  - `npm test`
  - `npm run lint`
  - `npm run build`
  - `npm run test:e2e`
  - `npm run dist:mac`
  - `node scripts/verify-mac-release-assets.cjs <current 1.3.17 assets>`
  - `git diff --check`
- v1.3.0 local lint / test / build verification is green on 2026-05-26:
  - `npm run lint`
  - `npm test` — 976 tests across 107 files, all passing
  - `npm run build`
  - `npm run test:e2e` — 17 Playwright tests, all passing
  - `git diff --check`
- v1.3.2 local release-candidate validation on 2026-06-01 covers the v1.3.1 CI recovery patch:
  - `npm run lint`
  - `TZ=UTC npm test`
  - `npm run build`
  - `npm run test:e2e`
  - `git diff --check`
- v1.3.3 macOS release validation on 2026-06-03 covers the session timeline / Analytics polish patch:
  - `npm test` — 1016 tests across 107 files, all passing
  - `npm run lint`
  - `npm run test:e2e` — 17 Playwright tests, all passing
  - `npm run release:mac`
  - zip and DMG notarization both returned `Accepted`
  - zip-extracted and dmg-mounted apps passed `codesign --verify` and `spctl --assess`
  - GitHub Release `v1.3.3` published with refreshed `latest-mac.yml`
- Current post-v1.1.11 dev validation on 2026-05-21 covered the first visual-system and expanded-session usage pass:
  - semantic built-in themes: `graphite-ops` and `paper-ops`
  - footer-level per-session usage stats for requests, input, output, cache, and estimated cost
  - clearer session detail partitioning without a heavy top-level ReviewCard
  - hover-only session delete affordance
  - light-theme Analytics table readability
  - `npm test -- src/renderer/styles.test.ts`
  - `npm run lint`
  - `npm run build`
  - `npm test`
  - `npx playwright test -c playwright.e2e.config.ts tests/e2e/codepal-analytics.e2e.ts`
  - `npx playwright test -c playwright.e2e.config.ts tests/e2e/codepal-session-expand-scroll.e2e.ts`
  - `git diff --check`

## What Already Exists

### App Shell

- CodePal desktop main process, preload bridge, tray, and floating window shell
- Renderer monitoring panel with status bar, session rows, recent-activity hover details, a conditional update status button, and a full settings drawer for integrations, display, usage, maintenance, and support
- Display preferences now include two built-in theme templates, `graphite-ops` and `paper-ops`; the renderer uses a semantic CSS token contract so text, surfaces, session rows, timelines, footers, and analytics tables are theme-driven rather than hard-coded per component.
- Shared session and payload types in `src/shared/`

### Monitoring Flow

- 接入源 -> 主进程 -> ingress -> session store -> renderer
- 默认使用本机端口接收事件
- 也支持通过本机 socket 路径接收事件

### Current Phase Focus

- Phase 1 product validation is now explicitly dashboard-first
- Main UI prioritizes session/activity/usage visibility, not control-loop visibility
- Existing pending-action/control code remains in-repo, but is no longer the primary user-facing path
- Cursor remains available in-repo and continues to calibrate usage plus dashboard connection flow
- GoLand and PyCharm now feed the shared monitoring/dashboard path through the shared CodeBuddy JetBrains plugin watcher/framework, including usage visibility; other JetBrains IDEs may reuse the same framework later, but they are outside the current V1 calibrated / accepted scope
- Next-stage planning now treats CodePal as a free local AI coding control tower and operations memory for heavy AI-coding users, with observe-only native sessions, CodePal-owned ACP Sessions, work item flow, LLM reports, workflow health, factual source / coverage transparency, Attention Queue, community ecosystem, and optional shared ops visibility as additive roadmap tracks.
- The near-term action layer should be user-triggered, capability-gated, preflighted, locally logged, and explicitly not an autonomous agent scheduler.

### Current Adapters

- Codex session-log adapter now reads `~/.codex/sessions/**/*.jsonl` and maps recent active session files into the shared session model
- Cursor normalizer plus executable hook bridge remain in-repo for ongoing calibration
- CodeBuddy now has both hook normalization and local transcript watching under `~/.codebuddy/projects/**/*.jsonl`, so assistant replies and tool activity can enter the shared dashboard timeline; state payloads may identify sessions with `session_id` / `sessionId` or `conversation_id` / `conversationId`
- GoLand and PyCharm integrate through the shared CodeBuddy JetBrains plugin watcher/framework rather than separate adapters, and they now participate in the same usage-visible baseline; other JetBrains IDEs may reuse the same framework, but they are not part of the current V1 calibrated / accepted scope
- Cursor and Codex activity flow now normalize into shared `ActivityItem[]` session activity records before render
- Claude Code now also feeds the shared monitoring model by reading `~/.claude/projects/**/*.jsonl`, including user/assistant/tool activity plus first-pass token usage
- CodeBuddy transcript watching now also feeds the shared monitoring model by reading `~/.codebuddy/projects/**/*.jsonl`, including user / assistant / tool activity for the first confirmed transcript shape
- CodeBuddy CN app `ui_messages.json` watching also suppresses JSON-only follow-up completion payloads while preserving real follow-up questions and `conversationId` metadata
- Cursor and Codex now both have shared fixture-backed calibration baselines under `tests/fixtures/cursor/` and `tests/fixtures/codex/`, and those samples are exercised through adapter plus ingress / watcher tests
- Cursor tool-result calibration now covers MCP-style `response.result.content[].text` payloads, so richer tool output does not fall back to just the tool name
- Codex subexecution logs are now treated as internal activity when possible. `thread_source: "subagent"`, `source.subagent.other`, and `source: "subagent:<kind>"` all mark guardian / sandbox / subagent work for `cwd` + 30-minute-window merge into the nearest user session.
- Timeline and row presentation are now aligned to a dashboard-first baseline:
  - unified message / tool / sideband visual hierarchy
  - lower-noise suppression for duplicate or low-information rows
  - correlated Codex tool-call / tool-result recovery where upstream metadata allows it
  - Codex `Chunk ID` / shell-result boilerplate stays in expanded timeline but does not take over the main row title or collapsed summary
  - stronger `running` / `waiting` row distinction plus lightweight running motion
  - flat session ordering by `lastUserMessageAt`, then `updatedAt`
- In-memory session history still uses dashboard-oriented retention windows instead of accumulating forever:
  - `running` / `waiting`: retained
  - `completed` / `idle` / `offline`: 24 hours
  - `error`: 48 hours
- Full normalized session history is now also persisted locally in `~/Library/Application Support/codepal/history.sqlite`:
  - detailed session/activity retention defaults to 30 days
  - token usage analytics retention defaults to forever
  - old `retentionDays` settings are migrated to the nearest supported detail-retention preset
  - automatic max-size trimming has been removed; the settings UI shows current DB size and keeps clear actions explicit
  - full history is read on demand in the existing expanded session details view
  - clearing persisted history only removes CodePal-managed SQLite history, not upstream logs
- Expanded session rows now keep the outer session list pinned to the expanded row bottom while the details panel grows, so opening a lower row does not leave the newest details below the visible viewport
- Expanded session details no longer treat ReviewCard as the primary surface. The useful deterministic metrics are constrained to the footer layer: request count, input/output/cache tokens, and estimated cost when usage data is available.
- The post-v1.0.3 patch candidate currently includes:
  - refreshed brighter app icon artwork
  - Retina-scale and larger-mask macOS menu bar template icon rendering
  - CodeBuddy `conversation_id` / `conversationId` session identity support
  - CodeBuddy CN app follow-up JSON cleanup
  - Cursor MCP-style `response.result.content[].text` tool-result extraction
  - fast unsigned `.app` generation through `npm run dist:mac:dir`

### Integration Settings

- Main process diagnostics now expose the current CodePal listener endpoint, executable entrypoint, and per-agent integration health (`active` / `legacy_path` / `repair_needed` / `not_configured`)
- Provider Gateway settings now expose:
  - active provider/profile
  - provider base URL
  - token configured/missing state without revealing the token
  - Claude-side model names and upstream model mappings
  - per-model health check results
  - Claude Desktop and Codex Desktop local client setup actions
- UI can write or repair user-level hook config for:
  - `Codex` via `~/.codex/config.toml` `notify = [...]` (live hook entry groundwork; session-log monitoring remains in place)
  - `Cursor` via `~/.cursor/hooks.json`
  - `CodeBuddy` via `~/.codebuddy/settings.json`
- Writes are idempotent and create a backup before changing an existing file; Provider Gateway client setup appends/updates its own entries, and explicit switch actions save prior defaults before changing the active client provider
- Invalid or incompatible existing config structures are reported back to the UI instead of being force-overwritten
- Codex diagnostics treat healthy session-log monitoring as the active path and suppress stale legacy `~/.codex/hooks.json` incompatibility warnings, because current Codex monitoring no longer depends on that legacy file
- Main process now also carries a dedicated usage aggregation path separate from session timeline state
- Usage analytics now backfills local Claude / Codex token history from `~/.claude/projects/**/*.jsonl` and `~/.codex/sessions/**/*.jsonl`; imported rows are keyed by source so startup rescans are idempotent. The backfill starts only after the renderer is ready and uses a cooperative async scanner so large local histories do not block app launch.
- Analytics now has a standalone renderer page with `today` / `7d` / `30d` presets, custom date ranges, compact model / agent breakdowns, and self-contained detailed HTML report generation.
- Analytics tables and charts now derive text, numeric, header, border, and active-tab colors from the theme token contract. `paper-ops` has explicit light-theme table text tokens plus E2E coverage so pale backgrounds do not wash out model names or numeric columns.
- Usage reports show Top Sessions by readable first-user-message summaries with a shortened session id fallback instead of leading with opaque UUIDs.
- Renderer top bar now uses a compact quota-first usage strip
- Usage strip now supports `compact` / `detailed` density, with reset times either shown inline or exposed by hover title
- Claude Code usage visibility is implemented through two sources:
  - transcript/session-log token usage from `~/.claude/projects/**/*.jsonl`
  - statusLine-derived `rate_limits` snapshots, retained as last-known local rate-limit data when Claude CLI provides them and hydrated back into the usage strip on app startup
- Settings layout is now grouped into:
  - `Overview`
  - `Provider Gateway`
  - `Agent Integrations`
  - `Preferences`
  - `Advanced`
- Settings navigation now favors short labels and section summaries instead of long repeated explanations
- Main panel now exposes actionable update states through a conditional update button; idle / up-to-date states do not permanently occupy header space
- The Maintenance update panel remains the detailed update control surface

### Release Build

- A macOS release build can be produced via `npm run dist:mac`
- A faster local unsigned `.app` test build can be produced via `npm run dist:mac:dir`
- Release artifacts include dmg, zip, blockmap files, and `latest-mac.yml`
- Signed / notarized distribution is the expected public release path when Apple credentials are configured
- v1.0.3 release assets are treated as shipped; future release work should preserve updater metadata and signing / notarization verification rather than re-describing v1.0.3 as pending
- v1.1.10 local unit / lint / build verification was green on 2026-05-19.
- v1.1.11 local unit / lint / build verification is green on 2026-05-20.
- v1.2.0 local lint / test / build verification is green on 2026-05-22:
  - `npm run lint` — clean
  - `npm test` — 905 tests across 100 files, all passing
  - `npm run build` — successful

### Pending Action Boundary

- `approval`
- `single_choice`
- `multi_choice`

These structured action types remain in shared types and lower-level transport tests, but CodePal no longer exposes them as a native-session operation surface. Pending cards are read-only in the UI, and `action_response` IPC is guarded off by default.

Legacy transport path retained for test coverage and future ACP-owned use:

`renderer -> preload -> main -> action_response line` → connect to the `responseTarget.socketPath` stored on that pending action (or env fallback socket when no target is set).

Same `sessionId` may have multiple pending actions at once; each keeps its own optional `responseTarget`, so concurrent blocking hooks can be modeled without conflating `actionId` lines. This is no longer a user-facing Allow/Deny surface for observed native sessions.

**Pending lifecycle cleanup (Phase 1, bounded):**

- Duplicate `action_response` payloads for the same `actionId` are rejected after the first successful handling (first-win).
- CodePal removes pending cards when an explicit per-action close signal arrives from the upstream flow.
- When no close signal arrives, pending cards can expire out of the actionable UI after a timeout.
- This is intentional **bounded stale-pending cleanup** for the panel; it is **not** a guarantee of perfect cross-surface consistency with every IDE or hook process.

## Confirmed Product Decisions

- Phase 1 is about unified monitoring first
- Header should only keep high-frequency, actionable information
- Default panel should feel like a usable dashboard, not a control console
- Hover should reveal more context without forcing deep navigation
- Tool identity should use logo-like markers or letter badges
- `text_input` belongs to Phase 2, not Phase 1
- “Do everything in the current window” is not a Phase 1 hard promise
- Next-stage product work should prioritize personal AI work memory and workflow-health diagnostics over team analytics or new control loops
- CodePal should not frame workflow-health data as individual developer productivity scoring
- The roadmap should be additive, not a replacement of existing valuable tracks: Work Item Flow, ACP Sessions, LLM Reports, Workflow Health, Source / Coverage Transparency, Ambient Presence, and Team Later remain in scope with updated boundaries.
- CodePal's next positioning is "free local AI coding control tower and operations memory" rather than a paid dashboard, team admin surface, bossware product, or execution platform replacement.
- Session Operations should cover navigation and management for observed native sessions, while operation entry belongs to CodePal-owned ACP Sessions. `open_repo` should wait for reliable workspace paths, and session outcome should be derived from work item flow only if it becomes useful.
- Capability Manifest and local Action Broker are the preferred primitives for adding operations without renderer-side guessing or agent-scheduler framing.
- Attention Queue should route user attention to waiting, idle, errored, expensive, quota-pressured, or repair-needed work; it should not automatically assign, execute, approve, merge, or switch agents.
- The current product strategy is free user gathering and daily habit formation first; billing, cloud sync, and Pro / Team / Enterprise packaging should not drive near-term roadmap decisions.

## Important Files

- `README.md`: current repo-level overview and commands
- `AGENTS.md`: session startup expectations and guardrails
- `docs/architecture/design-overview.md`: product framing, architecture layers, and capability boundaries
- `docs/planning/roadmap-next.md`: current next-stage roadmap
- `docs/planning/research/deep-research-report.md`: research source for the roadmap update
- `docs/release/notes/`: release notes consumed by release automation and GitHub releases
- `docs/support/`: release-facing privacy, support-scope, and troubleshooting docs
- `src/main/`: CodePal desktop main process, ingress, IPC Hub, session store
- `src/main/gateway/`: local provider gateway, token store, health checks, Codex Responses adapter, and desktop client setup writers
- `src/renderer/`: monitoring UI
- `src/adapters/`: external event normalization
- `src/shared/`: shared session and response payload types
- `src/main/hook/`: executable hook entry and bridge modules

## Validation Commands

Minimum acceptance validation for the current handoff:

```bash
npm test
npm run lint
npm run build
```

Extended validation commands:

```bash
npm run test:e2e
npm run dist:mac
```

## Known Gaps

- Provider Gateway currently supports the MiMo provider through an Anthropic-compatible upstream and a Codex Responses-to-Anthropic adapter. Broader provider types such as OpenAI-compatible, Bedrock, and Vertex remain future profile/adapter work.
- Codex Gateway support is a protocol bridge for `/v1/responses`; advanced Codex tool-call parity depends on what upstream MiMo exposes through the Anthropic-compatible messages API and needs further real-session calibration.
- Codex integration currently focuses on session/activity visibility; structured pending-action write-back is not part of the current primary UX
- Cursor full hook-event calibration is still being expanded beyond the current normalized subset; unknown payloads should continue to be pushed down into adapter/normalizer work instead of renderer-side guessing
- GoLand and PyCharm should stay on the shared CodeBuddy JetBrains plugin watcher/framework path; other JetBrains IDEs may reuse the same framework, but they are not part of the current V1 calibrated / accepted scope
- Claude Code has visible token usage plus statusLine-derived quota snapshots when upstream `rate_limits` are present; provider-authoritative MiMo quota is not implemented because the official MiMo docs expose dashboard usage, compatible inference APIs, and RPM/TPM rate limits, but no stable account quota/reset API endpoint
- MiMo provider quota should stay dashboard/manual until MiMo publishes an official account usage or remaining-quota API. The official sources checked on 2026-05-19 were `https://www.mimo-v2.com/docs/faq`, `https://www.mimo-v2.com/docs/pricing`, and `https://www.mimo-v2.com/docs`
- CodeBuddy still needs broader real-payload and transcript-shape calibration beyond the current normalized subset
- CodePal-owned app, docs, packaged macOS, and tray icon assets now use the refreshed centered monitoring-panel mark; third-party agent icon normalization remains future polish
- CodePal → codeagent structured message delivery through the legacy native-session path is disabled. Even where terminal delivery is technically possible, CodePal must not inject text into an agent session it does not own.
- CodePal no longer presents Claude PreToolUse as a dashboard approval loop. Agent-native approval remains the source of truth; Codex remains blocked by upstream (`notify` hook is completion-only), and CodeBuddy still only supports heuristic external-approval display because upstream `permission_prompt` payloads do not yet include a structured `pendingAction` or a decision write-back channel.
- CodePal-owned ACP Sessions are the planned future operation entry. In that model, CodePal can operate only on sessions it creates or explicitly loads through ACP; already-running native Claude / Codex / Cursor / CodeBuddy sessions remain observe-only by default.
- GitHub Project creation is blocked until `gh auth refresh -s project,read:project` is completed

## Delivery Baseline

### Stable Now

- CodePal Phase 1 is a unified monitoring panel first, not a full multi-agent control console
- Main app shell, tray, floating panel, separate settings window, and local packaging flow are already usable
- Shared session model plus `ActivityItem[]` timeline model are already the renderer-facing baseline
- Cursor and Codex both feed the shared monitoring surface; Cursor does so through hook ingress, Codex currently does so through session-log watching
- GoLand and PyCharm session presence and usage visibility now also feed the shared monitoring surface through the shared CodeBuddy JetBrains plugin watcher/framework
- Supported in-app structured actions remain in the codebase for lower-level transport coverage, but are disabled from the primary UI / IPC path until CodePal owns the session through ACP:
  - `approval`
  - `single_choice`
  - `multi_choice`
- Integration diagnostics and repair flow are already in place for Cursor and CodeBuddy user-level hook config
- Integration diagnostics and repair flow are already in place for all supported agents
- Claude Code token usage and statusLine `rate_limits` snapshots are already visible in the shared usage surface when available, including last-known cached rate-limit snapshots after restart
- Token analytics are now available on a standalone Analytics page, including persisted Claude / Codex token records, daily trends, model breakdowns, custom ranges, and HTML reports.
- Antigravity token usage is read from local `~/.gemini/antigravity{,-cli}/conversations/*.db` trajectories (startup backfill plus a debounced refresh after Antigravity hook events). Rows are keyed by request id so forked conversations do not double count.
- Historical cost estimation resolves raw model ids (`cursor/claude-opus-5-5@1m`, `claude-opus-5-5-high`) to their priced canonical model, and usage recorded before a model's first pricing snapshot uses its earliest known price instead of `$0`.
- Analytics overview uses locale-aware compact units (`千 / 万 / 亿` for Chinese, `K / M / B` for English) with token composition, cost-per-request, and agent / model share cards.
- Subscription quotas include a trend chart. Every fresh quota read is stored in `quota_samples` (only when local history is enabled; unchanged readings are re-recorded at most every 15 minutes; 30-day retention). The chart draws remaining percent per window over 24h / 7d / 30d and breaks lines where CodePal was not watching. The default "All" view shows every provider at once (one colour per provider, line style per window); single-provider views remain available.
- Renderer images under 4 KB must be imported with `?no-inline`: the renderer CSP (`default-src 'self'`) blocks `data:` URLs. `src/renderer/assetImports.test.ts` guards this.
- Codex `cache_write_input_tokens` (reported for Cursor-routed models) are stored as `cache_creation_tokens`; Codex includes them in `input_tokens`, so stored input excludes both cache reads and cache writes. Source keys are unchanged, so a backfill corrects existing rows in place.
- magpie gap fill (`src/main/magpie/magpieUsage.ts`): when Codex goes through the magpie gateway, some upstreams (Cursor) send no usage back and Codex logs the request as zero. CodePal reads `~/.config/magpie/usage.jsonl` and imports a magpie row when Codex logged the same `response_id` in a `token_usage_record` with zero usage (`source_kind = magpie-usage`, key `magpie:<response_id>`). Startup backfill collects zero-usage response ids during the Codex import; a live refresher follows new magpie rows every minute and retries unmatched rows for 15 minutes.
- magpie session fill: magpie rows from Codex sessions that CodePal has never seen (rollout deleted, archived, or never written, e.g. ephemeral review threads) are imported on their own (`magpie-session:<response_id>`, session id = magpie's `session`, `codex/` route prefix stripped from the model). Dedupe is per session: a session with a file under `~/.codex/sessions` or any non-magpie Codex usage in the DB stays Codex-authoritative, response ids Codex already logged are skipped, and backfill deletes `magpie-session:` rows once Codex reports that session. Live rows are imported after the 15-minute wait when no Codex session file appears.
- Antigravity transcripts (`src/main/antigravity/antigravityTranscript.ts`): Antigravity hooks only carry status, so CodePal reads `~/.gemini/antigravity{,-cli}/brain/<conversation>/.system_generated/logs/transcript.jsonl` for prompts, replies, tool calls and results (results matched to calls in order). Live sync runs 1.5s after each Antigravity hook event; startup backfill imports all transcripts. Item ids are stable (`antigravity:<cid>:<step>:…`) and the resume offset is kept in `history_meta` (`antigravity-transcript-offset:<cid>`), only advancing past lines whose tool calls already have results.
- Display currency (`src/shared/currency.ts`): zh-CN shows CNY, English shows USD, converted at the fixed rate `USD_TO_CNY_RATE = 7.2`. Stored prices stay in USD.
- Session analysis returns up to 500 turns (was 20), and the turn picker has previous/next buttons. The session window's virtual list throttles scroll updates to animation frames and compensates scroll position when items above the viewport change height.
- Session analysis adds Langfuse-style observability (`src/main/history/sessionActivityAnalysis.ts`, `src/renderer/sessionObservability.ts`). Each turn is treated as a trace with latency, time to first response (first assistant message, tool call or LLM request), LLM requests (generations) from `token_usage` with historical-price cost (unpriced requests counted as 0 and flagged), tool calls and errors. The dialog shows a per-turn bar chart (latency / tokens / cost, click to drill in), session P50/P95 turn latency, and a per-tool table with calls, error rate, P50/P95 and total time.
- Quota trend windows follow Beijing calendar days in Chinese: "今天" runs from 00:00 Asia/Shanghai to now, and 7d/30d start at a Beijing midnight and also end now (the axis spans at least one hour right after midnight). English keeps rolling 24h / 7d / 30d windows in local time. Lines are named "model family · period" (`describeQuotaWindow`, e.g. "Gemini · 5 小时", "Claude / GPT · 每周"): each family keeps one colour, 5h is solid and weekly dashed, and the legend / tooltip group periods under their family.
- In-app updates download in the background as soon as a new version is found (skipped versions excepted); the main button then reads "Restart to update". Failed background downloads surface as an error and are retried by the hourly check.
- Daily Work Review is available as a personal memory surface over current and persisted sessions. It groups recent work by day and project, separates completed and ongoing items, labels managed / observed sources, and keeps current-session jump affordances available where possible.
- Project attribution is shared across session history, usage backfill, session list grouping, Analytics filters, notifications, and Work Review entries so repository-level scans no longer depend on a single renderer-only grouping path.
- Session rows now expose running duration, latest running duration, total session duration, and context pressure when source data supports those signals.
- Expanded-session usage is available as a compact footer summary. It intentionally stays low-profile and deterministic instead of becoming a large ReviewCard or duplicating the timeline.
- Built-in visual themes are now part of the renderer baseline through semantic tokens. `graphite-ops` and `paper-ops` cover dark and light usage, and Analytics table readability has focused regression coverage.
- Header usage display, update status visibility, compact settings navigation, and settings regrouping are already in place
- Provider Gateway is a first-class settings feature: CodePal can run a local gateway on `127.0.0.1:15721`, manage provider token presence separately from client configs, expose mapped MiMo models, health-check upstream mappings, and provide reversible Claude Desktop / Codex Desktop switch actions with restart guidance
- Session ordering and expiration now follow dashboard-oriented defaults
- Persisted session history is now available across app restarts, while the main list remains summary-first
- Expanded session details preserve bottom visibility for lower rows while keeping the internal history timeline scroll behavior intact

### Explicitly Deferred

- ACP Sessions implementation and registry-backed agent discovery
- freeform `text_input`
- moving control-loop UX back onto the main dashboard path
- team sharing, cloud sync, billing, and broader control surfaces until the individual local workflow has proven sustained value
- any productivity-scoring or team-ranking surface

### v1.1.0-v1.3.17 Release Track

v1.1.0 through v1.3.17 are shipped. See individual release notes for details:

- `docs/release/notes/release-notes-v1.1.0.md` — macOS notifications, session restore, send-message UI scaffolding, click-to-navigate (open -a)
- `docs/release/notes/release-notes-v1.1.1.md` — terminal metadata capture, capability-gated send-message (tmux / Ghostty), per-terminal jump dispatch, keep-alive cleanup
- `docs/release/notes/release-notes-v1.1.2.md` — blocking-hook TTL fix, sendEventLine handshake
- `docs/release/notes/release-notes-v1.1.3.md` — removed Claude PreToolUse blocking hook, dashboard-only for Claude approval
- `docs/release/notes/release-notes-v1.1.4.md` — Qoder / Qwen / Factory agent support, dashboard polish
- `docs/release/notes/release-notes-v1.1.5.md` — WezTerm / kitty / iTerm2 send-message and jump, updater double-spawn fix, notarization fix
- `docs/release/notes/release-notes-v1.1.6.md` — Analytics page, Provider Gateway settings, dashboard polish, Codex subexecution merge
- `docs/release/notes/release-notes-v1.1.7.md` — Claude / Codex usage backfill, analytics retention, readable Top Sessions
- `docs/release/notes/release-notes-v1.1.8.md` — macOS launch hotfix and stricter release artifact validation
- `docs/release/notes/release-notes-v1.1.9.md` — legacy analytics history migration startup fix and history-disabled startup fallback
- `docs/release/notes/release-notes-v1.1.10.md` — analytics duplicate cleanup, Codex token snapshot dedupe, and cached-input accounting fix
- `docs/release/notes/release-notes-v1.1.11.md` — Claude statusLine model-id enrichment, Codex timeline noise filtering, estimated cost per agent, background hook fix
- `docs/release/notes/release-notes-v1.2.0.md` — Report Facts, work items, operation flow, LLM reports, attention banner, SVG line trend chart, Work Health strip, agent filters, report settings, semantic themes
- `docs/release/notes/release-notes-v1.3.0.md` — Daily Work Review, project grouping, live run / context metrics, persisted Analytics filters, review noise reduction
- `docs/release/notes/release-notes-v1.3.1.md` — session noise filtering, unified usage formatting, 30-day Work Review coverage, Analytics / Work Review daily usage alignment
- `docs/release/notes/release-notes-v1.3.2.md` — clean CI-stable patch release for the v1.3.1 usage-alignment work, with timezone-stable Work Review / Analytics test coverage
- `docs/release/notes/release-notes-v1.3.3.md` — compact session tool markers, latest model metadata, Analytics project trend grouping, and rounded summary cards
- `docs/release/notes/release-notes-v1.3.4.md` — Provider Gateway setup polish, provider edit responsiveness, Analytics refresh wiring, and Codex diagnostics cleanup
- `docs/release/notes/release-notes-v1.3.5.md` — Analytics refresh regression fix and Provider Gateway client mutation safety tightening
- `docs/release/notes/release-notes-v1.3.6.md` — release-facing safety patch for disabled client mutation paths
- `docs/release/notes/release-notes-v1.3.7.md` — safer opt-in Provider Gateway setup, startup safety, Work Review light-theme polish, Follow system theme, and pricing refresh
- `docs/release/notes/release-notes-v1.3.8.md` — session lifecycle alignment, disabled legacy reply / pending-action response entry points, and ACP Sessions roadmap handoff
- `docs/release/notes/release-notes-v1.3.9.md` — macOS updater zip repackaging, final signing checks, and release checklist hardening
- `docs/release/notes/release-notes-v1.3.10.md` — updater stale-cache self-healing, locally configured CodeBuddy quota fetching, and CodeBuddy cache-hit parsing
- `docs/release/notes/release-notes-v1.3.11.md` — final release asset upload hardening and updater metadata alignment
- `docs/release/notes/release-notes-v1.3.12.md` — macOS update installation lifecycle fix
- `docs/release/notes/release-notes-v1.3.13.md` — verified CodeBuddy quota display, configurable refresh interval, available-percentage wording, and clearer tool-call labels
- `docs/release/notes/release-notes-v1.3.14.md` — macOS ShipIt install kickstart fallback and startup self-healing for pending updater bundles
- `docs/release/notes/release-notes-v1.3.15.md` — CodeBuddy Code login window hardening plus updater verification release target
- `docs/release/notes/release-notes-v1.3.16.md` — CodeBuddy login-window detachment, stable project attribution, and quiet stale ShipIt cache handling
- `docs/release/notes/release-notes-v1.3.17.md` — model pricing history modal polish, non-current pricing event filtering, and vendor-filter / Gateway health-check test alignment

## Next Product Direction Handoff

The next planning baseline comes from `docs/planning/research/deep-research-report.md` and is now captured in `docs/planning/roadmap-next.md`.

The main product shift is:

- from "more monitoring signals" to **personal AI coding operations memory**
- from generic analytics to **workflow health** and **tool-friction diagnostics**
- from hidden confidence assumptions to factual **source / coverage transparency** only where it affects decisions
- from early team/billing work to proving sustained **individual local-first value**

Recommended next implementation sequence (updated 2026-05-29):

1. ~~Keep per-session deterministic metrics at the footer level~~ — done (v1.2.0)
2. ~~Evolve the Work Review surface~~ — done (v1.3.0): Daily Work Review with project grouping and session evidence
3. ~~Define the Report Facts schema~~ — done (v1.2.0)
4. ~~Work item flow and local operation logging~~ — done (v1.2.0); managed CLI task infrastructure is superseded by the ACP Sessions direction and should not be merged as the primary control model
5. ~~Manual LLM-generated reports~~ — done (v1.2.0)
6. Treat data-source transparency as factual provenance — next up: data layer exists in ReportFacts, UI indicators pending
7. Add broader workflow-health signals and Attention Queue
8. Revisit ambient presence only after attention signals are useful
9. Revisit team, billing, cloud sync, or remote analytics only after the privacy and support contracts are redesigned

Documentation handoff for future edits:

- keep `docs/architecture/design-overview.md` focused on product and architecture boundaries
- keep `docs/context/current-status.md` focused on shipped implementation state, validation, known gaps, and next handoff
- keep `docs/planning/roadmap-next.md` focused on priorities and sequencing
- put release notes in `docs/release/notes/`
- put historical one-off notes under `docs/context/handoffs/` or `docs/archive/`, not at `docs/` root

## Next-Step Pointer

For release-facing and forward-looking work, use:

- `docs/context/handoffs/2026-05-07-provider-gateway-handoff.md` for the Provider Gateway / MiMo / Claude Desktop / Codex Desktop handoff
- `docs/release/notes/release-notes-v1.1.11.md` for the v1.1.11 release
- `docs/planning/roadmap-next.md` for work item flow, ACP Sessions, LLM reports, workflow health, source / coverage transparency, individual Pro sequencing, and team/cloud deferral
- `docs/release/release-checklist.zh-CN.md` for the final operator-facing release checklist
