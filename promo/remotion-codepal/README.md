# CodePal product walkthrough

The 18-second English preview shows the board, session details, quotas, analytics and Work Review on the main branch. Use synthetic data only. The composition renders at 3840 × 2160 and 30 fps.

From the repository root on macOS, run

```sh
npm ci
npm run build
npm run promo:capture
cd promo/remotion-codepal
npm ci
npm run still
npm run render
```

The capture script creates a temporary profile, sample Git repositories and mock quota commands. It writes English and Chinese screenshots under `docs/assets/` and mirrors the English inputs to `public/screens/`. The poster and MP4 are served from GitHub Pages. Inspect the output for sensitive values and make sure the captions still match the visible controls before publishing.
