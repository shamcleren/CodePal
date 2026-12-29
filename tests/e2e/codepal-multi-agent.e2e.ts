import { expect, test, type Locator } from "@playwright/test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHistoryStore } from "../../src/main/history/historyStore";
import { startActionResponseCollector } from "./helpers/actionResponseServer";
import { launchCodePal, openSessions } from "./helpers/launchCodePal";
import { canListen } from "./helpers/probeNetwork";
import { sendStatusChange } from "./helpers/sendStatusChange";

const profile = process.env.CODEPAL_SESSION_PERF === "1";
const count = profile ? 24 : 9;
const rounds = profile ? 96 : 9;
const tools = ["codex", "cursor", "claude"] as const;

// A visible message can still be positioned using an estimated height. Wait for
// the scroller and mounted rows to settle before moving or recording the anchor.
async function waitForLogLayout(details: Locator, atBottom: boolean) {
  await details.evaluate(async (node, requireBottom) => {
    const start = performance.now();
    let unchangedSince = start;
    let last = "";
    while (performance.now() - start < 8000) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const rows = node.querySelectorAll<HTMLElement>(".session-stream__virtual-item");
      const gap = node.scrollHeight - node.scrollTop - node.clientHeight;
      const signature = [
        node.scrollTop, node.scrollHeight, node.clientHeight, rows.length,
        rows[0]?.dataset.timelineId, rows[0]?.offsetTop, rows[rows.length - 1]?.offsetTop,
      ].join("/");
      const now = performance.now();
      if (!rows.length || (requireBottom && gap > 4) || signature !== last) {
        last = signature;
        unchangedSince = now;
      } else if (now - unchangedSince >= 200) {
        return;
      }
    }
    throw new Error(`Conversation layout did not settle (bottom=${requireBottom}, geometry=${last})`);
  }, atBottom);
}

