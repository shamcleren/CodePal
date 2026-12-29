import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ActivityItem } from "../../src/shared/sessionTypes";
import { createHistoryStore } from "../../src/main/history/historyStore";
import { startActionResponseCollector } from "./helpers/actionResponseServer";
import { launchCodePal, openSessions } from "./helpers/launchCodePal";
import { canListen } from "./helpers/probeNetwork";

const title = "定位结账页的首屏延迟";
const primaryId = "checkout-performance";

function seedHistory(dbPath: string, now: number) {
  const store = createHistoryStore({ dbPath });
  try {
    const start = now - 14 * 60_000;
    const at = (seconds: number) => start + seconds * 1000;
    const events: ActivityItem[] = [];
    const message = (seconds: number, source: "user" | "assistant", body: string) =>
      events.push({ id: source + seconds, kind: "message", source, body, title: source, timestamp: at(seconds) });
    function call(name: string, seconds: number, duration: number, input: string, output: string) {
      const id = "call-" + seconds;
      const base = { kind: "tool" as const, source: "tool" as const, title: name, toolName: name, meta: { callId: id } };
      events.push({ ...base, id, toolPhase: "call", timestamp: at(seconds), body: input },
        { ...base, id: id + "-result", toolPhase: "result", timestamp: at(seconds + duration), body: output });
    }
    message(0, "user", "结账页首次打开有些慢，先查清楚时间花在哪里。");
    call("read_file", 11, 3.4, "src/checkout/load.ts", "配送报价和订单摘要在同一函数内依次加载。");
    call("rg", 13, 1.2, "rg 'fetchQuote|fetchSummary' src/checkout", "找到 4 处调用。");
    call("trace_checkout", 50, 94, "记录一次冷启动的请求时间线。", "两个查询先后执行，后一个等待了前一个的网络返回。");
    message(167, "assistant", "确认是两个互不依赖的查询串行执行，建议并行加载。");
    message(220, "user", "改成并行加载，验证失败时还能显示订单摘要。");
    call("apply_patch", 241, 2, "调整配送报价与订单摘要的加载顺序。", "已更新 load.ts 和 checkout.test.ts。");
    call("run_tests", 269, 72, "npm test -- checkout", "结账页的 18 项测试全部通过。");
    call("trace_checkout", 366, 43, "对比修改前后的冷启动时间。", "首屏中位数从 1.8 秒降到 1.1 秒。");
    message(472, "assistant", "两项查询现在并行。配送报价失败时，订单摘要仍会显示。");
    message(530, "user", "再验证一次慢网下的体验，把结果整理好。");
    call("run_browser", 570, 108, "在慢网配置下跑三次结账流程。", "三次订单摘要均先显示，报价返回后更新。");
    message(720, "assistant", "慢网回归通过，已记录三次请求的耗时和首屏截图。");
    store.writeSessionEvent({
      session: { id: primaryId, tool: "codex", status: "completed", title, latestTask: title, updatedAt: at(720),
        lastUserMessageAt: at(530), hasPendingActions: false, model: "gpt-5.5", projectPath: "/demo/Atlas Web", projectName: "Atlas Web" },
      activityItems: events,
    });
    for (const model of ["gpt-5.5", "gpt-5.4-mini"]) {
      store.upsertModelPricingHistory({ modelId: model, displayName: model, effectiveFrom: 0,
        inputPerMillion: "4", outputPerMillion: "18", cacheReadPerMillion: "0.4", cacheCreationPerMillion: "5" });
    }
    for (let i = 0; i < 6; i++) {
      store.writeTokenUsage({ sessionId: primaryId, agent: "codex", model: i < 4 ? "gpt-5.5" : "gpt-5.4-mini", timestamp: at(60 + 100 * i),
        inputTokens: 4100, outputTokens: 1260, cacheReadTokens: 12700, sourceKind: "fixture", sourceKey: "checkout-" + i });
    }
    const sessions = [
      { title: "补齐订单搜索的边界测试", project: "Atlas Web", agent: "claude", requests: 10, tokens: 6520 },
      { title: "梳理登录页的错误状态", project: "Atlas Web", agent: "cursor", requests: 3, tokens: 8200 },
      { title: "统一表单控件间距", project: "Design Kit", agent: "claude", requests: 2, tokens: 8800 },
      { title: "检查会话用量统计", project: "CodePal", agent: "codex", requests: 3, tokens: 5100 },
      { title: "修复菜单栏图标对齐", project: "CodePal", agent: "codebuddy", requests: 2, tokens: 4080 },
    ];
    for (const [index, session] of sessions.entries()) {
      const sessionId = "archive-" + index;
      const project = { projectPath: "/demo/" + session.project, projectName: session.project };
      store.writeUsageSessionSummary({ sessionId, title: session.title, agent: session.agent, timestamp: now - 1000, ...project });
      for (let i = 0; i < session.requests; i++) store.writeTokenUsage({ sessionId, agent: session.agent, timestamp: now - 13000 + i,
        inputTokens: session.tokens, sourceKind: "fixture", sourceKey: sessionId + "-" + i, ...project });
    }
  } finally { store.close(); }
}

