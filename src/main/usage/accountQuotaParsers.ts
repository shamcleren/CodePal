import type { AccountQuotaWindow } from "../../shared/accountQuotaTypes";

export function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function percent(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
}

function dateMillis(value: unknown): number | undefined {
  if (typeof value !== "string") return;
  const date = Date.parse(value);
  return Number.isFinite(date) ? date : undefined;
}

export function parseAntigravityQuota(value: unknown): AccountQuotaWindow[] {
  const result = record(value);
  const command = record(result.command);
  const { groups } = record(command.data);
  // Do not treat text returned by an agent turn (or any alternate output shape) as quota.
  if (result.status !== "SUCCESS" || result.num_turns !== 0 || command.name !== "usage" || !Array.isArray(groups)) return [];
  const windows = new Map<string, AccountQuotaWindow>();
  for (const entry of groups) {
    const group = record(entry);
    if (typeof group.name !== "string" || !Array.isArray(group.buckets)) continue;
    for (const item of group.buckets) {
      const bucket = record(item);
      const fraction = bucket.remaining_fraction;
      if (bucket.disabled === true || typeof bucket.id !== "string" || typeof fraction !== "number"
          || !Number.isFinite(fraction) || fraction < 0 || fraction > 1) continue;
      const name = typeof bucket.name === "string" ? bucket.name : bucket.id;
      windows.set(bucket.id, {
        id: bucket.id, label: `${group.name} · ${name}`.slice(0, 140),
        remainingPercent: fraction * 100, resetAt: dateMillis(bucket.reset_time),
      });
    }
  }
  return [...windows.values()];
}

export function parseCodexQuota(value: unknown): AccountQuotaWindow[] {
  const result = record(value);
  const defaultLimit = record(result.rateLimits);
  const byId = record(result.rateLimitsByLimitId);
  const pools = Object.keys(byId).length
    ? { [typeof defaultLimit.limitId === "string" ? defaultLimit.limitId : "codex"]: defaultLimit, ...byId }
    : { codex: defaultLimit };
  return Object.entries(pools).flatMap(([poolId, item]) => {
    const pool = record(item);
    const label = typeof pool.limitName === "string" ? pool.limitName : poolId === "codex" ? "Codex" : poolId;
    return (["primary", "secondary"] as const).flatMap((kind) => {
      const window = record(pool[kind]);
      if (!percent(window.usedPercent)) return [];
      const minutes = window.windowDurationMins;
      const duration = minutes === 300 ? "5h" : minutes === 10_080 ? "7d" : typeof minutes === "number" && minutes > 0 ? `${minutes}m` : kind;
      const reset = window.resetsAt;
      return [{
        id: `${poolId}:${kind}`, label: `${label} · ${duration}`,
        remainingPercent: 100 - window.usedPercent,
        resetAt: typeof reset === "number" && Number.isFinite(reset) && reset > 0 && reset < 1e11 ? reset * 1000 : undefined,
      }];
    });
  });
}

export function parseCursorQuota(value: unknown): AccountQuotaWindow[] {
  const payload = record(value);
  const usage = record(payload.individualUsage);
  const plan = record(usage.plan);
  const resetAt = dateMillis(payload.billingCycleEnd);
  const rows: AccountQuotaWindow[] = [];
  // Never count the on-demand spending cap as included subscription allowance.
  const limit = plan.limit;
  const remaining = plan.remaining;
  if (plan.enabled !== false && typeof limit === "number" && Number.isFinite(limit) && limit > 0
      && typeof remaining === "number" && Number.isFinite(remaining) && remaining >= 0 && remaining <= limit) {
    rows.push({ id: "included", label: "Included plan", remainingPercent: remaining / limit * 100, resetAt });
  } else if (plan.enabled !== false && percent(usage.totalPercentUsed)) {
    rows.push({ id: "included", label: "Included plan", remainingPercent: 100 - usage.totalPercentUsed, resetAt });
  }
  for (const [id, key, label] of [
    ["cursor-models", "autoPercentUsed", "Cursor models"],
    ["third-party", "apiPercentUsed", "Other models"],
  ] as const) {
    const usedPercent = usage[key];
    if (plan.enabled !== false && percent(usedPercent)) {
      rows.push({ id, label, remainingPercent: 100 - usedPercent, resetAt });
    }
  }
  return rows;
}
