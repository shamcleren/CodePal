import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import { build } from "esbuild";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin(), {
      name: "codepal-mcp",
      async buildStart() {
        const output = await build({
          entryPoints: [resolve(projectRoot, "scripts/owner-mcp/entry.mjs")],
          platform: "node", format: "cjs", target: "node22", bundle: true,
          outfile: resolve(projectRoot, "out/tools/owner-mcp.cjs"), metafile: true,
        });
        for (const file of Object.keys(output.metafile.inputs)) {
          if (!file.includes("node_modules")) this.addWatchFile(resolve(projectRoot, file));
        }
      },
    }],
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
