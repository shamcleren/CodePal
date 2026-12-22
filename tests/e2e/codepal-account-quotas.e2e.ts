import { expect, test } from "@playwright/test";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createHistoryStore } from "../../src/main/history/historyStore";
import { startActionResponseCollector } from "./helpers/actionResponseServer";
import { launchCodePal } from "./helpers/launchCodePal";
import { canListen } from "./helpers/probeNetwork";

for (const locale of ["en", "zh-CN"] as const) {
  test(`reads quotas through Electron separately from token analytics (${locale})`, async () => {
    await checkQuotaDashboard(locale);
  });

  test(`shows connected Claude awaiting sync and live-updates on statusLine push (${locale})`, async () => {
    await checkConnectedClaudeQuota(locale);
  });
}

async function sendIpcLine(target: { host: string; port: number }, payload: Record<string, unknown>) {
  await new Promise<void>((resolve, reject) => {
    const socket = net.connect({ host: target.host, port: target.port }, () => {
      socket.end(`${JSON.stringify(payload)}\n`);
    });
    socket.once("error", reject);
    socket.once("close", () => resolve());
  });
}

async function checkConnectedClaudeQuota(locale: "en" | "zh-CN") {
  test.skip(!(await canListen()));
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), "codepal-claude-quota-home-"));
  const bin = path.join(homeDir, "bin");
  await fs.mkdir(bin, { recursive: true });
  const prefsDir = path.join(homeDir, "Library/Application Support/CodePal");
  await fs.mkdir(prefsDir, { recursive: true });
  await fs.writeFile(
    path.join(prefsDir, "settings.yaml"),
    `locale: ${locale}\ndisplay:\n  theme: ${locale === "zh-CN" ? "graphite-ops" : "paper-ops"}\n`,
  );
  await fs.writeFile(path.join(bin, "codex"), `#!/bin/sh
[ "$*" = "app-server --listen stdio://" ] || exit 1
while IFS= read -r line; do
  case "$line" in
    *'"method":"initialize"'*) printf '%s\\n' '{"id":1,"result":{}}' ;;
    *'"method":"account/rateLimits/read"'*) printf '%s\\n' '{"id":2,"result":{"rateLimits":{"primary":{"usedPercent":20,"windowDurationMins":300}}}}' ;;
  esac
done
`, { mode: 0o755 });
  const collector = await startActionResponseCollector();
  let codepal: Awaited<ReturnType<typeof launchCodePal>> | undefined;
  try {
    codepal = await launchCodePal({
      actionResponseTarget: collector.responseTarget,
      homeDir,
      packagedExecutable: process.env.CODEPAL_TEST_PACKAGED_EXECUTABLE,
      extraEnv: { PATH: `${bin}${path.delimiter}${process.env.PATH ?? ""}`, CODEPAL_TEST_CURSOR_MCP_GATE: "1" },
    });
    const page = await codepal.app.firstWindow();
    const zh = locale === "zh-CN";
    await page.getByRole("button", { name: /^Quotas$|^订阅额度$/ }).click();
    const section = page.getByRole("region", { name: /Subscription quotas|订阅额度/ });
    const table = section.getByRole("table", { name: /Subscription quotas|订阅额度/ });
    const provider = (name: string) => table.locator("tbody").filter({ has: page.getByText(name, { exact: true }) });

    // Before Claude integration is installed, active Codex hides unconnected Claude.
    await expect(provider("Codex").getByText("80%", { exact: true })).toBeVisible();
    await expect(provider("Claude")).toHaveCount(0);

    // Install Claude integration and refresh quotas -> Claude appears immediately awaiting sync.
    const installResult = await page.evaluate(() => window.codepal.installIntegrationHooks("claude"));
    expect(installResult.hookInstalled).toBe(true);
    await section.getByRole("button", { name: /Refresh quotas|刷新额度/ }).click();
    const claude = provider("Claude");
    await expect(claude).toBeVisible();
    await expect(claude.locator(".account-quotas__notice")).toContainText(
      zh ? "已接入 Claude Code" : "Claude Code is connected",
    );

    // A statusLine rate_limits push updates the dashboard live without another manual refresh.
    const now = Date.now();
    await sendIpcLine(codepal.ipcTarget, {
      agent: "claude",
      sessionId: "claude-e2e-sync",
      source: "statusline-derived",
      updatedAt: now,
      title: "Opus 4.7",
      rateLimit: {
        usedPercent: 22,
        resetAt: Math.floor((now + 4 * 60 * 60_000) / 1000),
        windowLabel: "5h",
        windows: [
          { key: "five_hour", label: "5h", usedPercent: 22, resetAt: Math.floor((now + 4 * 60 * 60_000) / 1000), windowLabel: "5h" },
          { key: "seven_day", label: "7d", usedPercent: 35, resetAt: Math.floor((now + 5 * 24 * 60 * 60_000) / 1000), windowLabel: "7d" },
        ],
      },
      meta: { statusline_source: "claude", model: "claude-opus-4-7" },
    });
    await expect(claude.getByText("78%", { exact: true })).toBeVisible();
    await expect(claude.getByText("65%", { exact: true })).toBeVisible();
    await expect(claude.locator(".account-quotas__notice")).toHaveCount(0);
  } finally {
    await codepal?.close();
    await collector.close();
    await fs.rm(homeDir, { recursive: true, force: true });
  }
}

