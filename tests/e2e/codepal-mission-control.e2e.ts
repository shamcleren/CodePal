import { expect, test } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHistoryStore } from "../../src/main/history/historyStore";
import { startActionResponseCollector } from "./helpers/actionResponseServer";
import { launchCodePal, openSessions } from "./helpers/launchCodePal";
import { canListen } from "./helpers/probeNetwork";
import { sendStatusChange } from "./helpers/sendStatusChange";

test.beforeEach(async () => {
  if (!(await canListen())) test.skip();
});

test("Mission Control & Observability flows: Command Palette FTS5, Environment Auditor, OTLP panel, Tool rankings, and Handoff Pack", async () => {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codepal-mission-e2e-"));
  const userDataDir = path.join(homeDir, "Library", "Application Support", "CodePal");
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.mkdirSync(path.join(homeDir, ".cursor"), { recursive: true });
  fs.writeFileSync(
    path.join(homeDir, ".cursor", "mcp.json"),
    JSON.stringify({
      mcpServers: {
        github: {
          command: "npx",
          args: ["-y", "@modelcontextprotocol/server-github"],
          env: { GITHUB_TOKEN: "ghp_never_expose_me" },
        },
      },
    }),
  );

  const now = Date.now();
  const store = createHistoryStore({ dbPath: path.join(userDataDir, "history.sqlite") });
  store.writeSessionEvent({
    session: {
      id: "mc-history-ses-1",
      tool: "claude",
      status: "completed",
      title: "Fix OAuth refresh race",
      latestTask: "Resolved OAuth refresh lock contention",
      model: "claude-sonnet-4-6",
      updatedAt: now - 120_000,
      hasPendingActions: false,
      projectPath: "/demo/auth-service",
      projectName: "auth-service",
    },
    activityItems: [
      {
        id: "mc-act-1",
        kind: "message",
        source: "user",
        title: "Investigate quantum-canary refresh lock",
        body: "Investigate quantum-canary refresh lock in token middleware",
        timestamp: now - 130_000,
      },
      {
        id: "mc-tool-call-1",
        kind: "tool",
        source: "tool",
        toolName: "mcp__github__list_prs",
        toolPhase: "call",
        title: "mcp__github__list_prs",
        body: "",
        timestamp: now - 125_000,
        meta: { callId: "c-1" },
      },
      {
        id: "mc-tool-res-1",
        kind: "tool",
        source: "tool",
        toolName: "mcp__github__list_prs",
        toolPhase: "result",
        title: "mcp__github__list_prs",
        body: "3 PRs found",
        timestamp: now - 123_500,
        tone: "completed",
        meta: { callId: "c-1" },
      },
    ],
  });
  store.writeTokenUsage({
    sessionId: "mc-history-ses-1",
    agent: "claude",
    model: "claude-sonnet-4-6",
    timestamp: now - 122_000,
    inputTokens: 15_000,
    outputTokens: 3_000,
    cacheReadTokens: 80_000,
    cacheCreationTokens: 0,
    projectPath: "/demo/auth-service",
    projectName: "auth-service",
  });
  store.close();

  const collector = await startActionResponseCollector();
  const codepal = await launchCodePal({
    actionResponseTarget: collector.responseTarget,
    homeDir,
    extraEnv: {
      CODEPAL_DISABLE_USAGE_BACKFILL: "1",
    },
  });

  try {
    const page = await codepal.app.firstWindow();
    await openSessions(page);
    await page.waitForLoadState("load");
    await expect(page.getByRole("heading", { name: "CodePal" })).toBeVisible({ timeout: 15_000 });

    // 1. Live session & Handoff Pack button
    await sendStatusChange(
      {
        type: "status_change",
        sessionId: "mc-live-ses-1",
        tool: "codex",
        status: "running",
        title: "Add health check endpoint",
        task: "Add health check endpoint",
        timestamp: Date.now(),
        meta: { workspacePath: "/demo/auth-service" },
      },
      codepal.ipcTarget,
    );
    const liveRowBtn = page.locator(".session-list").getByRole("button", { name: /Add health check endpoint/ });
    await expect(liveRowBtn).toBeVisible({ timeout: 15_000 });
    await liveRowBtn.click();
    await expect(page.getByRole("button", { name: /Copy handoff|复制交接包/ })).toBeVisible();

    // 2. Command Palette (⌘K) + FTS5 full-text memory search
    await page.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
    const paletteInput = page.locator(".command-palette__input");
    await expect(paletteInput).toBeVisible();
    await expect(paletteInput).toBeFocused();
    const originalSize = page.viewportSize();
    await page.setViewportSize({ width: 520, height: 660 });
    const selected = page.locator('.command-palette [role="option"][aria-selected="true"]');
    await page.keyboard.press("ArrowUp");
    await expect(selected).toContainText("Add health check endpoint");
    await expect(selected).toBeInViewport({ ratio: 1 });
    await expect(paletteInput).toHaveAttribute("aria-activedescendant", await selected.getAttribute("id") ?? "");
    await paletteInput.dispatchEvent("keydown", { key: "Enter", isComposing: true });
    await expect(paletteInput).toBeFocused();
    await page.keyboard.press(process.platform === "darwin" ? "Meta+f" : "Control+f");
    await expect(paletteInput).toBeFocused();
    await paletteInput.fill("health codex");
    await expect(selected).toContainText("Add health check endpoint");
    await paletteInput.fill("quantum-canary");
    await expect(page.locator(".command-palette")).toContainText("Fix OAuth refresh race", {
      timeout: 10_000,
    });
    await paletteInput.fill("unrelated-search");
    await expect(page.locator(".command-palette")).not.toContainText("Fix OAuth refresh race");
    await page.keyboard.press("Escape");
    await expect(paletteInput).toBeHidden();
    await expect(liveRowBtn).toBeFocused();
    await expect(liveRowBtn).toHaveAttribute("aria-expanded", "true");
    if (originalSize) await page.setViewportSize(originalSize);

    // 3. Analytics -> Slim pure-dashboard overview & data-source audit link (no cluttered pricing/global-tool panels)
    const nav = page.getByRole("navigation", { name: /Workspace navigation|工作台导航/ });
    await nav.getByRole("button", { name: /Analytics|分析/ }).click();
    await expect(page.locator(".analytics-overview")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/Global Tool & MCP Observability|全局工具与 MCP 可观测/)).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Audit data sources|查看数据源审计/ })).toBeVisible();

    // 4. Settings -> Integrations -> Auto-discovery & Data Source Coverage + Read-only MCP Auditor (no secret leak!)
    await page.getByRole("button", { name: /Open settings|打开设置/i }).click();
    const drawer = page.locator(".app-settings-drawer");
    await expect(drawer).toBeVisible();
    await drawer.locator(".settings-nav__item", { hasText: /Integrations|接入/ }).click();
    await expect(drawer.getByText(/Agent Environment & MCP Audit|Agent 环境与 MCP 只读审计/)).toBeVisible({
      timeout: 10_000,
    });
    await expect(drawer.getByText(/Data Sources & Coverage Verification|数据源与覆盖自证/)).toBeVisible();
    await expect(drawer.getByText("github", { exact: true })).toBeVisible();
    const drawerText = await drawer.innerText();
    expect(drawerText).not.toContain("ghp_never_expose_me");

    // 5. Settings -> Advanced -> Local OTLP Receiver (opt-in, disabled by default)
    await drawer.locator(".settings-nav__item", { hasText: /Advanced|高级|维护/ }).click();
    await expect(drawer.getByText(/Local OTLP Receiver|本地 OTLP 遥测接收器/)).toBeVisible({
      timeout: 10_000,
    });
    await page.keyboard.press("Escape");
  } finally {
    await codepal.close().catch(() => undefined);
    await collector.close().catch(() => undefined);
    fs.rmSync(homeDir, { recursive: true, force: true });
  }
});
