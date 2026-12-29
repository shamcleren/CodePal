# Product screenshots and video

The [product tour](https://shamcleren.github.io/CodePal/) is published from `main/docs`. Its screenshots and 18-second English walkthrough show the main branch with synthetic data. Link downloads to [the latest release](https://github.com/shamcleren/CodePal/releases/latest). Only use screenshots from the corresponding tag when illustrating a specific stable release.

## Update the gallery

From the repository root on macOS, build the app and capture both locales.

```sh
npm ci
npm run build
npm run promo:capture
```

The capture runs Electron with a temporary profile, sample repositories and quota fixtures. It checks visible text before saving. Inspect each image for local paths, account details, secrets, stale dates, clipped labels and unexpected empty panels. Never capture a personal workspace.

| Asset under `docs/assets/` | Visible content |
| --- | --- |
| `owner-dashboard.png` | Product comparison and decisions using a separate synthetic Orca snapshot |
| `session-board.png` | Attention, active and recently completed sessions |
| `codepal-dashboard-preview.png` | Project list, branches, status filters and pinned quotas |
| `session-briefing.png` | Current request, suggested action, raw log and handoff |
| `command-search.png` | The ⌘K palette |
| `quotas-overview.png` | Remaining allowances, forecast and history |
| `analytics-overview.png` | Usage trends and estimated spend |
| `work-review.png` | Project activity and Git context |
| `settings-focus.png` | Agent integrations and read-only MCP audit |

Chinese files use the `-zh.png` suffix. The capture also refreshes the compatibility image `hero-main.png`, walkthrough frames and English copies in `promo/remotion-codepal/public/screens/`.

## Publish a matching preview

1. Follow the [video instructions](../../promo/remotion-codepal/README.md) to render the poster and MP4 from the same images. Check all five scenes, especially the quota scroll.
2. Compare both READMEs, the repository description and `docs/index.html`. Keep the main-branch notice, installation requirements, privacy details and download link consistent.
3. Check the local page in English and Chinese using `?lang=en` and `?lang=zh`. Test small screens, keyboard navigation, full-size screenshots and video playback. The page uses local assets and requires no trackers, external fonts or build step.
4. Run `npm run verify:gate`. After publishing, check the Pages deployment and the live links. Publishing the site does not release the desktop app.
