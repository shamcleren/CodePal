export type AccountQuotaProvider = "codex" | "cursor" | "antigravity" | "claude";

export interface AccountQuotaWindow {
  id: string;
  label: string;
  remainingPercent: number;
  resetAt?: number; // Unix milliseconds
  resetDay?: { month: number; day: number }; // A calendar date with no time supplied by the CLI
}

export interface AccountQuotaReading {
  status: "ready" | "stale" | "install" | "upgrade" | "sign-in" | "awaiting-sync" | "unavailable" | "official-dashboard";
  windows: AccountQuotaWindow[];
  checkedAt?: number;
  staleUntil?: number; // Only set when a failed refresh is showing a previous reading.
  plan?: string;
}

export type AccountQuotaOverview = Record<AccountQuotaProvider, AccountQuotaReading>;

export interface AccountQuotaSample {
  provider: AccountQuotaProvider;
  windowId: string;
  label: string;
  remainingPercent: number;
  resetAt?: number;
  sampledAt: number;
}

export interface AccountQuotaHistory {
  enabled: boolean;
  samples: AccountQuotaSample[];
}

export const QUOTA_SAMPLE_RETENTION_MS = 30 * 24 * 60 * 60_000;
export const QUOTA_SAMPLE_MIN_INTERVAL_MS = 15 * 60_000;

/** Only fresh readings become trend samples; stale replays would draw a flat line that never happened. */
export function quotaSamplesFromReading(
  provider: AccountQuotaProvider,
  reading: AccountQuotaReading,
  fallbackTime: number,
): AccountQuotaSample[] {
  if (reading.status !== "ready") return [];
  const sampledAt = reading.checkedAt ?? fallbackTime;
  return reading.windows
    .filter((row) => Number.isFinite(row.remainingPercent))
    .map((row) => ({
      provider,
      windowId: row.id,
      label: row.label,
      remainingPercent: Math.min(100, Math.max(0, row.remainingPercent)),
      ...(row.resetAt !== undefined ? { resetAt: row.resetAt } : {}),
      sampledAt,
    }));
}

export const ACCOUNT_QUOTA_PROVIDERS = ["codex", "cursor", "antigravity", "claude"] as const;
export const MAX_QUOTA_MENU_ITEMS = 12;

export const QUOTA_REFRESH_OPTIONS: readonly number[] = [5, 10, 15, 30, 60];
export const DEFAULT_QUOTA_REFRESH_MINUTES = 5;

export function isQuotaRefreshInterval(value: unknown): value is number {
  return typeof value === "number" && QUOTA_REFRESH_OPTIONS.includes(value);
}

export const CURSOR_QUOTA_LABELS = {
  "cursor-models": "Cursor Models", "other-models": "Other Models", "included-total": "Total", weekly: "Weekly",
} as const;

export function formatQuotaResetDay(date: NonNullable<AccountQuotaWindow["resetDay"]>, locale: string) {
  return new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", timeZone: "UTC" })
    .format(Date.UTC(2000, date.month - 1, date.day));
}

export type QuotaMenuColumn = { top?: string; bottom?: string; center?: string };
export type QuotaMenuGroup = { provider: AccountQuotaProvider; columns: QuotaMenuColumn[]; stale?: boolean };
export const QUOTA_PROVIDER_NAMES = {
  codex: "Codex",
  cursor: "Cursor",
  antigravity: "Antigravity",
  claude: "Claude",
} as const;

export type AccountQuotaAlert = {
  kind: "low" | "reset";
  provider: AccountQuotaProvider;
  windowId: string;
  label: string;
  remainingPercent: number;
  resetAt?: number;
};
export type QuotaDisplayWindow = { id: string; label: string; value: string; resetAt?: number };
export type QuotaMenuDisplay = {
  groups: QuotaMenuGroup[];
  tooltip: string;
  providerDetails: Partial<Record<AccountQuotaProvider, string>>;
  providerWindows: Partial<Record<AccountQuotaProvider, QuotaDisplayWindow[]>>;
};

export interface AccountQuotaMenuItem {
  provider: AccountQuotaProvider;
  windowId: string;
  label: string;
}

export function normalizeQuotaMenuItems(value: unknown): AccountQuotaMenuItem[] {
  if (!Array.isArray(value)) return [];
  const output: AccountQuotaMenuItem[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const { provider, windowId, label } = item as Partial<AccountQuotaMenuItem>;
    if ((provider !== "codex" && provider !== "antigravity" && provider !== "cursor" && provider !== "claude") || typeof windowId !== "string"
        || !/^[\w.:-]{1,96}$/.test(windowId) || typeof label !== "string"
        || output.some((row) => row.provider === provider && row.windowId === windowId)) continue;
    if (provider === "cursor" && !Object.hasOwn(CURSOR_QUOTA_LABELS, windowId)) continue;
    const currentLabel = provider === "cursor" ? CURSOR_QUOTA_LABELS[windowId as keyof typeof CURSOR_QUOTA_LABELS] : label;
    const safeLabel = Array.from(currentLabel.slice(0, 280))
      .filter((character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127)
      .join("").slice(0, 140);
    output.push({ provider, windowId, label: safeLabel });
    if (output.length === MAX_QUOTA_MENU_ITEMS) break;
  }
  return output;
}
