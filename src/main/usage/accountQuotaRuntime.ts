import { ipcMain, shell } from "electron";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  ACCOUNT_QUOTA_PROVIDERS, DEFAULT_QUOTA_REFRESH_MINUTES, isQuotaRefreshInterval, normalizeQuotaMenuItems,
  QUOTA_SAMPLE_RETENTION_MS, quotaSamplesFromReading,
} from "../../shared/accountQuotaTypes";
import type {
  AccountQuotaAlert,
  AccountQuotaHistory, AccountQuotaMenuItem, AccountQuotaOverview, AccountQuotaProvider, AccountQuotaReading, AccountQuotaSample,
} from "../../shared/accountQuotaTypes";
import { readAntigravityQuota, readCodexQuota, readCursorQuota, type CursorQuotaResult } from "./accountQuotaCli";
import { formatQuotaMenu } from "./accountQuotaMenu";

const cursorDashboard = "https://cursor.com/dashboard/usage";
const quotaHistoryLimit = 60 * 60_000;
const transientRetryDelayMs = 60_000;

type CachedQuota = { data: AccountQuotaReading; receivedAt: number; accountKey?: string; historyUntil?: number };

function quotaHistoryUntil(reading: AccountQuotaReading) {
  if (reading.checkedAt === undefined) return 0;
  const checked = new Date(reading.checkedAt);
  let until = reading.checkedAt + quotaHistoryLimit;
  for (const row of reading.windows) {
    if (row.resetAt !== undefined && row.resetAt > reading.checkedAt) {
      until = Math.min(until, row.resetAt);
    }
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
  readClaudeQuota?: () => Promise<AccountQuotaReading> | AccountQuotaReading;
  onQuotaAlert?: (alert: AccountQuotaAlert) => void;
  history?: {
    record: (samples: AccountQuotaSample[]) => void;
    read: (startMs: number, endMs: number) => AccountQuotaHistory;
  };
}) {
  const timers: Partial<Record<AccountQuotaProvider, ReturnType<typeof setTimeout>>> = {};
  const expiryTimers: Partial<Record<AccountQuotaProvider, ReturnType<typeof setTimeout>>> = {};
  let menuStarted = false;
  const cached: Partial<Record<AccountQuotaProvider, CachedQuota>> = {};
  const pending: Partial<Record<AccountQuotaProvider, Promise<AccountQuotaReading>>> = {};
  const lastWindowPercent = new Map<string, number>();
  const alertedCycleLow = new Set<string>();
  let selections: AccountQuotaMenuItem[] = [];
  let refreshMinutes = DEFAULT_QUOTA_REFRESH_MINUTES;
  const cursorWorkspace = join(dirname(options.preferencesPath), "cursor-quota-workspace");
  const cursorController = new AbortController();
  function savePreferences(pins: AccountQuotaMenuItem[], minutes = refreshMinutes) {
    const temporary = `${options.preferencesPath}.tmp`;
    writeFileSync(temporary, JSON.stringify({ pins, ...(minutes !== DEFAULT_QUOTA_REFRESH_MINUTES && { refreshMinutes: minutes }) }), { mode: 0o600 });
    renameSync(temporary, options.preferencesPath);
  }

  try {
    const saved = JSON.parse(readFileSync(options.preferencesPath, "utf8"));
    selections = normalizeQuotaMenuItems(Array.isArray(saved) ? saved : saved.pins);
    // v1.3.22 per-provider settings have no common value; keep the pins and use the unified default.
    if (isQuotaRefreshInterval(saved?.refreshMinutes)) refreshMinutes = saved.refreshMinutes;
    if (saved && Object.hasOwn(saved, "cursorAllowed")) {
      if (saved.cursorAllowed === false) selections = selections.filter((item) => item.provider !== "cursor");
      savePreferences(selections);
    }
  } catch { /* no stored pins */ }

  const readers: Record<AccountQuotaProvider, () => Promise<CursorQuotaResult>> = {
    codex: readCodexQuota,
    antigravity: readAntigravityQuota,
    cursor: () => readCursorQuota(cursorWorkspace, cursorController.signal),
    claude: async () => (options.readClaudeQuota ? await options.readClaudeQuota() : { status: "unavailable", windows: [] }),
  };

  function checkQuotaAlerts(provider: AccountQuotaProvider, reading: AccountQuotaReading) {
    if (reading.status !== "ready" || !options.onQuotaAlert) return;
    const now = Date.now();
    for (const row of reading.windows) {
      if (!Number.isFinite(row.remainingPercent)) continue;
      if (row.resetAt !== undefined && row.resetAt <= now) continue;
      const key = `${provider}:${row.id}`;
      const prev = lastWindowPercent.get(key);
      const curr = Math.min(100, Math.max(0, row.remainingPercent));
      lastWindowPercent.set(key, curr);
      if (prev === undefined) continue;

      if (prev >= 20 && curr < 20 && !alertedCycleLow.has(key)) {
        alertedCycleLow.add(key);
        options.onQuotaAlert({
          kind: "low",
          provider,
          windowId: row.id,
          label: row.label,
          remainingPercent: curr,
          resetAt: row.resetAt,
        });
      } else if (prev < 50 && curr >= 95) {
        alertedCycleLow.delete(key);
        options.onQuotaAlert({
          kind: "reset",
          provider,
          windowId: row.id,
          label: row.label,
          remainingPercent: curr,
          resetAt: row.resetAt,
        });
      } else if (curr >= 30) {
        alertedCycleLow.delete(key);
      }
    }
  }

  function recordSamples(provider: AccountQuotaProvider, data: AccountQuotaReading, receivedAt: number) {
    try {
      const samples = quotaSamplesFromReading(provider, data, receivedAt);
      if (samples.length > 0) options.history?.record(samples);
    } catch (error) {
      console.warn("[CodePal Quota] could not record quota trend:", error instanceof Error ? error.message : String(error));
    }
  }

  function menuDisplay() {
    const readings = Object.fromEntries(ACCOUNT_QUOTA_PROVIDERS.map((provider) => [provider, visibleReading(cached[provider])]));
    return formatQuotaMenu(selections, readings, Date.now(), options.locale());
  }

  function publishMenu() {
    if (menuStarted) options.onMenuQuotaChange(menuDisplay());
  }

  function refreshMs() {
    return refreshMinutes * 60_000;
  }

  async function getReading(provider: AccountQuotaProvider, maxAge: number) {
    if (pending[provider]) return pending[provider];
    const previous = cached[provider];
    const cursorAge = previous?.data.status === "ready" ? refreshMs() : Math.min(maxAge, 60_000);
    const cacheAge =
      provider === "cursor"
        ? cursorAge
        : provider === "claude" && previous?.data.status !== "ready"
          ? 0
          : maxAge;
    if (previous && Date.now() - previous.receivedAt < cacheAge) return visibleReading(previous)!;
    const task = readers[provider]()
      .catch((): CursorQuotaResult => ({ status: "unavailable", windows: [] }))
      .then(({ accountKey, ...reading }) => {
        const receivedAt = Date.now();
        let data: AccountQuotaReading = reading;
        let historyUntil: number | undefined;
        const canFallbackToPrevious =
          reading.status === "unavailable" &&
          (previous?.data.status === "ready" || previous?.data.status === "stale") &&
          receivedAt < (previous.historyUntil ?? 0);

        if (provider === "cursor") {
          if (reading.status === "ready" && accountKey) {
            historyUntil = quotaHistoryUntil(reading);
          } else if (accountKey && previous?.accountKey === accountKey && canFallbackToPrevious) {
            data = { ...previous.data, status: "stale", staleUntil: previous.historyUntil };
            historyUntil = previous.historyUntil;
          }
        } else if (provider === "antigravity" || provider === "codex") {
          if (reading.status === "ready") {
            historyUntil = quotaHistoryUntil({
              ...reading,
              checkedAt: reading.checkedAt ?? receivedAt,
            });
          } else if (canFallbackToPrevious) {
            data = { ...previous.data, status: "stale", staleUntil: previous.historyUntil };
            historyUntil = previous.historyUntil;
          }
        }
        cached[provider] = { data, receivedAt, accountKey, historyUntil };
        recordSamples(provider, data, receivedAt);
        checkQuotaAlerts(provider, data);
        clearTimeout(expiryTimers[provider]);
        delete expiryTimers[provider];
        if (menuStarted && data.staleUntil !== undefined) {
          expiryTimers[provider] = setTimeout(publishMenu, Math.max(0, data.staleUntil - receivedAt));
          expiryTimers[provider]?.unref();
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
    const interval = refreshMs();
    const previous = cached[provider];
    const effectiveInterval =
      previous && (previous.data.status === "stale" || previous.data.status === "unavailable")
        ? Math.min(interval, transientRetryDelayMs)
        : interval;
    // Measure from the last completed read, including manual refreshes, not from when settings were changed.
    const delay = previous ? previous.receivedAt + effectiveInterval - Date.now() : 0;
    if (delay <= 0) {
      void getReading(provider, effectiveInterval);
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
  ipcMain.handle("codepal:get-account-quota-history", (_event, startMs: unknown, endMs: unknown): AccountQuotaHistory => {
    if (typeof startMs !== "number" || typeof endMs !== "number" || !Number.isFinite(startMs) || !Number.isFinite(endMs)
        || endMs < startMs || endMs - startMs > QUOTA_SAMPLE_RETENTION_MS + 86_400_000) {
      throw new Error("Invalid quota history range");
    }
    return options.history?.read(startMs, endMs) ?? { enabled: false, samples: [] };
  });
  ipcMain.handle("codepal:get-quota-menu-pins", () => selections);
  ipcMain.handle("codepal:set-quota-menu-pins", (_event, value: unknown) => {
    const next = normalizeQuotaMenuItems(value);
    savePreferences(next);
    selections = next;
    scheduleMenu();
    return selections;
  });

  ipcMain.handle("codepal:get-quota-refresh-interval", () => refreshMinutes);
  ipcMain.handle("codepal:set-quota-refresh-interval", (_event, minutes: unknown) => {
    if (!isQuotaRefreshInterval(minutes)) throw new Error("Invalid quota refresh interval");
    savePreferences(selections, minutes);
    refreshMinutes = minutes;
    scheduleMenu();
    return refreshMinutes;
  });

  ipcMain.handle("codepal:open-cursor-usage-dashboard", () => shell.openExternal(cursorDashboard));

  ipcMain.handle("codepal:open-antigravity-cli-docs", () =>
    shell.openExternal("https://antigravity.google/docs/cli-getting-started"));

  return {
    startMenu() { menuStarted = true; scheduleMenu(); },
    stopMenu() {
      menuStarted = false;
      scheduleMenu();
      for (const provider of ACCOUNT_QUOTA_PROVIDERS) {
        clearTimeout(expiryTimers[provider]);
        delete expiryTimers[provider];
      }
      cursorController.abort();
    },
    ingestExternalReading(provider: AccountQuotaProvider, reading: AccountQuotaReading) {
      const receivedAt = reading.checkedAt ?? Date.now();
      cached[provider] = { data: reading, receivedAt };
      recordSamples(provider, reading, receivedAt);
      checkQuotaAlerts(provider, reading);
      publishMenu();
    },
    getLatestReadings(): Partial<AccountQuotaOverview> {
      return Object.fromEntries(
        ACCOUNT_QUOTA_PROVIDERS.map((provider) => [provider, visibleReading(cached[provider])]),
      ) as Partial<AccountQuotaOverview>;
    },
  };
}
