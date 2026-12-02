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
    for (const [id, status, title] of [
      ["quota-search-alpha", "running", "Alpha render pipeline"],
      ["quota-search-omega", "error", "Omega packaging"],
    ] as const) {
      await sendStatusChange({
        type: "status_change", sessionId: id, tool: "cursor", status, title, task: title, timestamp: Date.now(),
      }, codepal.ipcTarget);
    }
    const sessions = page.locator(".session-list");
    const nav = page.getByRole("navigation", { name: /Workspace navigation|工作台导航/ });
    const search = page.getByRole("searchbox", { name: /Search sessions|搜索会话/ });
    await expect(sessions.getByText("Alpha render pipeline")).toBeVisible();
    await expect(sessions.getByText("Omega packaging")).toBeVisible();
    await page.getByRole("button", { name: /Needs attention 1|待关注 1/ }).click();
    await expect(sessions.getByText("Alpha render pipeline")).toHaveCount(0);
    await expect(sessions.getByText("Omega packaging")).toBeVisible();
    await search.fill("no matching title");
    await expect(page.getByText(/No matching sessions|没有匹配的会话/)).toBeVisible();
    await page.getByRole("button", { name: /Clear filters|清除筛选/ }).click();
    await expect(sessions.getByText("Alpha render pipeline")).toBeVisible();
    const shots = process.env.CODEPAL_REDESIGN_SCREENSHOTS;
    if (shots) await page.screenshot({ path: path.join(shots, "CodePal-sessions.png") });
    await page.setViewportSize({ width: 520, height: 660 });
    await expect(nav).toHaveCSS("flex-direction", "row");
    for (const label of [/Analytics|分析/, /Work Review|工作回顾|工作复盘/, /^Quotas$|^订阅额度$/]) {
      const link = nav.getByRole("button", { name: label });
      await link.click();
      await expect(link).toHaveAttribute("aria-current", "page");
      await expect(page.getByRole("main")).toBeVisible();
    }
    await page.getByRole("button", { name: /Open settings|打开设置/i }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
  } finally {
    await codepal?.close();
    await collector.close();
  }
});
