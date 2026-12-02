import { BrowserWindow, ipcMain, session, shell } from "electron";
import type { AccountQuotaOverview, AccountQuotaReading } from "../../shared/accountQuotaTypes";
import { quotaReading, readAntigravityQuota, readCodexQuota } from "./accountQuotaCli";
import { parseCursorQuota } from "./accountQuotaParsers";

const cursorDashboard = "https://cursor.com/dashboard/usage";
const cursorUsage = "https://cursor.com/api/usage-summary";
const cursorPartition = "persist:codepal-cursor-dashboard";

export function registerAccountQuotaIpc() {
  const cursorSession = session.fromPartition(cursorPartition);
  let cursorWindow: BrowserWindow | null = null;
  let pending: Promise<AccountQuotaOverview> | undefined;
  let cached: { data: AccountQuotaOverview; receivedAt: number } | undefined;

  async function readCursorQuota(): Promise<AccountQuotaReading> {
    try {
      const cookies = await cursorSession.cookies.get({
        url: cursorUsage, name: "WorkosCursorSessionToken",
      });
      if (!cookies.length) return { status: "sign-in", windows: [] };
      // Use only the isolated first-party login. No token import, cross-origin redirect or credential IPC.
      const response = await cursorSession.fetch(cursorUsage, {
        credentials: "include", redirect: "error", cache: "no-store",
        headers: { accept: "application/json" }, signal: AbortSignal.timeout(8_000),
      });
      if (response.status === 401 || response.status === 403) return { status: "sign-in", windows: [] };
      if (response.ok) return quotaReading(parseCursorQuota(await response.json()));
    } catch { /* unavailable, without exposing response text or credentials */ }
    return { status: "unavailable", windows: [] };
  }

  ipcMain.handle("codepal:get-account-quotas", (_event, refresh: boolean) => {
    if (pending) return pending;
    if (cached && Date.now() - cached.receivedAt < (refresh === true ? 10_000 : 60_000)) return cached.data;
    pending = Promise.all([readCodexQuota(), readCursorQuota(), readAntigravityQuota()])
      .then(([codex, cursor, antigravity]) => {
        const data = { codex, cursor, antigravity };
        cached = { data, receivedAt: Date.now() };
        return data;
      })
      .finally(() => { pending = undefined; });
    return pending;
  });

  ipcMain.handle("codepal:open-cursor-quota-login", async () => {
    if (cursorWindow && !cursorWindow.isDestroyed()) {
      cursorWindow.focus();
      return;
    }
    const window = new BrowserWindow({
      width: 960, height: 740, title: "Cursor Usage", autoHideMenuBar: true,
      webPreferences: { partition: cursorPartition, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    cursorWindow = window;
    window.on("closed", () => { cursorWindow = null; cached = undefined; });
    try { await window.loadURL(cursorDashboard); } catch { /* window may have been closed while loading */ }
  });

  ipcMain.handle("codepal:open-antigravity-cli-docs", () =>
    shell.openExternal("https://antigravity.google/docs/cli-getting-started"));
}
