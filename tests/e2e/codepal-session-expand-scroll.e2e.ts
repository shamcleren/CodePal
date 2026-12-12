import { expect, test } from "@playwright/test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHistoryStore } from "../../src/main/history/historyStore";
import { startActionResponseCollector } from "./helpers/actionResponseServer";
import { launchCodePal } from "./helpers/launchCodePal";
import { canListen } from "./helpers/probeNetwork";
import { sendStatusChange } from "./helpers/sendStatusChange";

test.beforeEach(async () => {
  if (!(await canListen())) test.skip();
});

const TARGET_SESSION_ID = "expand-scroll-target-session";

test("keeps the session list pinned to the expanded row bottom", async () => {
  const collector = await startActionResponseCollector();
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), "codepal-expand-scroll-home-"));
  const userData = path.join(homeDir, "Library", "Application Support", "CodePal");
  const baseTimestamp = Date.now() - 60_000;
  const history = createHistoryStore({ dbPath: path.join(userData, "history.sqlite") });
  for (let index = 0; index < 206; index += 1) {
    history.writeTokenUsage({
      sessionId: TARGET_SESSION_ID, agent: "cursor", model: "fixture", timestamp: baseTimestamp + index,
      inputTokens: 2388, outputTokens: 544, cacheReadTokens: 151456, sourceKind: "fixture", sourceKey: String(index),
    });
  }
  history.close();
  await fs.writeFile(path.join(userData, "settings.yaml"), "locale: zh-CN\n");
  const codepal = await launchCodePal({
    actionResponseTarget: collector.responseTarget,
    homeDir,
  });

  try {
    const page = await codepal.app.firstWindow();
    await page.waitForLoadState("domcontentloaded");
    await page.waitForLoadState("load");
    await expect(page.getByRole("heading", { name: "CodePal" })).toBeVisible({
      timeout: 15_000,
    });
    await sendStatusChange(
      {
        type: "status_change",
        sessionId: TARGET_SESSION_ID,
        tool: "cursor",
        status: "waiting",
        task: "expand scroll target session",
        title: "expand scroll target session",
        timestamp: baseTimestamp,
        meta: { context_percent: 77, cost: { estimated: 20.89, currency: "USD" } },
        activityItems: Array.from({ length: 28 }, (_value, index) => ({
          id: `target-activity-${index}`,
          kind: "message",
          source: "assistant",
          title: "Assistant",
          body: `Expanded target activity line ${index}`,
          timestamp: baseTimestamp + index,
        })),
      },
      codepal.ipcTarget,
    );

    for (let index = 0; index < 14; index += 1) {
      await sendStatusChange(
        {
          type: "status_change",
          sessionId: `expand-scroll-filler-${index}`,
          tool: "cursor",
          status: "waiting",
          task: `expand scroll filler session ${index}`,
          title: `expand scroll filler session ${index}`,
          timestamp: baseTimestamp + 10_000 + index,
          activityItems: [
            {
              id: `filler-activity-${index}`,
              kind: "message",
              source: "assistant",
              title: "Assistant",
              body: `Filler activity ${index}`,
              timestamp: baseTimestamp + 10_000 + index,
            },
          ],
        },
        codepal.ipcTarget,
      );
    }

    const sessionList = page.locator(".session-list");
    await expect(page.getByText("expand scroll target session")).toBeVisible({
      timeout: 15_000,
    });
    await sessionList.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });

    const targetButton = page
      .getByText("expand scroll target session")
      .locator("xpath=ancestor::button[1]");
    await targetButton.click();
    const details = page.locator(".session-row__details").first();
    const rawToggle = details.locator(".session-briefing__raw-toggle").first();
    await expect(rawToggle).toBeVisible({ timeout: 15_000 });
    await expect(details.locator(".session-briefing__text")).toHaveText("Expanded target activity line 27");
    await rawToggle.click();
    await expect(details.locator(".session-briefing__text")).toHaveCount(0);
    await expect(details.getByText("Expanded target activity line 27")).toBeVisible({
      timeout: 15_000,
    });
    await expect
      .poll(async () => {
        return details.evaluate((node) =>
          Math.round(node.scrollHeight - node.scrollTop - node.clientHeight),
        );
      })
      .toBeLessThanOrEqual(8);

    await expect
      .poll(async () => {
        return sessionList.evaluate((node) =>
          Math.round(node.scrollHeight - node.scrollTop - node.clientHeight),
        );
      })
      .toBeLessThanOrEqual(8);

    const footer = page.locator(".session-row__footer").first();
    await expect(footer.locator(".session-row__footer-stat")).toHaveCount(6);
    await expect(footer.locator(".session-row__footer-stat--cost")).toContainText(/估算费用.*¥150\.41/);
    await page.setViewportSize({ width: 1100, height: 850 });
    const outsideFooter = await footer.evaluate((node) => Math.round(window.innerWidth - node.getBoundingClientRect().width));
    for (const [width, expectedRows] of [[outsideFooter + 860, [6]], [900, [6]], [520, [3, 3]]] as const) {
      await page.setViewportSize({ width, height: 850 });
      await footer.scrollIntoViewIfNeeded();
      const geometry = await footer.evaluate((node) => {
        const stats = node.querySelector<HTMLElement>(".session-row__footer-usage")!;
        const groups = new Map<number, number>();
        for (const chip of stats.children) {
          const top = Math.round(chip.getBoundingClientRect().top);
          groups.set(top, (groups.get(top) ?? 0) + 1);
        }
        const buttons = node.querySelector(".session-row__footer-actions")!.getBoundingClientRect();
        const box = node.getBoundingClientRect();
        return {
          rows: [...groups.values()], fits: stats.scrollWidth <= stats.clientWidth + 1 && node.scrollWidth <= node.clientWidth + 1,
          sameBand: buttons.top < stats.getBoundingClientRect().bottom,
          buttonsFit: buttons.left >= box.left && buttons.right <= box.right + 1,
        };
      });
      expect(geometry).toEqual({ rows: expectedRows, fits: true, sameBand: width === outsideFooter + 860, buttonsFit: true });
      if (process.env.CODEPAL_REDESIGN_SCREENSHOTS) {
        await footer.screenshot({ path: path.join(process.env.CODEPAL_REDESIGN_SCREENSHOTS, 'CodePal-footer-' + width + '.png') });
      }
    }
    const readingPosition = await details.evaluate(async (node) => {
      node.scrollTop = Math.round((node.scrollHeight - node.clientHeight) / 2);
      const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      let last = -1;
      let stableFrames = 0;
      for (let frame = 0; frame < 120 && stableFrames < 6; frame += 1) {
        await nextFrame();
        stableFrames = node.scrollTop === last ? stableFrames + 1 : 0;
        last = node.scrollTop;
      }
      return node.scrollTop;
    });
    expect(readingPosition).toBeGreaterThan(0);
    const listPosition = await sessionList.evaluate((node) => {
      node.scrollTop = Math.round((node.scrollHeight - node.clientHeight) / 2);
      return node.scrollTop;
    });
    const nav = page.getByRole("navigation", { name: "工作台导航" });
    await nav.getByRole("button", { name: "订阅额度" }).click();
    await nav.getByRole("button", { name: "会话总览", exact: true }).click();
    await expect(details).toBeVisible();
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    expect(await details.evaluate((node) => node.scrollTop)).toBeCloseTo(readingPosition, 0);
    expect(await sessionList.evaluate((node) => node.scrollTop)).toBeCloseTo(listPosition, 0);
    await footer.getByRole("button", { name: "回到最新" }).click();
    await footer.getByRole("button", { name: "复制摘要" }).click();
    await expect(footer.getByRole("button", { name: "已复制" })).toBeVisible();
  } finally {
    await codepal.close().catch(() => undefined);
    await collector.close().catch(() => undefined);
    await fs.rm(homeDir, { recursive: true, force: true }).catch(() => undefined);
  }
});
