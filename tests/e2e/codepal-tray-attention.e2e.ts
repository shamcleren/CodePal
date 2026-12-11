import { expect, test } from "@playwright/test";
import type { AppUpdateState } from "../../src/shared/updateTypes";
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
      extraEnv: { CODEPAL_E2E_SILENT: "0", CODEPAL_DISABLE_USAGE_BACKFILL: "1" },
    });
    const workspace = await codepal.app.firstWindow();
    await workspace.evaluate(() => window.codepal.updateAppSettings({ locale: "zh-CN" }));
    await expect.poll(() => workspace.evaluate(() => window.codepal.getTraySessions())).not.toBeNull();

    await codepal.app.evaluate(({ BrowserWindow, ipcMain, Tray }) => {
      let update: AppUpdateState = {
        supported: true,
        phase: "idle",
        currentVersion: "1.4.9",
        availableVersion: null,
        releaseName: null,
        releaseNotes: null,
        releaseDate: null,
        skippedVersion: null,
        downloadPercent: null,
        errorMessage: null,
        lastCheckedAt: null,
      };
      const setUpdate = (patch: Partial<AppUpdateState>) => {
        update = { ...update, ...patch };
        for (const win of BrowserWindow.getAllWindows()) win.webContents.send("codepal:update-state", update);
        return update;
      };
      for (const action of ["get-update-state", "check-for-updates", "download-update", "install-update"]) {
        ipcMain.removeHandler(`codepal:${action}`);
      }
      ipcMain.handle("codepal:get-update-state", () => update);
      ipcMain.handle("codepal:check-for-updates", () => setUpdate({ phase: "available", availableVersion: "2.0.0" }));
      ipcMain.handle("codepal:download-update", () => setUpdate({ phase: "downloaded", downloadPercent: 100 }));
      ipcMain.handle("codepal:install-update", () => setUpdate({ phase: "idle", currentVersion: "2.0.0" }));

      const setTitle = Tray.prototype.setTitle;
      Tray.prototype.setTitle = function (this: Electron.Tray, title, options) {
        setTitle.call(this, title, options);
        if (title === " !2 ●3") {
          Tray.prototype.setTitle = setTitle;
          setImmediate(() => this.emit("click", {}, this.getBounds()));
        }
      };
    });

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
    const attention = popover.locator("section").filter({ has: popover.getByRole("heading", { name: "待关注 (2)" }) });
    await expect(attention.locator(".tray-popover__row-title")).toHaveCount(2);
    await expect(attention).toContainText("Review project changes");
    await expect(attention).toContainText("Build Docker image");
    await expect(attention.getByText("同一目录有 2 个会话在运行", { exact: true })).toHaveCount(2);
    await expect(attention.getByText(/确认是否会改同一批文件/)).toHaveCount(2);
    await expect(attention.getByRole("button", { name: "跳转", exact: true })).toHaveCount(2);

    await popover.getByRole("button", { name: "检查更新", exact: true }).click();
    await popover.getByRole("button", { name: "更新 2.0.0", exact: true }).click();
    await popover.getByRole("button", { name: "重启更新", exact: true }).click();
    await expect.poll(() => popover.evaluate(async () => (await window.codepal.getUpdateState()).currentVersion)).toBe("2.0.0");

    await sendStatusChange({
      type: "status_change", sessionId: "review", task: "Review project changes", tool: "codex",
      status: "completed", timestamp: Date.now(), meta: { workspacePath: "/demo/hourwing" },
    }, codepal.ipcTarget);
    await expect(attention).toHaveCount(0);
    await expect(popover.locator(".tray-popover__counts")).toHaveText("2 运行中");
  } finally {
    await codepal?.close();
    await collector.close();
  }
});
