import { expect, test } from "@playwright/test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startActionResponseCollector } from "./helpers/actionResponseServer";
import { launchCodePal } from "./helpers/launchCodePal";
import { canListen } from "./helpers/probeNetwork";

test("reads quota through Electron and keeps it separate from token analytics", async () => {
  test.skip(!(await canListen()));
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), "codepal-quota-home-"));
  const bin = path.join(homeDir, "bin");
  const reset = new Date(Date.now() + 60_000).toISOString();
  const fixture = JSON.stringify({
    status: "SUCCESS", num_turns: 0,
    command: { name: "usage", data: { groups: [
      { name: "Gemini Models", buckets: [{ id: "gemini", name: "Weekly", remaining_fraction: 0.75, reset_time: reset }] },
      { name: "Claude and GPT", buckets: [{ id: "3p", name: "Weekly", remaining_fraction: 0, reset_time: reset }] },
    ] } },
  });
  await fs.mkdir(bin);
  await fs.writeFile(path.join(bin, "agy"), `#!/bin/sh
if [ "$#" = 1 ] && [ "$1" = --version ]; then printf '1.5.12\\n'; exit 0; fi
if [ "$#" = 4 ] && [ "$1" = -p ] && [ "$2" = /usage ] && [ "$3" = --output-format ] && [ "$4" = json ]; then
  printf '%s\\n' '${fixture}'
  exit 0
fi
exit 1
`, { mode: 0o755 });
  await fs.writeFile(path.join(bin, "codex"), `#!/bin/sh
[ "$*" = "app-server --listen stdio://" ] || exit 1
while IFS= read -r line; do
  case "$line" in
    *'"method":"initialize"'*) printf '%s\\n' '{"id":1,"result":{}}' ;;
    *'"method":"account/rateLimits/read"'*) printf '%s\\n' '{"id":2,"result":{"rateLimits":{"primary":{"usedPercent":20,"windowDurationMins":300},"secondary":{"usedPercent":60,"windowDurationMins":10080}}}}' ;;
  esac
done
`, { mode: 0o755 });
  const collector = await startActionResponseCollector();
  let codepal: Awaited<ReturnType<typeof launchCodePal>> | undefined;
  try {
    codepal = await launchCodePal({
      actionResponseTarget: collector.responseTarget,
      homeDir,
      extraEnv: { PATH: `${bin}${path.delimiter}${process.env.PATH ?? ""}` },
    });
    const page = await codepal.app.firstWindow();
    await page.getByRole("button", { name: /^Quotas$|^订阅额度$/ }).click();
    const section = page.getByRole("region", { name: /Subscription quotas|订阅额度/ });
    const codex = section.getByRole("article").filter({ has: page.getByRole("heading", { name: "Codex", exact: true }) });
    const cursor = section.getByRole("article").filter({ has: page.getByRole("heading", { name: "Cursor", exact: true }) });
    const antigravity = section.getByRole("article").filter({ has: page.getByRole("heading", { name: "Antigravity", exact: true }) });
    await expect(codex).toContainText(/80% left|剩余 80%/);
    await expect(cursor.getByRole("button", { name: /Open official Cursor Usage|打开 Cursor 官方用量/ })).toBeVisible();
    await expect(antigravity).toContainText(/75% left|剩余 75%/);
    await expect(antigravity).toContainText(/(?:^|\D)0% left|剩余 0%/);
    if (process.platform === "darwin") {
      const pin = codex.getByRole("button", { name: /(?:Pin to menu bar|固定到菜单栏).*5h/ });
      const weekly = codex.getByRole("button", { name: /(?:Pin to menu bar|固定到菜单栏).*7d/ });
      await weekly.click();
      await expect(weekly).toHaveAttribute("aria-pressed", "true");
      await pin.click();
      await expect(pin).toHaveAttribute("aria-pressed", "true");
      const pins = JSON.parse(await fs.readFile(path.join(homeDir, "Library/Application Support/CodePal/quota-menu-pins.json"), "utf8"));
      expect(pins).toEqual({ pins: [
        { provider: "codex", windowId: "codex:secondary", label: "Codex · 7d" },
        { provider: "codex", windowId: "codex:primary", label: "Codex · 5h" },
      ], cursorAllowed: false });
      await page.getByRole("button", { name: /^(Sessions|会话)$/ }).click();
      const strip = page.getByRole("button", { name: /View pinned subscription quotas|查看已固定的订阅额度/ });
      await expect(strip).toBeVisible();
      await expect(strip.locator(".pinned-quota-strip__window b")).toHaveText([/80%/, /40%/]);
      await expect(page.locator(".workspace-page-heading .pinned-quota-strip")).toHaveCount(0);
      await expect(page.locator(".workspace-session-tools + .pinned-quota-strip")).toHaveCount(1);
      await expect(page.locator(".usage-strip")).toHaveCount(0);
      await expect(strip).toHaveAttribute("title", /5h: (剩余 )?80%[\s\S]+7d: (剩余 )?40%[\s\S]+(?:Last checked|最近读取)/);
      await expect(strip.locator("img")).toHaveJSProperty("complete", true);
      if (process.env.CODEPAL_REDESIGN_SCREENSHOTS) {
        await page.screenshot({ path: path.join(process.env.CODEPAL_REDESIGN_SCREENSHOTS, "CodePal-session-quota-strip.png") });
      }
      await strip.click();
      await expect(section).toBeVisible();
      const gemini = antigravity.getByRole("button", { name: /(?:Pin to menu bar|固定到菜单栏).*Gemini/ });
      await gemini.click();
      await expect(gemini).toHaveAttribute("aria-pressed", "true");
      await section.getByRole("button", { name: /Move Antigravity left|左移 Antigravity/ }).click();
      await expect(section.getByRole("button", { name: /Move Antigravity left|左移 Antigravity/ })).toBeDisabled();
      await page.getByRole("button", { name: /^(Sessions|会话)$/ }).click();
      await expect(strip.locator(".pinned-quota-strip__group").first()).toHaveAttribute("title", /^Antigravity\n.*75%.*(?:Resets|重置)/);
      await expect(strip.locator(".pinned-quota-strip__group").last()).toHaveAttribute("title", /^Codex\n/);
      await page.evaluate(async () => {
        const pins = await window.codepal.getQuotaMenuPins();
        await window.codepal.setQuotaMenuPins([...pins, { provider: "cursor", windowId: "other-models", label: "Other Models" }]);
      });
      const icons = strip.locator("img");
      await expect(icons).toHaveCount(3);
      await expect.poll(() => icons.evaluateAll((images) =>
        images.every((image) => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0),
      )).toBe(true);
      await expect(strip.locator(".pinned-quota-strip__window b")).toHaveText(["75%", "80%", "40%", "—"]);
      await expect(strip.locator(".pinned-quota-strip__window > span")).toHaveText(["Gemini 7d", "5h", "7d", "Other"]);
      await strip.click();
      await expect(section).toBeVisible();
    }

    await expect(page.locator(".analytics-page__toolbar")).toHaveCount(0);
    if (process.env.CODEPAL_REDESIGN_SCREENSHOTS) {
      await page.screenshot({ path: path.join(process.env.CODEPAL_REDESIGN_SCREENSHOTS, "CodePal-quotas.png") });
    }
    await page.getByRole("button", { name: /Analytics|分析/ }).click();
    await expect(page.locator(".analytics-page__toolbar")).toBeVisible();
    if (process.platform === "darwin") {
      const analyticsStrip = page.getByRole("button", { name: /View pinned subscription quotas|查看已固定的订阅额度/ });
      await expect(analyticsStrip).toHaveCount(1);
      await expect(page.locator(".analytics-page__header + .pinned-quota-strip")).toHaveCount(1);
      await expect(analyticsStrip.locator(".pinned-quota-strip__window b")).toHaveText(["75%", "80%", "40%", "—"]);
      await expect(analyticsStrip.locator(".pinned-quota-strip__window > span")).toHaveText(["Gemini 7d", "5h", "7d", "Other"]);
      await expect(page.locator(".usage-strip")).toHaveCount(0);
    }
    await expect(section).toHaveCount(0);
    await page.getByRole("button", { name: /View quotas|查看订阅额度/ }).click();
    await expect(section).toBeVisible();
  } finally {
    await codepal?.close();
    await collector.close();
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});
