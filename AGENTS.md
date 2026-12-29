# CodePal Agent Guide

CodePal is a local-first, non-intrusive macOS companion for developers using multiple agents. It connects live sessions, quotas, diagnostics and work review. Keep native agents in control.

## Start with the task

- Check the checkout and existing changes before editing. Use the affected code, nearby tests and the nearest `package.json` for current behavior, version and commands. A checkout version alone does not prove a release shipped.
- For product scope, use `README.md`. For trust boundaries and cross-process changes, read the relevant section of `docs/architecture/design-overview.md`. For a handoff, look up the feature in `docs/context/current-status.md`. Consult `docs/planning/roadmap-next.md` for planning and `docs/README.md` for navigation. Check historical claims against the current branch.
- Run focused tests in the package that owns the change. The root uses `npm test -- <affected-test-path>`. Check a nested prototype against its own scripts before relying on the desktop suite. For UI work exercise the changed flow with synthetic sessions in the running app. Check the relevant languages, themes and window sizes. Inspect a recording for transitions or timing issues when available. State which interactions were actually verified.
- Keep release and regression gates below. Use the current release procedure only when the user requests a release. Do not infer permission to tag, push or publish from a verification request.

## Commands

Choose the relevant root commands. Use `npm ci` only when a clean dependency install is required.

```bash
npm ci
npm run dev
npm test
npm run test:e2e
npm run lint
npm run build
npm run pricing:check
npm run verify:gate
```

### Zero-Regression Automated Release Pipeline

- Every feature or optimization PR/commit must pass `npm run verify:gate` (ESLint + `pricing:check` + CLI smoke + full Vitest suite + production build + Electron E2E + `git diff --check`).
- GitHub Actions enforces:
  - `CI` (`ci.yml`): lint, pricing manifest check, CLI smoke, unit/integration tests, production build, and tag metadata consistency check.
  - `E2E` (`e2e.yml`): full macOS Electron Playwright E2E suite on both `pull_request` and `push` to `main`.
  - `Release` (`release.yml`): runs the full `verify:gate` (including Electron E2E + version/release-notes consistency check) BEFORE signed & notarized `dist:mac` packaging, verifies both local and re-downloaded GitHub assets (`codesign` + `spctl` + `latest-mac.yml`), and only then publishes `--draft=false --latest`.
- Use `npm run release:cut -- <version> [--commit] [--push]` to atomically bump `package.json`, `package-lock.json`, and `packaging/homebrew/codepal.rb`, validate `docs/release/notes/release-notes-v<version>.md`, run the full regression gate, and tag/push safely.

## Guardrails

- **Non-intrusive & zero-proxy**: never intercept native approvals, inject prompts into unowned native sessions, or re-introduce a local HTTP inference proxy.
- **Fail-open everywhere**: hooks, file watchers, CLI quota readers, and read-only Git probes must never stall or degrade the user's coding agents.
- **Shared model over renderer forks**: keep `src/shared/`, `src/main/`, and `src/renderer/` aligned; push agent-specific normalization to `src/adapters/` and `src/main/`.
- **Bilingual + semantic themes**: preserve English & Simplified Chinese (`src/renderer/i18n.tsx`) and both semantic themes (`graphite-ops` dark / `paper-ops` light) without hard-coded raw colors.
- **Model pricing manifest**: keep model pricing remotely manageable through `https://shamcleren.github.io/CodePal/model-pricing.json`; if pricing changes, follow `docs/model-pricing-maintenance.md`, update `docs/model-pricing.json`, run `npm run pricing:check`, and keep `DEFAULT_MODEL_PRICING_REMOTE_URL` plus `config/settings.template.yaml` aligned.
- **No bossware**: measure workflow health, quota pacing, cache efficiency, and tool friction for the individual developer — never team rankings or developer productivity scoring.
- Do not vendor external skill libraries into this repo; keep only project-local guidance here.