async function screenshot(page: Page, name: string) {
  const dir = process.env.CODEPAL_SESSION_ANALYSIS_SCREENSHOTS;
  if (!dir) return;
  await fs.mkdir(dir, { recursive: true });
  await page.mouse.move(2, 2);
  const cdp = await page.context().newCDPSession(page);
  const metrics = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, deviceScaleFactor: devicePixelRatio, mobile: false }));
  try {
    await cdp.send("Emulation.setDeviceMetricsOverride", { ...metrics, deviceScaleFactor: 2 });
    await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    const { data } = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: metrics.width, height: metrics.height, scale: 1 } });
    await fs.writeFile(path.join(dir, name + ".png"), Buffer.from(data, "base64"));
  } finally {
    await cdp.send("Emulation.setDeviceMetricsOverride", metrics);
    await cdp.detach();
  }
}

test("opens the same session analysis from the timeline and ranking and preserves the reading position", async () => {
  test.skip(!(await canListen()));
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "codepal-session-analysis-"));
  const dataDir = path.join(home, "Library", "Application Support", "CodePal");
  const dbPath = path.join(dataDir, "history.sqlite");
  const now = Date.now();
  const collector = await startActionResponseCollector();
  let instance: Awaited<ReturnType<typeof launchCodePal>> | undefined;
  try {
    seedHistory(dbPath, now);
    await fs.writeFile(path.join(dataDir, "settings.yaml"), "locale: zh-CN\ndisplay:\n  theme: graphite-ops\npricing:\n  remoteUrl: http://127.0.0.1:1/pricing.json\n");
    instance = await launchCodePal({ homeDir: home, packagedExecutable: process.env.CODEPAL_TEST_PACKAGED_EXECUTABLE,
      actionResponseTarget: collector.responseTarget, extraEnv: { CODEPAL_DISABLE_USAGE_BACKFILL: "1" } });
    const page = await instance.app.firstWindow();
    await openSessions(page);
    await page.setViewportSize({ width: 960, height: 760 });
    const row = page.locator(".session-row__summary").filter({ hasText: title });
    await row.click();
    const opener = page.getByRole("button", { name: "会话分析", exact: true });
    const history = page.locator(".session-row__details").first();
    await opener.scrollIntoViewIfNeeded();
    const previousScroll = await history.evaluate((el) => el.scrollTop);
    await opener.click();
    const dialog = page.getByRole("dialog", { name: title });
    await expect(dialog.getByText("7 / 7 次调用有耗时记录")).toBeVisible();
    await expect(dialog.locator(".session-insight__metrics")).toContainText("12 分钟");
    await expect(dialog.getByText("gpt-5.5 / gpt-5.4-mini", { exact: false })).toBeVisible();
    await dialog.locator(".session-models summary").click();
    await expect(dialog.getByRole("row").filter({ hasText: "gpt-5.4-mini" })).toContainText(/36K|3\.6万/);
    await dialog.locator(".session-models summary").click();
    const calls = dialog.locator(".session-trace__row");
    await expect(calls).toHaveCount(6);
    await expect(calls.first()).toContainText("run_browser");
    await expect(dialog.locator(".session-insight__metrics")).toContainText("LLM 请求");
    await expect(dialog.locator(".session-turns__bar")).toHaveCount(3);
    const toolStats = dialog.getByRole("region", { name: "工具统计" });
    await expect(toolStats.getByRole("row").filter({ hasText: "trace_checkout" })).toContainText("2");
    await toolStats.scrollIntoViewIfNeeded();
    await screenshot(page, "工具统计");
    await dialog.getByRole("combobox").selectOption("user220");
    await expect(dialog.locator(".session-turn__excerpts p").first()).toContainText("改成并行加载，验证失败时还能显示订单摘要。");
    await expect(calls).toHaveCount(3);
    await expect(calls.first()).toContainText("run_tests");
    await calls.first().locator("summary").click();
    await expect(calls.first().getByText("结账页的 18 项测试全部通过。")).toBeVisible();
    await dialog.getByRole("button", { name: "最近", exact: true }).click();
    await expect(calls.first()).toContainText("trace_checkout");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(row).toHaveAttribute("aria-expanded", "true");
    await expect(opener).toBeFocused();
    expect(await history.evaluate((el) => el.scrollTop)).toBeCloseTo(previousScroll, 0);
    const nav = page.getByRole("navigation", { name: "工作台导航" });
    await nav.getByRole("button", { name: "用量分析", exact: true }).click();
    await page.getByRole("button", { name: "7 天", exact: true }).click();
    await page.getByRole("button", { name: "会话排行", exact: true }).click();
    const ranking = page.getByRole("region", { name: "会话排行" });
    await expect(ranking.getByRole("heading")).toHaveText("6 条会话");
    const rows = ranking.locator("li > button");
    await expect(rows.first()).toContainText(title);
    await screenshot(page, "会话排行");
    await rows.first().click();
    await expect(dialog.locator(".session-usage__bar")).toBeVisible();
    await screenshot(page, "工具时间线");
    await page.mouse.click(2, 2);
    await expect(dialog).toHaveCount(0);
    await expect(rows.first()).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dialog.getByRole("button", { name: "关闭会话分析" })).toBeVisible();
    await page.setViewportSize({ width: 520, height: 660 });
    const fits = () => dialog.evaluate((node) => {
      const rect = node.getBoundingClientRect();
      const body = node.querySelector(".session-insight__body")!;
      return Math.abs(rect.left - (innerWidth - rect.right)) <= 1 && rect.top >= 0 && rect.bottom <= innerHeight + 1 &&
        body.scrollWidth <= body.clientWidth + 1;
    });
    expect(await fits()).toBe(true);
    await screenshot(page, "窄窗工具时间线");
    await dialog.getByRole("button", { name: "关闭会话分析" }).click();
    await expect(rows.first()).toBeFocused();
    await ranking.getByRole("button", { name: "按请求数" }).click();
    await expect(rows.first()).toContainText("补齐订单搜索的边界测试");
    await rows.first().click();
    const archived = page.getByRole("dialog", { name: "补齐订单搜索的边界测试" });
    await expect(archived.getByText("这条会话还没有可查看的工具调用记录。")).toBeVisible();
    await expect(archived.getByText("历史记录 · 10 次请求")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "打开设置" }).click();
    await page.locator(".settings-nav").getByRole("button", { name: /偏好/ }).click();
    await page.locator(".display-panel__theme-option").filter({ hasText: "Paper Ops" }).click();
    await expect(page.locator(".workspace-shell")).toHaveAttribute("data-theme", "paper-ops");
    await page.keyboard.press("Escape");
    await screenshot(page, "浅色窄窗排行");
    await rows.filter({ hasText: title }).click();
    await dialog.getByRole("combobox").selectOption("user220");
    await dialog.locator(".session-trace__row summary").first().click();
    expect(await fits()).toBe(true);
    await screenshot(page, "浅色回合明细");
    await page.keyboard.press("Escape");
    const toolbar = page.locator(".analytics-page__toolbar");
    await toolbar.getByRole("button", { name: "自定义" }).click();
    const day = new Date(now).toLocaleDateString("en-CA");
    await page.getByLabel("开始日期").fill(new Date(now - 86_400_000).toLocaleDateString("en-CA"));
    await page.getByLabel("结束日期").fill(day);
    await expect(ranking.getByRole("heading")).toHaveText("6 条会话");
    const extra = createHistoryStore({ dbPath });
    extra.writeTokenUsage({ sessionId: "late-session", agent: "codex", timestamp: now, inputTokens: 13, sourceKind: "fixture", sourceKey: "late" });
    extra.close();
    await toolbar.getByRole("button", { name: "刷新" }).click();
    await expect(ranking.getByRole("heading")).toHaveText("7 条会话");
    const more = createHistoryStore({ dbPath });
    for (let i = 0; i < 7; i++) more.writeTokenUsage({ sessionId: "page-" + i, agent: "codex", timestamp: now, inputTokens: i + 1, sourceKind: "fixture", sourceKey: "page-" + i });
    more.close();
    await toolbar.getByRole("button", { name: "刷新" }).click();
    const next = ranking.getByRole("button", { name: "下一页" });
    await next.click();
    await expect(rows).toHaveCount(2);
    await expect(next).toBeFocused();
    await expect(next).toBeDisabled();
    await ranking.getByRole("button", { name: "上一页" }).click();
    await expect(rows).toHaveCount(12);
  } finally {
    await instance?.close();
    await collector.close();
    await fs.rm(home, { recursive: true, force: true });
  }
});
