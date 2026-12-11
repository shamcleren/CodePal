import { expect, test } from "@playwright/test";
import path from "node:path";
import { startActionResponseCollector } from "./helpers/actionResponseServer";
import { launchCodePal } from "./helpers/launchCodePal";
import { canListen } from "./helpers/probeNetwork";
import { sendStatusChange } from "./helpers/sendStatusChange";

test("filters sessions and keeps navigation usable in a compact window", async () => {
  test.skip(!(await canListen()));
  const collector = await startActionResponseCollector();
  let codepal: Awaited<ReturnType<typeof launchCodePal>> | undefined;
  try {
    codepal = await launchCodePal({ actionResponseTarget: collector.responseTarget });
    const page = await codepal.app.firstWindow();
    const integrations = page.getByRole("button", { name: /View agent integrations|查看 Agent 接入/ });
    await integrations.click();
    await expect(page.locator(".settings-nav__item--active")).toContainText(/Integrations|接入/);
    await page.keyboard.press("Escape");
    await expect(page.locator(".app-settings-drawer")).toHaveAttribute("aria-hidden", "true");
    await expect(integrations).toBeFocused();
    for (const [id, tool, status, title, project] of [
      ["search-alpha", "cursor", "running", "Update checkout flow", "Storefront"],
      ["search-omega", "cursor", "error", "Build release package", "Desktop"],
      ["search-docs", "codex", "waiting", "Review account settings", "Desktop"],
      ["search-api", "claude", "running", "Run API integration tests", "Storefront"],
      ["search-copy", "codex", "completed", "Update onboarding copy", "Storefront"],
    ] as const) {
      await sendStatusChange({
        type: "status_change", sessionId: id, tool, status, title, task: title, timestamp: Date.now(),
        meta: { workspacePath: `/demo/${project}` },
      }, codepal.ipcTarget);
    }
    const sessions = page.locator(".session-list");
    const nav = page.getByRole("navigation", { name: /Workspace navigation|工作台导航/ });
    const search = page.getByRole("searchbox", { name: /Search sessions|搜索会话/ });
    await expect(sessions.getByText("Update checkout flow")).toBeVisible();
    await expect(sessions.getByText("Build release package")).toBeVisible();
    const shots = process.env.CODEPAL_REDESIGN_SCREENSHOTS;
    if (shots) {
      await page.getByRole("heading", { name: /Session overview|会话总览/ }).click();
      await page.screenshot({ path: path.join(shots, "CodePal-overview.png"), animations: "disabled" });
    }
    const desktop = sessions.getByRole("region", { name: "Desktop" });
    const desktopToggle = desktop.locator(".session-list__project-toggle");
    await desktop.getByText("Desktop", { exact: true }).click();
    await expect(desktopToggle).toHaveAttribute("aria-expanded", "false");
    await expect(desktop.getByText("Build release package")).toBeHidden();
    const groups = sessions.locator(".session-list__project-group");
    const desktopFirst = await groups.first().getAttribute("aria-label") === "Desktop";
    await desktop.locator(".session-list__project-drag").press(desktopFirst ? "ArrowDown" : "ArrowUp");
    await expect(desktopFirst ? groups.last() : groups.first()).toHaveAttribute("aria-label", "Desktop");
    const attention = page.getByRole("button", { name: /Needs attention 2|待关注 2/ });
    await attention.click();
    await expect(sessions.locator(".session-row")).toHaveCount(2);
    await expect(sessions.locator(".session-row").first()).toContainText("Build release package");
    const problem = sessions.getByRole("button", { name: /Build release package · Cursor/ });
    await search.fill("Build release");
    await problem.click();
    await expect(problem).toHaveAttribute("aria-expanded", "true");
    await nav.getByRole("button", { name: /^Quotas$|^订阅额度$/ }).click();
    await nav.getByRole("button", { name: /^Sessions$|^会话总览$/ }).click();
    await expect(search).toHaveValue("Build release");
    await expect(attention).toHaveAttribute("aria-pressed", "true");
    await expect(problem).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press(process.platform === "darwin" ? "Meta+f" : "Control+f");
    await expect(search).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(search).toHaveValue("");
    await expect(problem).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");
    await expect(problem).toHaveAttribute("aria-expanded", "false");
    if (shots) await page.screenshot({ path: path.join(shots, "CodePal-attention.png") });
    await search.fill("no matching title");
    await expect(page.getByText(/No matching sessions|没有匹配的会话/)).toBeVisible();
    await page.getByRole("button", { name: /Clear search|清除搜索/ }).click();
    await expect(sessions.locator(".session-row")).toHaveCount(2);
    await search.fill("another query");
    await codepal.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("codepal:focus-session", "search-omega"));
    await expect(problem).toBeFocused();
    await expect(problem).toHaveAttribute("aria-expanded", "true");
    await expect(search).toHaveValue("");
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 520, height: 660 });
    await expect(nav).toHaveCSS("flex-direction", "row");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (shots) await page.screenshot({ path: path.join(shots, "CodePal-compact.png") });
    for (const label of [/Analytics|分析/, /Work Review|工作回顾|工作复盘/, /^Quotas$|^订阅额度$/]) {
      const link = nav.getByRole("button", { name: label });
      await link.click();
      await expect(link).toHaveAttribute("aria-current", "page");
      await expect(page.getByRole("main")).toBeVisible();
    }
    await codepal.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("codepal:focus-session", "search-omega"));
    await expect(problem).toBeFocused();
    await page.getByRole("button", { name: /Open settings|打开设置/i }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.evaluate(() => window.codepal.updateAppSettings({ locale: "en", display: { theme: "paper-ops" } }));
    await page.reload();
    await expect(page.getByRole("heading", { name: "Session overview" })).toBeVisible();
    await expect(page.locator(".workspace-shell")).toHaveAttribute("data-theme", "paper-ops");
    await expect(page.getByRole("button", { name: /Needs attention 2/ })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (shots) await page.screenshot({ path: path.join(shots, "CodePal-compact-light.png") });
  } finally {
    await codepal?.close();
    await collector.close();
  }
});
