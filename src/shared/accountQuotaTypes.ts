export type AccountQuotaProvider = "codex" | "cursor" | "antigravity";

export interface AccountQuotaWindow {
  id: string;
  label: string;
  remainingPercent: number;
  resetAt?: number; // Unix milliseconds
}

export interface AccountQuotaReading {
  status: "ready" | "install" | "upgrade" | "sign-in" | "unavailable" | "official-dashboard" | "cursor-auth-required";
  windows: AccountQuotaWindow[];
  checkedAt?: number;
}

export type AccountQuotaOverview = Record<AccountQuotaProvider, AccountQuotaReading>;

export const ACCOUNT_QUOTA_PROVIDERS = ["codex", "cursor", "antigravity"] as const;
export const MAX_QUOTA_MENU_ITEMS = 4;

export type QuotaMenuColumn = { top?: string; bottom?: string; center?: string };
export type QuotaMenuGroup = { provider: AccountQuotaProvider; columns: QuotaMenuColumn[] };
export const QUOTA_PROVIDER_NAMES = { codex: "Codex", cursor: "Cursor", antigravity: "Antigravity" } as const;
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
    if (!provider || !ACCOUNT_QUOTA_PROVIDERS.includes(provider) || typeof windowId !== "string"
        || !/^[\w.:-]{1,96}$/.test(windowId) || typeof label !== "string"
        || output.some((row) => row.provider === provider && row.windowId === windowId)) continue;
    const safeLabel = Array.from(label.slice(0, 280))
      .filter((character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127)
      .join("").slice(0, 140);
    output.push({ provider, windowId, label: safeLabel });
    if (output.length === MAX_QUOTA_MENU_ITEMS) break;
  }
  return output;
}
