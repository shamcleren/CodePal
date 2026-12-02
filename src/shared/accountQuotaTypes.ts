export type AccountQuotaProvider = "codex" | "cursor" | "antigravity";

export interface AccountQuotaWindow {
  id: string;
  label: string;
  remainingPercent: number;
  resetAt?: number; // Unix milliseconds
}

export interface AccountQuotaReading {
  status: "ready" | "install" | "upgrade" | "sign-in" | "unavailable";
  windows: AccountQuotaWindow[];
  checkedAt?: number;
}

export type AccountQuotaOverview = Record<AccountQuotaProvider, AccountQuotaReading>;
