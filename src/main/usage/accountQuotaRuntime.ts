import { ipcMain, shell } from "electron";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ACCOUNT_QUOTA_PROVIDERS, DEFAULT_QUOTA_REFRESH_INTERVALS, isQuotaRefreshInterval, normalizeQuotaMenuItems } from "../../shared/accountQuotaTypes";
import type { AccountQuotaMenuItem, AccountQuotaOverview, AccountQuotaProvider, AccountQuotaReading, QuotaRefreshIntervals } from "../../shared/accountQuotaTypes";
import { readAntigravityQuota, readCodexQuota, readCursorQuota, type CursorQuotaResult } from "./accountQuotaCli";
import { formatQuotaMenu } from "./accountQuotaMenu";

const cursorDashboard = "https://cursor.com/dashboard/usage";
const cursorHistoryLimit = 60 * 60_000;

type CachedQuota = { data: AccountQuotaReading; receivedAt: number; accountKey?: string; historyUntil?: number };

function cursorHistoryUntil(reading: AccountQuotaReading) {
  if (reading.checkedAt === undefined) return 0;
  const checked = new Date(reading.checkedAt);
  let until = reading.checkedAt + cursorHistoryLimit;
  for (const row of reading.windows) {
    if (row.resetAt !== undefined) until = Math.min(until, row.resetAt);
    if (!row.resetDay) continue;
    // The CLI supplies a calendar day only. Stop using history at the start of that local day.
    const { month, day } = row.resetDay;
    const nextYear = month < checked.getMonth() + 1 || (month === checked.getMonth() + 1 && day < checked.getDate());
    const reset = new Date(checked.getFullYear() + Number(nextYear), month - 1, day);
    until = Math.min(until, reset.getTime());
  }
  return until;
}

function visibleReading(entry?: CachedQuota): AccountQuotaReading | undefined {
  if (entry?.data.status === "stale" && Date.now() >= (entry.historyUntil ?? 0)) {
    return { status: "unavailable", windows: [] };
  }
  return entry?.data;
}

