import { ipcMain, shell } from "electron";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { ACCOUNT_QUOTA_PROVIDERS, normalizeQuotaMenuItems } from "../../shared/accountQuotaTypes";
import type { AccountQuotaMenuItem, AccountQuotaOverview, AccountQuotaProvider, AccountQuotaReading } from "../../shared/accountQuotaTypes";
import { readAntigravityQuota, readCodexQuota } from "./accountQuotaCli";
import { formatQuotaMenu } from "./accountQuotaMenu";

const cursorDashboard = "https://cursor.com/dashboard/usage";
const refreshInterval = 5 * 60_000;

export function registerAccountQuotaIpc(options: {
  preferencesPath: string;
  onMenuQuotaChange: (title: string, tooltip: string) => void;
}) {
  let timer: ReturnType<typeof setInterval> | undefined;
  let menuStarted = false;
  const cached: Partial<Record<AccountQuotaProvider, { data: AccountQuotaReading; receivedAt: number }>> = {};
  const pending: Partial<Record<AccountQuotaProvider, Promise<AccountQuotaReading>>> = {};
  let selections: AccountQuotaMenuItem[] = [];
  try { selections = normalizeQuotaMenuItems(JSON.parse(readFileSync(options.preferencesPath, "utf8"))); } catch { /* no stored pins */ }

  const readers: Record<AccountQuotaProvider, () => Promise<AccountQuotaReading>> = {
    codex: readCodexQuota, antigravity: readAntigravityQuota,
    // Cursor's publicly documented usage APIs cover team administrators, not personal subscription quota.
    cursor: async () => ({ status: "official-dashboard", windows: [] }),
  };

  function publishMenu() {
    if (!menuStarted) return;
    const readings = Object.fromEntries(ACCOUNT_QUOTA_PROVIDERS.map((provider) => [provider, cached[provider]?.data]));
    const display = formatQuotaMenu(selections, readings, Date.now());
    options.onMenuQuotaChange(display.title, display.tooltip);
  }

  async function getReading(provider: AccountQuotaProvider, maxAge: number) {
    if (pending[provider]) return pending[provider];
    const previous = cached[provider];
    if (previous && Date.now() - previous.receivedAt < maxAge) return previous.data;
    const task = readers[provider]()
      .catch((): AccountQuotaReading => ({ status: "unavailable", windows: [] }))
      .then((data) => {
        cached[provider] = { data, receivedAt: Date.now() };
        publishMenu();
        return data;
      })
      .finally(() => { delete pending[provider]; });
    pending[provider] = task;
    return task;
  }

  function refreshMenu() {
    publishMenu();
    for (const provider of new Set(selections.map((item) => item.provider))) {
      void getReading(provider, refreshInterval - 1_000);
    }
  }

  function scheduleMenu() {
    if (timer) clearInterval(timer);
    timer = undefined;
    if (!menuStarted) return;
    refreshMenu();
    if (selections.length > 0) {
      timer = setInterval(refreshMenu, refreshInterval);
      timer.unref();
    }
  }

  ipcMain.handle("codepal:get-account-quotas", async (_event, refresh: boolean) => {
    const values = await Promise.all(ACCOUNT_QUOTA_PROVIDERS.map((provider) => getReading(provider, refresh === true ? 10_000 : 60_000)));
    return Object.fromEntries(ACCOUNT_QUOTA_PROVIDERS.map((provider, i) => [provider, values[i]])) as AccountQuotaOverview;
  });
  ipcMain.handle("codepal:get-quota-menu-pins", () => selections);
  ipcMain.handle("codepal:set-quota-menu-pins", (_event, value: unknown) => {
    const next = normalizeQuotaMenuItems(value);
    const temporary = `${options.preferencesPath}.tmp`;
    writeFileSync(temporary, JSON.stringify(next), { mode: 0o600 });
    renameSync(temporary, options.preferencesPath);
    selections = next;
    scheduleMenu();
    return selections;
  });

  ipcMain.handle("codepal:open-cursor-usage-dashboard", () => shell.openExternal(cursorDashboard));

  ipcMain.handle("codepal:open-antigravity-cli-docs", () =>
    shell.openExternal("https://antigravity.google/docs/cli-getting-started"));

  return {
    startMenu() { menuStarted = true; scheduleMenu(); },
    stopMenu() { menuStarted = false; scheduleMenu(); },
  };
}
