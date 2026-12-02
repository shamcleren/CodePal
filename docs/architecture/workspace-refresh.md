# Workspace refresh

CodePal has four paths: Sessions for live activity, Subscription Quotas for provider-reported allowances, Analytics for local token/cost history, and Work Review for what happened. Session search works across displayed titles, projects, providers and models. A desktop sidebar becomes a compact top navigation below 761 px. Settings do not sit in the main data flow. The request proxy and its remote-report workflow have been retired. Startup only attempts to restore routes previously written by CodePal when the managed route is still selected. Quota pins are local preferences; Codex and Antigravity are refreshed using their official installed tools, Cursor can open its official dashboard or, after opt-in, read the native period-usage endpoint using only the Cursor CLI sign-in. No Magpie, browser cookies, model calls or proxy are involved.

## Dependency change policy

- Upgrade Electron, its updater, and the build/test chain as separate compatibility surfaces. The branch uses Electron 43, Vitest 4, and Vite 7; it does not assume the latest major of every dependency is a compatible substitution.
- Scoped npm overrides upgrade the legacy brace-expansion line and electron-builder's build-time minimatch/tar consumers. Remove an override once the corresponding parent declares a safe range, then repeat audit, lockfile install, desktop tests and packaging.
- Use `npm ci`, `npm run lint`, `npm test`, `npm run test:e2e` and `npm audit` to verify. Verify the final application with the repository's existing signing and notarization pipeline before publishing. A locally ad-hoc-signed preview is not an update asset.
