import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const RENDERER_DIR = path.dirname(new URL(import.meta.url).pathname);
const INLINE_LIMIT_BYTES = 4096;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return name === "assets" ? [] : sourceFiles(full);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

describe("renderer asset imports", () => {
  it("keeps small images out of data: URLs, which the renderer CSP blocks", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(RENDERER_DIR)) {
      for (const match of readFileSync(file, "utf8").matchAll(/from "([^"]+\.(?:png|jpe?g|gif|webp|svg))(\?[^"]*)?"/g)) {
        const assetPath = path.resolve(path.dirname(file), match[1]);
        if (statSync(assetPath).size < INLINE_LIMIT_BYTES && !match[2]?.includes("no-inline")) {
          offenders.push(`${path.relative(RENDERER_DIR, file)} -> ${match[1]}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