async function checkQuotaDashboard(locale: "en" | "zh-CN") {
  test.skip(!(await canListen()));
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), "codepal-quota-home-"));
  const bin = path.join(homeDir, "bin");
  const now = Date.now();
  const resetAt = now + 8 * 60 * 60_000;
  const reset = new Date(resetAt).toISOString();
  const fixture = JSON.stringify({
    status: "SUCCESS", num_turns: 0,
    command: { name: "usage", data: { groups: [
      { name: "Gemini Models", buckets: [{ id: "gemini", name: "Weekly", remaining_fraction: 0.75, reset_time: reset }] },
      { name: "Claude and GPT", buckets: [{ id: "3p", name: "Weekly", remaining_fraction: 0, reset_time: reset }] },
    ] } },
  });
  await fs.mkdir(bin);
  const prefsDir = path.join(homeDir, "Library/Application Support/CodePal");
  await fs.mkdir(prefsDir, { recursive: true });
  await fs.writeFile(path.join(prefsDir, "settings.yaml"), `locale: ${locale}\ndisplay:\n  theme: paper-ops\n`);
  const history = createHistoryStore({ dbPath: path.join(prefsDir, "history.sqlite") });
  try {
    history.writeQuotaSamples([
      { provider: "antigravity", windowId: "gemini", label: "Gemini Models · Weekly", remainingPercent: 90, resetAt, sampledAt: now - 45 * 60_000 },
      { provider: "antigravity", windowId: "gemini", label: "Gemini Models · Weekly", remainingPercent: 75, resetAt, sampledAt: now - 15 * 60_000 },
    ]);
  } finally {
    history.close();
  }
  await fs.writeFile(path.join(prefsDir, "quota-menu-pins.json"), JSON.stringify({
    cursorAllowed: true,
    pins: [{ provider: "cursor", windowId: "other-models", label: "Other Models" }],
  }));
  await fs.writeFile(path.join(bin, "agy"), `#!/bin/sh
if [ "$#" = 1 ] && [ "$1" = --version ]; then printf '1.5.12\\n'; exit 0; fi
if [ "$#" = 5 ] && [ "$1" = --disable-slash-commands=false ] && [ "$2" = -p ] && [ "$3" = /usage ] && [ "$4" = --output-format ] && [ "$5" = json ]; then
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
      packagedExecutable: process.env.CODEPAL_TEST_PACKAGED_EXECUTABLE,
      extraEnv: { PATH: `${bin}${path.delimiter}${process.env.PATH ?? ""}`, CODEPAL_TEST_CURSOR_MCP_GATE: "1" },
    });
    const page = await codepal.app.firstWindow();
    await expect(page.locator(".workspace-shell")).toHaveAttribute("data-theme", "paper-ops");
    await page.getByRole("button", { name: /^Quotas$|^订阅额度$/ }).click();
    const section = page.getByRole("region", { name: /Subscription quotas|订阅额度/ });
    const table = section.getByRole("table", { name: /Subscription quotas|订阅额度/ });
    const provider = (name: string) => table.locator("tbody").filter({ has: page.getByText(name, { exact: true }) });
    const codex = provider("Codex");
    const cursor = provider("Cursor");
    const antigravity = provider("Antigravity");
    await expect(codex.getByText("80%", { exact: true })).toBeVisible();
    await expect(cursor.getByRole("button", { name: /Open official Cursor Usage|打开 Cursor 官方用量/ })).toBeVisible();
    expect(await page.evaluate(() => "setCursorQuotaAccess" in window.codepal)).toBe(false);
    const atRisk = antigravity.getByRole("row").filter({ has: page.getByText("75%", { exact: true }) });
    const depleted = antigravity.getByRole("row").filter({ has: page.getByText("0%", { exact: true }) });
    await expect(atRisk).toHaveAttribute("data-pacing", "fast");
    await expect(depleted).toHaveAttribute("data-pacing", "depleted");
    await expect(depleted.locator(".account-quotas__reset")).toContainText(/\d/);
    const remainingColors = await section.locator(".account-quotas__remaining").evaluateAll((values) =>
      values.map((value) => getComputedStyle(value).color),
    );
    expect(new Set(remainingColors).size).toBe(3);
    const zh = locale === "zh-CN";
    await expect(depleted.locator(".account-quotas__estimate")).toHaveText(zh ? "已用完" : "Depleted");
    await expect(atRisk.locator(".account-quotas__estimate")).toHaveText(
      zh ? /预计 .+后用完，比重置早 .+/ : /~.+ left · .+ before reset/,
    );
    const nonEmpty = table.locator(".account-quotas__window").filter({
      hasNot: page.getByText("0%", { exact: true }),
    });
    await expect(nonEmpty.filter({ hasText: /已用完|Depleted/ })).toHaveCount(0);
    await expect(section).not.toContainText(/当前最宽裕|Most headroom|撑不到重置|可撑到重置|已耗尽|Won't last|On track/);
    await expect(section.getByRole("button", { name: /Refresh quotas|刷新额度/ })).toBeEnabled();
    const expectAligned = async () => {
      const columns = await table.locator(".account-quotas__window").evaluateAll((rows) =>
        rows.map((row) => Array.from(row.children, (cell) => cell.getBoundingClientRect().left).join(",")),
      );
      expect(new Set(columns).size).toBe(1);
      expect(await table.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    };
    await expectAligned();
    const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    await page.setViewportSize({ width: 520, height: 700 });
    await expectAligned();
    if (process.env.CODEPAL_REDESIGN_SCREENSHOTS) {
      await page.screenshot({ path: path.join(process.env.CODEPAL_REDESIGN_SCREENSHOTS, `CodePal-quotas-narrow${locale === "zh-CN" ? "-zh" : ""}.png`) });
    }
    await page.setViewportSize(viewport);
    const trend = section.getByRole("region", { name: /Quota trend|额度趋势/ });
    await expect(trend.getByRole("img")).toBeVisible();
    const antigravityTrend = trend.getByRole("button", { name: "Antigravity", exact: true });
    await antigravityTrend.click();
    await expect(antigravityTrend).toHaveAttribute("aria-pressed", "true");
    if (process.platform === "darwin") {
      await expect(cursor.getByText("90%", { exact: true })).toBeVisible();
      await expect(cursor.getByText("100%", { exact: true })).toBeVisible();
      await expect(cursor.getByText("0%", { exact: true })).toBeVisible();
      await expect(cursor).toContainText(/Jan 16|1月16日/);
      const apiPin = cursor.getByRole("button", { name: /(?:Pin to menu bar|固定到菜单栏).*Other Models$/ });
      await expect(apiPin).toHaveAttribute("aria-pressed", "true");
      const initialMenu = await page.evaluate(() => window.codepal.getQuotaMenuDisplay());
      expect(initialMenu.groups).toEqual([{ provider: "cursor", columns: [{ center: "0%" }] }]);
      await page.evaluate(() => Promise.all([window.codepal.getAccountQuotas(true), window.codepal.getAccountQuotas(true)]));
      expect(await fs.readFile(path.join(homeDir, "codepal-test-bin/cursor-reads"), "utf8")).toBe("usage\n");
      await apiPin.click();
      await expect(apiPin).toHaveAttribute("aria-pressed", "false");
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
      ] });
      await page.getByRole("button", { name: /^(Sessions|会话总览)$/ }).click();
      const strip = page.getByRole("button", { name: /View pinned subscription quotas|查看已固定的订阅额度/ });
      await expect(strip).toBeVisible();
      await expect(strip.locator(".pinned-quota-strip__window b")).toHaveText([/80%/, /40%/]);
      await expect(page.locator(".workspace-page-heading .pinned-quota-strip")).toHaveCount(0);
      await expect(page.locator(".workspace-main--sessions > .pinned-quota-strip")).toHaveCount(1);
      await expect(page.locator(".usage-strip")).toHaveCount(0);
      await expect(strip).toHaveAttribute("title", /5h: (剩余 )?80%[\s\S]+7d: (剩余 )?40%[\s\S]+(?:Last checked|最近读取)/);
      await expect(strip.locator("img")).toHaveJSProperty("complete", true);
      if (process.env.CODEPAL_REDESIGN_SCREENSHOTS) {
        await page.screenshot({ path: path.join(process.env.CODEPAL_REDESIGN_SCREENSHOTS, `CodePal-session-quota-strip${locale === "zh-CN" ? "-zh" : ""}.png`) });
      }
      await strip.click();
      await expect(section).toBeVisible();
      const gemini = antigravity.getByRole("button", { name: /(?:Pin to menu bar|固定到菜单栏).*Gemini/ });
      await gemini.click();
      await expect(gemini).toHaveAttribute("aria-pressed", "true");
      await section.locator(".account-quotas__pin-settings > summary").click();
      await section.getByRole("button", { name: /Move Antigravity left|左移 Antigravity/ }).click();
      await expect(section.getByRole("button", { name: /Move Antigravity left|左移 Antigravity/ })).toBeDisabled();
      await page.getByRole("button", { name: /^(Sessions|会话总览)$/ }).click();
      await expect(strip.locator(".pinned-quota-strip__group").first()).toHaveAttribute("title", /^Antigravity\n.*75%.*(?:Resets|重置)/);
      await expect(strip.locator(".pinned-quota-strip__group").last()).toHaveAttribute("title", /^Codex\n/);
      await strip.click();
      await apiPin.click();
      await expect(apiPin).toHaveAttribute("aria-pressed", "true");
      // A fifth pin used to be silently disabled even when the provider returned a reading.
      const thirdParty = antigravity.getByRole("button", { name: /(?:Pin to menu bar|固定到菜单栏).*Claude and GPT/ });
      await expect(thirdParty).toBeEnabled({ timeout: 2_000 });
      await thirdParty.click();
      await expect(thirdParty).toHaveAttribute("aria-pressed", "true");
      const saved = JSON.parse(await fs.readFile(path.join(prefsDir, "quota-menu-pins.json"), "utf8"));
      expect(saved.pins).toHaveLength(5);
      await page.getByRole("button", { name: /^(Sessions|会话总览)$/ }).click();
      const icons = strip.locator("img");
      await expect(icons).toHaveCount(3);
      await expect.poll(() => icons.evaluateAll((images) =>
        images.every((image) => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0),
      )).toBe(true);
      await expect(strip.locator(".pinned-quota-strip__window b")).toHaveText(["75%", "0%", "80%", "40%", "0%"]);
      await expect(strip.locator(".pinned-quota-strip__window > span")).toHaveText(["Gemini 7d", "Claude/GPT 7d", "5h", "7d", "Other"]);
      await strip.click();
      await expect(section).toBeVisible();
    }

    await expect(page.locator(".analytics-page__toolbar")).toHaveCount(0);
    if (process.env.CODEPAL_REDESIGN_SCREENSHOTS) {
      await page.screenshot({ path: path.join(process.env.CODEPAL_REDESIGN_SCREENSHOTS, `CodePal-quotas${locale === "zh-CN" ? "-zh" : ""}.png`) });
    }
    await page.getByRole("button", { name: /Analytics|分析/ }).click();
    await expect(page.locator(".analytics-page__toolbar")).toBeVisible();
    if (process.platform === "darwin") {
      const analyticsStrip = page.getByRole("button", { name: /View pinned subscription quotas|查看已固定的订阅额度/ });
      await expect(analyticsStrip).toHaveCount(1);
      await expect(page.locator(".analytics-page__header + .pinned-quota-strip")).toHaveCount(1);
      await expect(analyticsStrip.locator(".pinned-quota-strip__window b")).toHaveText(["75%", "0%", "80%", "40%", "0%"]);
      await expect(analyticsStrip.locator(".pinned-quota-strip__window > span")).toHaveText(["Gemini 7d", "Claude/GPT 7d", "5h", "7d", "Other"]);
      await expect(page.locator(".usage-strip")).toHaveCount(0);
    }
    await expect(section).toHaveCount(0);
    await page.getByRole("button", { name: /View quotas|查看订阅额度/ }).click();
    await expect(section).toBeVisible();
    const settings = section.locator(".account-quotas__pin-settings > summary");
    const interval = section.getByRole("combobox", { name: /Pinned quota refresh interval|已固定额度刷新间隔/ });
    await expect(interval).toBeHidden();
    await settings.click();
    await expect(interval).toBeVisible();
    await expect(interval).toHaveValue("5");
    await interval.selectOption("10");
    await expect(interval).toHaveValue("10");
    await page.getByRole("button", { name: /Analytics|分析/ }).click();
    await page.getByRole("button", { name: /View quotas|查看订阅额度/ }).click();
    await settings.click();
    await expect(interval).toHaveValue("10");
  } finally {
    await codepal?.close();
    await collector.close();
    await fs.rm(homeDir, { recursive: true, force: true });
  }
}