export function registerAccountQuotaIpc(options: {
  preferencesPath: string;
  locale: () => "zh-CN" | "en";
  onMenuQuotaChange: (display: ReturnType<typeof formatQuotaMenu>) => void;
}) {
  const timers: Partial<Record<AccountQuotaProvider, ReturnType<typeof setTimeout>>> = {};
  let cursorExpiryTimer: ReturnType<typeof setTimeout> | undefined;
  let menuStarted = false;
  const cached: Partial<Record<AccountQuotaProvider, CachedQuota>> = {};
  const pending: Partial<Record<AccountQuotaProvider, Promise<AccountQuotaReading>>> = {};
  let selections: AccountQuotaMenuItem[] = [];
  let refreshIntervals: QuotaRefreshIntervals = { ...DEFAULT_QUOTA_REFRESH_INTERVALS };
  const cursorWorkspace = join(dirname(options.preferencesPath), "cursor-quota-workspace");
  const cursorController = new AbortController();
  function savePreferences(pins: AccountQuotaMenuItem[], intervals = refreshIntervals) {
    const customIntervals = ACCOUNT_QUOTA_PROVIDERS.some((provider) => intervals[provider] !== DEFAULT_QUOTA_REFRESH_INTERVALS[provider]);
    const temporary = `${options.preferencesPath}.tmp`;
    writeFileSync(temporary, JSON.stringify({ pins, ...(customIntervals && { refreshIntervals: intervals }) }), { mode: 0o600 });
    renameSync(temporary, options.preferencesPath);
  }

  try {
    const saved = JSON.parse(readFileSync(options.preferencesPath, "utf8"));
    selections = normalizeQuotaMenuItems(Array.isArray(saved) ? saved : saved.pins);
    for (const provider of ACCOUNT_QUOTA_PROVIDERS) {
      const value: unknown = saved?.refreshIntervals?.[provider];
      if (isQuotaRefreshInterval(provider, value)) refreshIntervals[provider] = value;
    }
    if (saved && Object.hasOwn(saved, "cursorAllowed")) {
      if (saved.cursorAllowed === false) selections = selections.filter((item) => item.provider !== "cursor");
      savePreferences(selections);
    }
  } catch { /* no stored pins */ }

  const readers: Record<AccountQuotaProvider, () => Promise<CursorQuotaResult>> = {
    codex: readCodexQuota, antigravity: readAntigravityQuota,
    cursor: () => readCursorQuota(cursorWorkspace, cursorController.signal),
  };

  function menuDisplay() {
    const readings = Object.fromEntries(ACCOUNT_QUOTA_PROVIDERS.map((provider) => [provider, visibleReading(cached[provider])]));
    return formatQuotaMenu(selections, readings, Date.now(), options.locale());
  }

  function publishMenu() {
    if (menuStarted) options.onMenuQuotaChange(menuDisplay());
  }

  function refreshMs(provider: AccountQuotaProvider) {
    return refreshIntervals[provider] * 60_000;
  }

  async function getReading(provider: AccountQuotaProvider, maxAge: number) {
    if (pending[provider]) return pending[provider];
    const previous = cached[provider];
    const cursorAge = previous?.data.status === "ready" ? refreshMs("cursor") : Math.min(maxAge, 60_000);
    const cacheAge = provider === "cursor" ? cursorAge : maxAge;
    if (previous && Date.now() - previous.receivedAt < cacheAge) return visibleReading(previous)!;
    const task = readers[provider]()
      .catch((): CursorQuotaResult => ({ status: "unavailable", windows: [] }))
      .then(({ accountKey, ...reading }) => {
        const receivedAt = Date.now();
        let data: AccountQuotaReading = reading;
        let historyUntil: number | undefined;
        if (provider === "cursor" && accountKey) {
          if (reading.status === "ready") historyUntil = cursorHistoryUntil(reading);
          else if (reading.status === "unavailable" && previous?.accountKey === accountKey && receivedAt < (previous.historyUntil ?? 0)) {
            data = { ...previous.data, status: "stale", staleUntil: previous.historyUntil };
            historyUntil = previous.historyUntil;
          }
        }
        cached[provider] = { data, receivedAt, accountKey, historyUntil };
        if (provider === "cursor") {
          clearTimeout(cursorExpiryTimer);
          if (menuStarted && data.staleUntil !== undefined) {
            cursorExpiryTimer = setTimeout(publishMenu, Math.max(0, data.staleUntil - receivedAt));
            cursorExpiryTimer.unref();
          }
        }
        publishMenu();
        return data;
      })
      .finally(() => {
        delete pending[provider];
        scheduleProvider(provider);
      });
    pending[provider] = task;
    return task;
  }

  function scheduleProvider(provider: AccountQuotaProvider) {
    clearTimeout(timers[provider]);
    delete timers[provider];
    if (!menuStarted || pending[provider] || !selections.some((pin) => pin.provider === provider)) return;
    const interval = refreshMs(provider);
    const previous = cached[provider];
    // Measure from the last completed read, including manual refreshes, not from when settings were changed.
    const delay = previous ? previous.receivedAt + interval - Date.now() : 0;
    if (delay <= 0) {
      void getReading(provider, interval);
    } else {
      timers[provider] = setTimeout(() => scheduleProvider(provider), delay);
      timers[provider]?.unref();
    }
  }

  function scheduleMenu() {
    publishMenu();
    for (const provider of ACCOUNT_QUOTA_PROVIDERS) scheduleProvider(provider);
  }

  function pageReading(provider: AccountQuotaProvider, refresh: boolean) {
    return getReading(provider, refresh === true ? 10_000 : 60_000);
  }
  ipcMain.handle("codepal:get-account-quota", (_event, provider: AccountQuotaProvider, refresh: boolean) => {
    if (!ACCOUNT_QUOTA_PROVIDERS.includes(provider)) throw new Error("Unknown quota provider");
    return pageReading(provider, refresh);
  });
  ipcMain.handle("codepal:get-account-quotas", async (_event, refresh: boolean) => {
    const values = await Promise.all(ACCOUNT_QUOTA_PROVIDERS.map((provider) => pageReading(provider, refresh)));
    return Object.fromEntries(ACCOUNT_QUOTA_PROVIDERS.map((provider, i) => [provider, values[i]])) as AccountQuotaOverview;
  });
  ipcMain.handle("codepal:get-quota-menu-display", menuDisplay);
  ipcMain.handle("codepal:get-quota-menu-pins", () => selections);
  ipcMain.handle("codepal:set-quota-menu-pins", (_event, value: unknown) => {
    const next = normalizeQuotaMenuItems(value);
    savePreferences(next);
    selections = next;
    scheduleMenu();
    return selections;
  });

  ipcMain.handle("codepal:get-quota-refresh-intervals", () => refreshIntervals);
  ipcMain.handle("codepal:set-quota-refresh-interval", (_event, provider: AccountQuotaProvider, minutes: unknown) => {
    if (!ACCOUNT_QUOTA_PROVIDERS.includes(provider) || !isQuotaRefreshInterval(provider, minutes)) {
      throw new Error("Invalid quota refresh interval");
    }
    const next = { ...refreshIntervals, [provider]: minutes };
    savePreferences(selections, next);
    refreshIntervals = next;
    scheduleProvider(provider);
    return refreshIntervals;
  });

  ipcMain.handle("codepal:open-cursor-usage-dashboard", () => shell.openExternal(cursorDashboard));

  ipcMain.handle("codepal:open-antigravity-cli-docs", () =>
    shell.openExternal("https://antigravity.google/docs/cli-getting-started"));

  return {
    startMenu() { menuStarted = true; scheduleMenu(); },
    stopMenu() { menuStarted = false; scheduleMenu(); clearTimeout(cursorExpiryTimer); cursorController.abort(); },
  };
}