test("keeps a long conversation readable during concurrent agent updates", async () => {
  test.skip(!(await canListen()));
  const homeDir = await mkdtemp(path.join(os.tmpdir(), "codepal-multi-"));
  const collector = await startActionResponseCollector();
  let app: Awaited<ReturnType<typeof launchCodePal>> | undefined;
  try {
    const dir = path.join(homeDir, "Library/Application Support/CodePal");
    await mkdir(dir, { recursive: true });
    const theme = profile ? "graphite-ops" : "paper-ops";
    await writeFile(path.join(dir, "settings.yaml"),
      `locale: ${profile ? "en" : "zh-CN"}\ndisplay:\n  theme: ${theme}\nnotifications:\n  enabled: false\n`,
    );
    const now = Date.now();
    const db = createHistoryStore({ dbPath: path.join(dir, "history.sqlite") });
    try {
      db.writeSessionEvent({
        session: { id: "job-0", tool: "codex", title: "Build task 0", latestTask: "Build task 0", status: "running", updatedAt: now - 1000, hasPendingActions: false },
        activityItems: Array.from({ length: 90 }, (_, i) => ({
          id: `reply-${i}`, kind: "message", source: "assistant", title: "Assistant",
          body: `**Checkpoint ${i}**\n\n- Validate \`checkout.ts\` and run the integration suite.\n- Track _slow responses_ in the local event log.`,
          timestamp: now - 100000 + i * 1000,
        })),
      });
    } finally {
      db.close();
    }
    app = await launchCodePal({ homeDir, actionResponseTarget: collector.responseTarget, extraEnv: { CODEPAL_DISABLE_USAGE_BACKFILL: "1" } });
    const page = await app.app.firstWindow();
    await openSessions(page);
    await page.setViewportSize({ width: 1100, height: 850 });
    await expect(page.getByRole("heading", { name: "CodePal" })).toBeVisible();
    await expect(page.locator(".app")).toHaveAttribute("data-theme", theme);
    const { ipcTarget } = app;
    const send = (id: number, step: number, status = "running") => {
      const title = `Build task ${id}`;
      const timestamp = Date.now();
      return sendStatusChange({
        type: "status_change", sessionId: `job-${id}`, tool: tools[id % tools.length],
        status, task: title, title, timestamp,
        meta: { workspacePath: `/demo/project-${Math.floor(id / 3)}`, model: "demo" },
        activityItems: [{
          id: `job-${id}-step-${step}`, kind: "message", source: step === 0 ? "user" : "assistant",
          title: step === 0 ? "User" : "Assistant", timestamp,
          body: step === 0 ? title : `Task ${id} finished step ${step}. ${"Checking the project output. ".repeat(8)}`,
        }],
      }, ipcTarget);
    };
    await Promise.all(Array.from({ length: count }, (_, id) => send(id, 0)));
    await expect(page.locator(".session-row--running")).toHaveCount(count);
    const target = page.locator(".session-row").filter({ has: page.locator(".session-row__title", { hasText: /^Build task 0$/ }) });
    await target.locator(".session-row__summary").click();
    const details = target.locator(".session-row__details");
    await expect(details.locator(".session-briefing__raw-toggle")).toContainText("91");
    await details.locator(".session-briefing__raw-toggle").click();
    await expect(details.getByText("Checkpoint 89", { exact: true })).toBeVisible();
    await waitForLogLayout(details, true);
    expect(await details.locator(".session-stream__virtual-item").count()).toBeLessThan(40);
    await details.evaluate((node) => { node.scrollTop = (node.scrollHeight - node.clientHeight) / 2; });
    await expect(details.locator(".session-log-bar [role=status]")).toHaveText(/Reading history|正在阅读历史/);
    await waitForLogLayout(details, false);
    const readAnchor = () => details.evaluate((node) => {
      const box = node.getBoundingClientRect();
      const center = box.top + box.height / 2;
      const row = Array.from(node.querySelectorAll<HTMLElement>(".session-stream__virtual-item"))
        .find((item) => item.getBoundingClientRect().bottom > center);
      return row?.dataset.timelineId;
    });
    const anchor = await readAnchor();
    expect(anchor).toBeTruthy();
    const before = await details.evaluate((node) => node.scrollTop);
    const cdp = profile ? await page.context().newCDPSession(page) : null;
    await cdp?.send("Performance.enable");
    const readMetrics = async () => Object.fromEntries(((await cdp?.send("Performance.getMetrics"))?.metrics ?? []).map((m) => [m.name, m.value]));
    const start = await readMetrics();
    const frames = profile ? page.evaluate((ms) => new Promise<number[]>((resolve) => {
      let last = performance.now();
      const end = last + ms;
      const times: number[] = [];
      const tick = (time: number) => {
        times.push(time - last);
        last = time;
        if (time < end) requestAnimationFrame(tick);
        else resolve(times);
      };
      requestAnimationFrame(tick);
    }), rounds * 65) : null;
    const epoch = Date.now();
    for (let step = 1; step <= rounds; step++) {
      await Promise.all(Array.from({ length: 4 }, (_, j) => send((step * 4 + j) % count, step)));
      const remaining = epoch + step * 65 - Date.now();
      if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
    }
    if (frames) {
      const gaps = (await frames).sort((a, b) => a - b);
      const result = await readMetrics();
      console.log("Session load", JSON.stringify({
        count, updates: rounds * 4, elapsed: Date.now() - epoch, frames: gaps.length,
        p95: gaps[Math.floor(gaps.length * 0.95)], over33ms: gaps.filter((n) => n > 33).length,
        ...Object.fromEntries(["TaskDuration", "ScriptDuration", "LayoutDuration", "RecalcStyleDuration"].map((key) =>
          [key, Math.round(1000 * (result[key] - start[key]))])),
      }));
    }
    await send(1, rounds + 1, "waiting");
    await send(2, rounds + 1, "error");
    await expect(page.locator(".session-row--waiting")).toHaveCount(1);
    await expect(page.locator(".session-row--error")).toHaveCount(1);
    await expect(page.locator(".session-row--running")).toHaveCount(count - 2);
    await expect(target.locator(".session-row__summary")).toHaveAttribute("aria-expanded", "true");
    const after = await details.evaluate((node) => node.scrollTop);
    if (profile) console.log("Reading position", { before, after });
    expect(before).toBeGreaterThan(100);
    expect(Math.abs(after - before)).toBeLessThan(12);
    expect(await readAnchor()).toBe(anchor);
    await expect(details).toBeInViewport({ ratio: 0.98 });
    await expect(target.locator(".session-row__summary")).toBeInViewport({ ratio: 0.95 });
    const jump = target.locator(".session-row__footer-button[data-unread]");
    await expect(jump).toHaveText(/New activity|有新动态/);
    if (process.env.CODEPAL_REDESIGN_SCREENSHOTS) {
      await page.screenshot({ path: path.join(process.env.CODEPAL_REDESIGN_SCREENSHOTS, "reading.png") });
    }
    await page.setViewportSize({ width: 520, height: 660 });
    await target.evaluate((row) => row.scrollIntoView({ block: "nearest" }));
    await expect(details).toBeInViewport({ ratio: 0.98 });
    await expect(target.locator(".session-row__footer")).toBeInViewport({ ratio: 0.95 });
    if (process.env.CODEPAL_REDESIGN_SCREENSHOTS) {
      await page.screenshot({ path: path.join(process.env.CODEPAL_REDESIGN_SCREENSHOTS, "reading-compact.png") });
    }
    await jump.click();
    await expect(details.locator(".session-log-bar [data-following]")).toBeVisible();
    await expect(jump).toHaveCount(0);
    await expect(details.getByText(`Task 0 finished step ${rounds}.`, { exact: false })).toBeVisible();
    await expect.poll(() => details.evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight)).toBeLessThan(4);
    if (profile) {
      await expect(target.locator(".session-row__footer-meta")).toContainText("100");
    }
    await details.locator(".session-log-bar button").click();
    await expect(details.locator(".session-briefing__text").first()).toContainText(`Task 0 finished step ${rounds}.`);
    await target.locator(".session-row__summary").click();
    await expect(page.locator(".session-row__title").first()).toHaveText("Build task 1");

    // A dialog should keep its identity when its card changes lanes.
    await page.getByRole("button", { name: /^(Board|看板)$/ }).click();
    const board = page.locator(".session-board");
    await board.getByRole("button", { name: "Build task 0", exact: true }).click();
    const dialog = page.locator(".board-detail");
    await expect(dialog).toBeVisible();
    await Promise.all([send(1, rounds + 2), send(2, rounds + 2), send(0, rounds + 2, "waiting")]);
    await expect(dialog.locator("h3")).toHaveText("Build task 0");
    await expect(dialog.locator(".session-briefing__text").first()).toContainText(`Task 0 finished step ${rounds + 2}.`);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(board.locator(".session-board__card--waiting")).toHaveCount(1);
    await expect(board.locator(".session-board__card--running")).toHaveCount(count - 1);
  } finally {
    await app?.close();
    await collector.close();
    await rm(homeDir, { recursive: true, force: true });
  }
});
