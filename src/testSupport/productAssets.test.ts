import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(file, "utf8");
const en = read("README.md");
const zh = read("README.zh-CN.md");
const page = read("docs/index.html");
const screenshots = (text: string) =>
  [...new Set([...text.matchAll(/assets\/([\w-]+\.png)/g)].map((match) => match[1]))]
    .filter((file) => !["icon.png", "codepal-demo-frame.png"].includes(file))
    .sort();

describe("public product previews", () => {
  it("links to the current release independently of main", () => {
    for (const content of [en, zh, page]) {
      expect(content).toContain("https://github.com/shamcleren/CodePal/releases/latest");
      expect(content).not.toMatch(/(?:Download|下载)\s*v\d+\.\d+/);
    }
  });

  it("ships both locales for the same views and keeps the walkthrough inputs in sync", () => {
    const source = screenshots(en);
    expect(source.length).toBeGreaterThan(0);
    const localized = source.map((file) => file.replace(".png", "-zh.png"));
    expect(screenshots(zh)).toEqual(localized);
    for (const name of screenshots(page)) expect(source).toContain(name);
    for (const name of [...source, ...localized]) {
      expect(existsSync(join("docs/assets", name)), name).toBe(true);
    }
    const scenes = read("promo/remotion-codepal/src/CodePalPromo.tsx");
    for (const [, name] of scenes.matchAll(/screen: "([^"]+\.png)"/g)) {
      const input = readFileSync(join("promo/remotion-codepal/public/screens", name));
      expect(input.equals(readFileSync(join("docs/assets", name))), name).toBe(true);
    }
  });
});
