import { ipcMain, net, shell } from "electron";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { ACCOUNT_QUOTA_PROVIDERS, normalizeQuotaMenuItems } from "../../shared/accountQuotaTypes";
import type { AccountQuotaMenuItem, AccountQuotaOverview, AccountQuotaProvider, AccountQuotaReading } from "../../shared/accountQuotaTypes";
import { readAntigravityQuota, readCodexQuota } from "./accountQuotaCli";
import { createCursorDirectQuotaReader } from "./cursorDirectQuota";
import { formatQuotaMenu } from "./accountQuotaMenu";

const cursorDashboard = "https://cursor.com/dashboard/usage";
const refreshInterval = 5 * 60_000;

export function registerAccountQuotaIpc(options: {
  preferencesPath: string;
  locale: () => "zh-CN" | "en";
  onMenuQuotaChange: (display: ReturnType<typeof formatQuotaMenu>) => void;
}) {
  let timer: ReturnType<typeof setInterval> | undefined;
  let menuStarted = false;
  const cached: Partial<Record<AccountQuotaProvider, { data: AccountQuotaReading; receivedAt: number }>> = {};
  const pending: Partial<Record<AccountQuotaProvider, Promise<AccountQuotaReading>>> = {};
  let selections: AccountQuotaMenuItem[] = [];
  let cursorAllowed = false;
  let cursorAbort = new AbortController();
  const cursorReader = createCursorDirectQuotaReader({ fetchImpl: (input, init) => net.fetch(input, init) });
  try {
    const saved = JSON.parse(readFileSync(options.preferencesPath, "utf8"));
    selections = normalizeQuotaMenuItems(Array.isArray(saved) ? saved : saved.pins);
    cursorAllowed = !Array.isArray(saved) && saved.cursorAllowed === true;
  } catch { /* no stored pins */ }

  function savePreferences(pins: AccountQuotaMenuItem[], allowed: boolean) {
    const temporary = `${options.preferencesPath}.tmp`;
    writeFileSync(temporary, JSON.stringify({ pins, cursorAllowed: allowed }), { mode: 0o600 });
    renameSync(temporary, options.preferencesPath);
  }

  const readers: Record<AccountQuotaProvider, () => Promise<AccountQuotaReading>> = {
    codex: readCodexQuota, antigravity: readAntigravityQuota,
    cursor: async () => cursorAllowed ? cursorReader.read(cursorAbort.signal) : { status: "official-dashboard", windows: [] },
  };

  function menuDisplay() {
    const readings = Object.fromEntries(ACCOUNT_QUOTA_PROVIDERS.map((provider) => [provider, cached[provider]?.data]));
    return formatQuotaMenu(selections, readings, Date.now(), options.locale());
  }

  function publishMenu() {
    if (menuStarted) options.onMenuQuotaChange(menuDisplay());
  }

  async function getReading(provider: AccountQuotaProvider, maxAge: number) {
    if (provider === "cursor" && !cursorAllowed) return { status: "official-dashboard", windows: [] } as AccountQuotaReading;
    if (pending[provider]) return pending[provider];
    const previous = cached[provider];
    if (previous && Date.now() - previous.receivedAt < maxAge) return previous.data;
    const generation = cursorAbort;
    const task = readers[provider]()
      .catch((): AccountQuotaReading => ({ status: "unavailable", windows: [] }))
      .then((data) => {
        if (provider !== "cursor" || (cursorAllowed && generation === cursorAbort)) {
          cached[provider] = { data, receivedAt: Date.now() };
          publishMenu();
        }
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
  ipcMain.handle("codepal:get-quota-menu-display", menuDisplay);
  ipcMain.handle("codepal:get-quota-menu-pins", () => selections);
  ipcMain.handle("codepal:set-quota-menu-pins", (_event, value: unknown) => {
    const next = normalizeQuotaMenuItems(value);
    savePreferences(next, cursorAllowed);
    selections = next;
    scheduleMenu();
    return selections;
  });

  ipcMain.handle("codepal:get-cursor-quota-access", () => cursorAllowed);
  ipcMain.handle("codepal:set-cursor-quota-access", (_event, value: unknown) => {
    if (typeof value !== "boolean") return cursorAllowed;
    savePreferences(selections, value);
    if (cursorAllowed !== value) {
      cursorAbort.abort();
      cursorAbort = new AbortController();
    }
    cursorAllowed = value;
    delete cached.cursor;
    cursorReader.allowRetry();
    publishMenu();
    return cursorAllowed;
  });

  ipcMain.handle("codepal:open-cursor-usage-dashboard", () => shell.openExternal(cursorDashboard));

  ipcMain.handle("codepal:open-antigravity-cli-docs", () =>
    shell.openExternal("https://antigravity.google/docs/cli-getting-started"));

  return {
    startMenu() { menuStarted = true; scheduleMenu(); },
    stopMenu() { menuStarted = false; scheduleMenu(); },
  };
}
