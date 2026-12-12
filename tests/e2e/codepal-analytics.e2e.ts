import { expect, test } from "@playwright/test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHistoryStore } from "../../src/main/history/historyStore";
import { startActionResponseCollector } from "./helpers/actionResponseServer";
import { launchCodePal } from "./helpers/launchCodePal";
import { canListen } from "./helpers/probeNetwork";

test.beforeEach(async () => {
  if (!(await canListen())) test.skip();
});

test("renders analytics from persisted token usage", async () => {
  const collector = await startActionResponseCollector();
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), "codepal-analytics-home-"));
  const userDataPath = path.join(homeDir, "Library", "Application Support", "CodePal");
  const now = Date.now();
  let historyStore: ReturnType<typeof createHistoryStore> | null = createHistoryStore({
    dbPath: path.join(userDataPath, "history.sqlite"),
  });

  historyStore.writeUsageSessionSummary({
    sessionId: "analytics-e2e-session",
    agent: "codex",
    title: "Analyze CodePal token history",
    timestamp: now - 60_000,
  });
  historyStore.writeTokenUsage({
    sessionId: "analytics-e2e-session",
    agent: "codex",
    model: "gpt-5.5",
    timestamp: now - 30_000,
    inputTokens: 1_200,
    outputTokens: 340,
    cacheReadTokens: 200,
    cacheCreationTokens: 60,
    sourceKind: "e2e",
    sourceKey: "analytics-e2e-token-row",
  });
  historyStore.writeTokenUsage({
    sessionId: "analytics-e2e-codebuddy-session",
    agent: "codebuddy",
    model: "Claude-Opus-4.8",
    timestamp: now - 20_000,
    inputTokens: 300,
    outputTokens: 50,
    cacheReadTokens: 240,
    cacheCreationTokens: 10,
    sourceKind: "e2e",
    sourceKey: "analytics-e2e-codebuddy-cache-row",
  });
  historyStore.setUsageImportStatus({
    completedAt: now - 10_000,
    claudeRowsImported: 2,
    codexRowsImported: 1,
    lastError: null,
  });
  historyStore.close();
  historyStore = null;

  const codepal = await launchCodePal({
    actionResponseTarget: collector.responseTarget,
    homeDir,
    extraEnv: {
      CODEPAL_USAGE_BACKFILL_DELAY_MS: "60000",
    },
  });

  try {
    const page = await codepal.app.firstWindow();
    await page.waitForLoadState("domcontentloaded");
    await page.waitForLoadState("load");
    await expect(page.getByRole("heading", { name: "CodePal" })).toBeVisible({
      timeout: 15_000,
    });

    await page.setViewportSize({ width: 960, height: 790 });
    await page.getByRole("button", { name: /Analytics|分析/ }).click();
    await expect(page.getByRole("heading", { name: /Analytics|分析/ })).toBeVisible({
      timeout: 15_000,
    });
    await page.locator(".app").evaluate((element) => {
      element.setAttribute("data-theme", "paper-ops");
    });
    await expect(page.locator(".app")).toHaveAttribute("data-theme", "paper-ops");
    await expect(page.locator(".analytics-page__hero-value").first()).toHaveCSS(
      "color",
      "rgb(23, 33, 29)",
    );
    await expect(page.locator(".analytics-page__hero-label").first()).toHaveCSS(
      "color",
      "rgb(76, 94, 86)",
    );
    await expect(page.locator(".analytics-line-chart")).toBeVisible();
    await expect(page.locator(".analytics-line-chart__plot svg")).toBeInViewport({ ratio: 1 });
    await expect(page.locator(".analytics-line-chart svg")).toHaveCSS("height", "240px");
    await expect(page.locator(".analytics-line-chart__axis-label").first()).toHaveCSS(
      "fill",
      "rgb(114, 128, 120)",
    );
    await expect(page.locator(".analytics-page__table-model").nth(1)).toHaveCSS(
      "color",
      "rgb(23, 33, 29)",
    );
    await expect(page.locator(".analytics-page__table-num").nth(7)).toHaveCSS(
      "color",
      "rgb(45, 61, 54)",
    );

    const totalTokensCard = page
      .locator(".analytics-page__hero-card")
      .filter({ hasText: /Total Tokens|总 Token/ });
    await expect(totalTokensCard.locator(".analytics-page__hero-value")).toHaveText(/^(2.4K|2.4千)$/);

    const topAgentCard = page
      .locator(".analytics-page__hero-card")
      .filter({ hasText: /Top Agent|主要 Agent/ });
    await expect(topAgentCard.locator(".analytics-page__hero-value")).toHaveText("Codex");

    const topModelCard = page
      .locator(".analytics-page__hero-card")
      .filter({ hasText: /Top Model|主要模型/ });
    await expect(topModelCard.locator(".analytics-page__hero-value")).toHaveText("gpt-5.5");
    await expect(page.locator(".analytics-line-chart__point").first()).toBeVisible();
    await page.locator(".analytics-line-chart__hover-zone").first().hover();
    await expect(page.locator(".analytics-line-chart__tooltip")).toBeVisible();
    await expect(page.locator(".analytics-line-chart__tooltip")).toContainText(/unknown|Unknown|未知/);
    await expect(page.locator(".analytics-small-multiples__card")).toHaveCount(0);
    await expect(page.locator(".analytics-page__source-coverage")).toContainText(
      /requests|请求/i,
    );

    await page.getByRole("button", { name: /30 Days|30 天/ }).click();
    await expect(page.locator(".analytics-page__range-btn--active")).toHaveText(/30 Days|30 天/);
    for (const width of [520, 960]) {
      await page.setViewportSize({ width, height: 760 });
      await expect.poll(() => page.locator(".analytics-line-chart__plot svg").evaluate((svg) => {
        const bounds = svg.getBoundingClientRect();
        const labels = [...svg.querySelectorAll(".analytics-line-chart__axis-label--x")].map((label) => label.getBoundingClientRect());
        return labels.length >= 2 && labels.every((box, index) =>
          box.left >= bounds.left && box.right <= bounds.right && (!index || box.left >= labels[index - 1].right + 3));
      })).toBe(true);
    }
    const points = page.locator(".analytics-line-chart__hover-zone");
    await expect(page.locator('.analytics-line-chart__hover-zone[tabindex="0"]')).toHaveCount(1);
    await points.first().focus();
    await page.keyboard.press("ArrowRight");
    await expect(points.nth(1)).toBeFocused();
    await page.keyboard.press("End");
    await expect(points.last()).toBeFocused();
    await expect(page.getByRole("tooltip")).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(page.locator(".analytics-line-chart__legend-item").first()).toBeFocused();
    const breakdownControls = page.getByLabel(/Compact Breakdown|精简拆分/);
    await breakdownControls.getByRole("button", { name: /By Model|按模型/ }).click();
    await expect(breakdownControls.getByRole("button", { name: /By Model|按模型/ })).toHaveClass(/analytics-page__segment--active/);
    await expect(page.locator(".analytics-page__table")).toContainText("gpt-5.5");
    const codebuddyModelRow = page
      .locator(".analytics-page__table tbody tr")
      .filter({ hasText: "Claude-Opus-4.8" });
    await expect(codebuddyModelRow).toContainText("codebuddy");
    await expect(codebuddyModelRow.locator(".analytics-page__table-num").nth(4)).toHaveText("44%");

    await breakdownControls.getByRole("button", { name: /By Agent|按 Agent/ }).click();
    await expect(breakdownControls.getByRole("button", { name: /By Agent|按 Agent/ })).toHaveClass(/analytics-page__segment--active/);
    await expect(page.locator(".analytics-page__table")).toContainText("codex");

    const trendGrouping = page.getByLabel(/Trend grouping|趋势分组/);
    await trendGrouping.getByRole("button", { name: /By Agent|按 Agent/ }).click();
    const agentFilter = page.getByRole("combobox", { name: "Agent", exact: true });
    const legend = page.locator(".analytics-line-chart__legend-item");
    const sample = await page.evaluate(() => window.codepal.getTokenTrend(Date.now() - 86_400_000, Date.now(), "hour"));

    // Let the earlier query finish last to exercise rapid filter changes deterministically.
    await codepal.app.evaluate(({ ipcMain }, result) => {
      ipcMain.removeHandler("codepal:get-token-trend");
      ipcMain.handle("codepal:get-token-trend", async (_event, _start, _end, _granularity, filters) => {
        if (filters.agent === "codex") {
          await new Promise<void>((resolve) => ipcMain.once("test:finish-first-trend", () => resolve()));
        }
        return { ...result, points: result.points.filter((point) => point.agent === filters.agent) };
      });
    }, sample);
    await agentFilter.selectOption("codex");
    await expect.poll(() => codepal.app.evaluate(({ ipcMain }) => ipcMain.listenerCount("test:finish-first-trend"))).toBe(1);
    await agentFilter.selectOption("codebuddy");
    await expect(legend).toHaveText(["CodeBuddy"]);
    await codepal.app.evaluate(({ ipcMain }) => ipcMain.emit("test:finish-first-trend"));
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(legend).toHaveText(["CodeBuddy"]);
    await expect(agentFilter).toHaveValue("codebuddy");
    await page.getByRole("button", { name: /Clear filters|清除筛选/ }).click();
    await expect(agentFilter).toHaveValue("");
  } finally {
    historyStore?.close();
    await codepal.close().catch(() => undefined);
    await collector.close().catch(() => undefined);
    await fs.rm(homeDir, { recursive: true, force: true }).catch(() => undefined);
  }
});
