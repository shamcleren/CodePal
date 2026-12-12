import { expect, test } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { startActionResponseCollector } from "./helpers/actionResponseServer";
import { launchCodePal } from "./helpers/launchCodePal";
import { canListen } from "./helpers/probeNetwork";
import { sendStatusChange } from "./helpers/sendStatusChange";

test("lists the sessions counted by the macOS tray and supports direct updates", async () => {
  test.skip(process.platform !== "darwin" || !(await canListen()));
  const collector = await startActionResponseCollector();
  let codepal: Awaited<ReturnType<typeof launchCodePal>> | undefined;
  try {
    codepal = await launchCodePal({
      actionResponseTarget: collector.responseTarget,
      mainModule: fileURLToPath(new URL("../fixtures/tray/launch-codepal.mjs", import.meta.url)),
      extraEnv: { CODEPAL_E2E_SILENT: "0", CODEPAL_DISABLE_USAGE_BACKFILL: "1" },
    });
    const workspace = await codepal.app.firstWindow();
    await workspace.evaluate(() => window.codepal.updateAppSettings({ locale: "zh-CN" }));
    await expect.poll(() => workspace.evaluate(() => window.codepal.getTraySessions())).not.toBeNull();
    const desktopApp = () => codepal!.app.evaluate(({ app }) => app.dock?.isVisible());
    await expect.poll(desktopApp).toBe(true);

    const popoverOpened = codepal.app.waitForEvent("window");
    for (const [id, title, directory] of [
      ["build", "Build Docker image", "hourwing"],
      ["study", "Continue study plan", "life-memory"],
      ["review", "Review project changes", "hourwing"],
    ]) {
      await sendStatusChange({
        type: "status_change", sessionId: id, task: title, tool: "codex", status: "running",
        timestamp: Date.now(), meta: { workspacePath: `/demo/${directory}` },
      }, codepal.ipcTarget);
    }

    const popover = await popoverOpened;
    await expect(popover).toHaveURL(/mode=popover/);
    await expect.poll(desktopApp).toBe(true);
    const attention = popover.locator("section").filter({ has: popover.getByRole("heading", { name: "待关注 (2)" }) });
    await expect(attention.locator(".tray-popover__row-title")).toHaveCount(2);
    await expect(attention).toContainText("Review project changes");
    await expect(attention).toContainText("Build Docker image");
    await expect(attention.getByText("同一目录有 2 个会话在运行", { exact: true })).toHaveCount(2);
    await expect(attention.getByText(/确认是否会改同一批文件/)).toHaveCount(2);
    await expect(attention.getByRole("button", { name: "跳转", exact: true })).toHaveCount(2);

    const header = popover.getByRole("banner");
    const footer = popover.getByRole("contentinfo");
    await expect(header.getByRole("button")).toHaveText(["打开工作台"]);
    await expect(footer.getByRole("button")).toHaveText(["工作回顾", "用量分析", "设置"]);

    // The mock service publishes an available version while the popover is open.
    await workspace.evaluate(() => window.codepal.checkForUpdates());
    await expect(header.getByRole("button")).toHaveText(["更新 2.0.0", "打开工作台"]);
    await header.getByRole("button", { name: "更新 2.0.0", exact: true }).click();
    await header.getByRole("button", { name: "重启更新", exact: true }).click();
    await expect.poll(() => popover.evaluate(async () => (await window.codepal.getUpdateState()).currentVersion)).toBe("2.0.0");
    await expect(header.getByRole("button")).toHaveText(["打开工作台"]);
    await expect(footer.getByRole("button")).toHaveCount(3);

    await sendStatusChange({
      type: "status_change", sessionId: "review", task: "Review project changes", tool: "codex",
      status: "completed", timestamp: Date.now(), meta: { workspacePath: "/demo/hourwing" },
    }, codepal.ipcTarget);
    await expect(attention).toHaveCount(0);
    await expect(popover.locator(".tray-popover__counts")).toHaveText("2 运行中");

    const nativeWorkspace = await codepal.app.browserWindow(workspace);
    expect(await nativeWorkspace.evaluate((win) => win.isFullScreenable())).toBe(false);
    await popover.getByRole("button", { name: /Continue study plan/ }).click();
    const selectedRow = workspace.locator(".session-row").filter({ hasText: "Continue study plan" });
    await expect(selectedRow.locator(".session-row__details")).toBeVisible();
    await nativeWorkspace.evaluate((win) => win.maximize());
    await expect.poll(() => codepal!.app.evaluate(({ BrowserWindow, screen }) => {
      const win = BrowserWindow.getAllWindows().find((window) => !window.webContents.getURL().includes("mode=popover"))!;
      const bounds = win.getBounds();
      const { workArea } = screen.getDisplayMatching(bounds);
      return win.isVisible() && win.isMaximized() && !win.isFullScreen() && bounds.y >= workArea.y;
    })).toBe(true);
  } finally {
    await codepal?.close();
    await collector.close();
  }
});
