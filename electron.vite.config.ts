import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: {
          main: resolve(projectRoot, "src/main/main.ts"),
          "owner-worker": resolve(projectRoot, "src/main/owner/ownerWorker.ts"),
          "hook-cli": resolve(projectRoot, "src/main/hook-cli.ts"),
        },
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: resolve(projectRoot, "src/main/preload/index.ts"),
      },
    },
  },
  renderer: {},
});
