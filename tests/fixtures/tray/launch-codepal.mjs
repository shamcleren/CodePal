import { app, BrowserWindow, ipcMain, Tray } from "electron";
import { setImmediate } from "node:timers";
import { fileURLToPath, URL } from "node:url";

app.setAppPath(fileURLToPath(new URL("../../..", import.meta.url)));

/** @type {import("../../../src/shared/updateTypes").AppUpdateState} */
let update = {
  supported: true,
  phase: "idle",
  currentVersion: "1.4.10",
  availableVersion: null,
  releaseName: null,
  releaseNotes: null,
  releaseDate: null,
  skippedVersion: null,
  downloadPercent: null,
  errorMessage: null,
  lastCheckedAt: null,
};

/** @param {Partial<import("../../../src/shared/updateTypes").AppUpdateState>} patch */
function setUpdate(patch) {
  update = { ...update, ...patch };
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send("codepal:update-state", update);
  }
  return update;
}

const updateHandlers = new Map([
  ["codepal:get-update-state", () => update],
  ["codepal:check-for-updates", () => setUpdate({ phase: "available", availableVersion: "2.0.0" })],
  ["codepal:download-update", () => setUpdate({ phase: "downloaded", downloadPercent: 100 })],
  ["codepal:install-update", () => setUpdate({ phase: "idle", currentVersion: "2.0.0" })],
]);
const handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, listener) => handle(channel, updateHandlers.get(channel) ?? listener);

const setTitle = Tray.prototype.setTitle;
Tray.prototype.setTitle = function (title, options) {
  setTitle.call(this, title, options);
  if (title === " !2 ●3") {
    Tray.prototype.setTitle = setTitle;
    setImmediate(() => this.emit("click", {}, this.getBounds()));
  }
};

await import("../../../out/main/main.js");
