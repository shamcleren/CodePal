import { build } from "esbuild";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL("./", import.meta.url)));
const [{ outputFiles }, css, ...credits] = await Promise.all([
  build({
    absWorkingDir: process.cwd(),
    entryPoints: ["main.ts"],
    bundle: true,
    write: false,
    format: "iife",
    target: "safari17",
    minify: true,
    legalComments: "eof",
  }),
  ...[
    "ui.css",
    "../../LICENSE",
    "../node_modules/three/LICENSE",
    "../node_modules/lucide/LICENSE",
  ].map((path) => readFile(path, "utf8")),
]);
const js = outputFiles[0].text
  .replace(/[ \t]+$/gm, "")
  .replace(/^ +(?=\t)/gm, "")
  .replaceAll("</script", "<\\/script");
await writeFile(
  "../factory.html",
  `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>CodePal · 钢铁港装配厂</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'">
<style>${css}</style></head><body><main id="app"></main>
<script>${js}</script>
<!--
${credits
  .join("\n")
  .replaceAll("--", "—")
  .replace(/[ \t]+$/gm, "")}
-->
</body></html>\n`,
);
