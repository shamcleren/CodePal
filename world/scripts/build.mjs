import { build } from "esbuild";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { watch } from "node:fs";
import process from "node:process";

async function bundle(review = false) {
  const [css, js] = await Promise.all([
    readFile("src/ui/ui.css", "utf8"),
    build({
      entryPoints: ["src/ui/main.ts"],
      bundle: true,
      write: false,
      format: "iife",
      target: "safari17",
      define: { __REVIEW__: String(review) },
      minify: true,
      legalComments: "eof",
    }),
  ]);
  await mkdir("dist", { recursive: true });
  const notices = await Promise.all(
    [
      "../LICENSE",
      "node_modules/three/LICENSE",
      "node_modules/lucide/LICENSE",
    ].map((file) => readFile(file, "utf8")),
  );
  const credits = notices
    .join("\n")
    .replaceAll("--", "—")
    .replace(/[ \t]+$/gm, "");
  const script = js.outputFiles[0].text
    .replace(/[ \t]+$/gm, "")
    .replace(/^ +(?=\t)/gm, "")
    .replaceAll("</script", "<\\/script");
  const page = `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'">
<meta name="color-scheme" content="dark light"><title>CodePal 2.0 · Foundry R03</title>
<style>${css}</style></head><body><div id="world"></div>
<script>${script}</script>
<!-- License notices
${credits}
-->
</body></html>
`;
  if (process.argv.includes("--standalone")) {
    await writeFile("dist/prototype-r03.html", page);
    return;
  }
  await writeFile(review ? "dist/preview.html" : "dist/index.html", page);
}
await bundle(
  process.argv.includes("--review") || process.argv.includes("--standalone"),
);
if (process.argv.includes("--watch"))
  watch("src", { recursive: true }, () =>
    bundle().catch((e) => process.stderr.write(String(e))),
  );
