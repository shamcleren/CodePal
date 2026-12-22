import type { AccountQuotaReading, AccountQuotaWindow } from "../../shared/accountQuotaTypes";
import type { UsageSnapshot } from "../../shared/usageTypes";

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value * 10) / 10));
}

function normalizeResetMs(resetAt: number | undefined): number | undefined {
  if (typeof resetAt !== "number" || !Number.isFinite(resetAt) || resetAt <= 0) {
    return undefined;
  }
  return resetAt < 1_000_000_000_000 ? Math.round(resetAt * 1000) : Math.round(resetAt);
}

function normalizeClaudeWindowId(key: string, label: string): string {
  const combined = `${key} ${label}`.toLowerCase();
  if (combined.includes("5h") || combined.includes("five") || key === "primary") {
    return "claude:5h";
  }
  if (combined.includes("7d") || combined.includes("seven") || combined.includes("week") || key === "secondary") {
    return "claude:7d";
  }
  const safeKey = key.replace(/[^\w.:-]/g, "_").slice(0, 64) || "quota";
  return `claude:${safeKey}`;
}

function normalizeClaudeWindowLabel(key: string, rawLabel?: string): string {
  const combined = `${key} ${rawLabel ?? ""}`.toLowerCase();
  if (combined.includes("5h") || combined.includes("five") || key === "primary") {
    return "Claude · 5h";
  }
  if (combined.includes("7d") || combined.includes("seven") || combined.includes("week") || key === "secondary") {
    return "Claude · 7d";
  }
  const clean = (rawLabel ?? key).trim();
  if (!clean) return "Claude";
  return /^claude\b/i.test(clean) ? clean : `Claude · ${clean}`;
}

function remainingFromRateLimit(entry: {
  usedPercent?: number;
  remaining?: number;
  limit?: number;
}): number | undefined {
  if (typeof entry.usedPercent === "number" && Number.isFinite(entry.usedPercent)) {
    return clampPercent(100 - entry.usedPercent);
  }
  if (
    typeof entry.remaining === "number" &&
    Number.isFinite(entry.remaining) &&
    typeof entry.limit === "number" &&
    Number.isFinite(entry.limit) &&
    entry.limit > 0
  ) {
    return clampPercent((entry.remaining / entry.limit) * 100);
  }
  return undefined;
}

export type ClaudeAccountQuotaOptions = {
  statusLineReady?: boolean;
};

function emptyClaudeQuotaReading(options?: ClaudeAccountQuotaOptions): AccountQuotaReading {
  return {
    status: options?.statusLineReady ? "awaiting-sync" : "unavailable",
    windows: [],
  };
}

/**
 * Converts a Claude Code statusLine rate_limits UsageSnapshot into the unified AccountQuotaReading model
 * so Claude participates natively in Subscription Quotas, menu bar pins, burn-rate pacing, and trend charts.
 */
export function claudeSnapshotToAccountQuotaReading(
  snapshot: UsageSnapshot | null | undefined,
  options?: ClaudeAccountQuotaOptions,
): AccountQuotaReading {
  if (!snapshot || snapshot.agent !== "claude" || !snapshot.rateLimit) {
    return emptyClaudeQuotaReading(options);
  }

  const rateLimit = snapshot.rateLimit;
  const windows: AccountQuotaWindow[] = [];
  const seenIds = new Set<string>();

  if (Array.isArray(rateLimit.windows) && rateLimit.windows.length > 0) {
    for (const row of rateLimit.windows) {
      const remainingPercent = remainingFromRateLimit(row);
      if (remainingPercent === undefined) continue;
      const baseId = normalizeClaudeWindowId(row.key, row.label || row.windowLabel || "");
      const id = seenIds.has(baseId) ? `${baseId}_${windows.length}` : baseId;
      seenIds.add(id);
      const resetAt = normalizeResetMs(row.resetAt);
      windows.push({
        id,
        label: normalizeClaudeWindowLabel(row.key, row.label || row.windowLabel),
        remainingPercent,
        ...(resetAt !== undefined ? { resetAt } : {}),
      });
    }
  } else {
    const remainingPercent = remainingFromRateLimit(rateLimit);
    if (remainingPercent !== undefined) {
      const key = rateLimit.windowLabel || "primary";
      const resetAt = normalizeResetMs(rateLimit.resetAt);
      windows.push({
        id: normalizeClaudeWindowId(key, rateLimit.windowLabel ?? ""),
        label: normalizeClaudeWindowLabel(key, rateLimit.windowLabel),
        remainingPercent,
        ...(resetAt !== undefined ? { resetAt } : {}),
      });
    }
  }

  if (windows.length === 0) {
    return emptyClaudeQuotaReading(options);
  }

  const plan =
    rateLimit.planType?.trim() ||
    rateLimit.windows?.find((row) => row.planType?.trim())?.planType?.trim() ||
    undefined;

  return {
    status: "ready",
    windows,
    checkedAt: snapshot.updatedAt,
    ...(plan ? { plan } : {}),
  };
}
