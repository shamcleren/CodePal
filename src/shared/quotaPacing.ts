import type {
  AccountQuotaOverview,
  AccountQuotaProvider,
  AccountQuotaSample,
  AccountQuotaWindow,
} from "./accountQuotaTypes";

export type QuotaPacingStatus = "depleted" | "critical" | "fast" | "safe" | "steady" | "unknown";

export type QuotaWindowPacing = {
  provider: AccountQuotaProvider;
  windowId: string;
  remainingPercent: number;
  /** Estimated burn velocity in percentage points per hour (null when not burning / insufficient samples). */
  burnPerHour: number | null;
  /** Maximum sustainable burn rate (%/h) to last until reset. */
  safeBurnPerHour: number | null;
  /** Ratio of current burn rate to sustainable burn rate (>1 means burning faster than reset allows). */
  paceMultiple: number | null;
  /** Projected milliseconds until 0% at current burn velocity. */
  projectedExhaustionMs: number | null;
  /** Milliseconds until the window resets (when resetAt is in the future). */
  timeToResetMs: number | null;
  /** Milliseconds by which exhaustion arrives earlier than reset (when willExhaustBeforeReset is true). */
  shortfallMs: number | null;
  /** Projected remaining percentage at reset time (negative means projected shortfall/overage). */
  projectedRemainingAtReset: number | null;
  /** Positive percentage points needed beyond remaining allowance to survive until reset at current rate. */
  projectedOveragePercent: number | null;
  /** True when projected exhaustion arrives meaningfully before reset. */
  willExhaustBeforeReset: boolean;
  status: QuotaPacingStatus;
  sampleCount: number;
};

export type QuotaWindowAlert = {
  provider: AccountQuotaProvider;
  windowId: string;
  label: string;
  pacing: QuotaWindowPacing;
};

export type ProviderHeadroomRank = {
  provider: AccountQuotaProvider;
  headroomPercent: number;
  tightestWindowId: string;
  tightestLabel: string;
  worstStatus: QuotaPacingStatus;
  score: number;
};

export type QuotaHeadroomRecommendation = {
  healthiest: ProviderHeadroomRank | null;
  pressured: ProviderHeadroomRank[];
  ranked: ProviderHeadroomRank[];
  atRiskWindows: QuotaWindowAlert[];
  depletedWindows: QuotaWindowAlert[];
};

const HOUR_MS = 60 * 60_000;
const MIN_ELAPSED_MS = 5 * 60_000;
const RESET_JUMP_PERCENT = 15;
const RESET_TIME_SHIFT_MS = 10 * 60_000;
const RECENT_LOOKBACK_MS = 4 * HOUR_MS;
const CRITICAL_REMAINING_PERCENT = 15;
const CRITICAL_TTE_MS = 45 * 60_000;

/**
 * Extracts samples belonging to the active cycle (after the most recent quota reset jump).
 */
export function selectCurrentCycleSamples(
  samples: AccountQuotaSample[],
  provider: AccountQuotaProvider,
  windowId: string,
  now: number,
): AccountQuotaSample[] {
  const matching = samples
    .filter(
      (sample) =>
        sample.provider === provider &&
        sample.windowId === windowId &&
        sample.sampledAt <= now &&
        Number.isFinite(sample.remainingPercent),
    )
    .sort((a, b) => a.sampledAt - b.sampledAt);

  if (matching.length <= 1) return matching;

  let cycleStart = 0;
  for (let i = 1; i < matching.length; i += 1) {
    const prev = matching[i - 1];
    const curr = matching[i];
    const jumpedUp = curr.remainingPercent - prev.remainingPercent >= RESET_JUMP_PERCENT;
    const resetShifted =
      prev.resetAt !== undefined &&
      curr.resetAt !== undefined &&
      curr.resetAt - prev.resetAt > RESET_TIME_SHIFT_MS;
    if (jumpedUp || resetShifted) {
      cycleStart = i;
    }
  }

  return matching.slice(cycleStart);
}

/**
 * Computes deterministic burn velocity and Time-to-Exhaustion (TTE) vs Reset Countdown
 * strictly from local SQLite quota samples.
 */
export function computeWindowPacing(
  provider: AccountQuotaProvider,
  window: AccountQuotaWindow,
  samples: AccountQuotaSample[],
  now = Date.now(),
): QuotaWindowPacing {
  const remainingPercent = Math.min(100, Math.max(0, window.remainingPercent));
  const timeToResetMs =
    window.resetAt !== undefined && window.resetAt > now ? window.resetAt - now : null;

  if (remainingPercent <= 0) {
    return {
      provider,
      windowId: window.id,
      remainingPercent: 0,
      burnPerHour: null,
      safeBurnPerHour: timeToResetMs !== null && timeToResetMs > 0 ? 0 : null,
      paceMultiple: null,
      projectedExhaustionMs: 0,
      timeToResetMs,
      shortfallMs: timeToResetMs,
      projectedRemainingAtReset: 0,
      projectedOveragePercent: null,
      willExhaustBeforeReset: true,
      status: "depleted",
      sampleCount: 0,
    };
  }

  const cycle = selectCurrentCycleSamples(samples, provider, window.id, now);
  // Prefer samples within the recent active window so idle hours from yesterday do not dilute active burn rate.
  const recentCutoff = now - RECENT_LOOKBACK_MS;
  const recent = cycle.filter((sample) => sample.sampledAt >= recentCutoff);
  const series = recent.length >= 2 ? recent : cycle;

  let burnPerHour: number | null = null;
  if (series.length >= 2) {
    const first = series[0];
    const last = series[series.length - 1];
    const elapsedMs = last.sampledAt - first.sampledAt;
    const drop = first.remainingPercent - Math.min(last.remainingPercent, remainingPercent);
    if (elapsedMs >= MIN_ELAPSED_MS && drop >= 0.5) {
      burnPerHour = (drop / elapsedMs) * HOUR_MS;
    }
  }

  const projectedExhaustionMs =
    burnPerHour !== null && burnPerHour > 0
      ? (remainingPercent / burnPerHour) * HOUR_MS
      : null;

  const safeBurnPerHour =
    timeToResetMs !== null && timeToResetMs > 0
      ? remainingPercent / (timeToResetMs / HOUR_MS)
      : null;

  const paceMultiple =
    burnPerHour !== null && safeBurnPerHour !== null && safeBurnPerHour > 0
      ? burnPerHour / safeBurnPerHour
      : null;

  const projectedRemainingAtReset =
    burnPerHour !== null && timeToResetMs !== null
      ? remainingPercent - burnPerHour * (timeToResetMs / HOUR_MS)
      : null;

  const projectedOveragePercent =
    projectedRemainingAtReset !== null && projectedRemainingAtReset < 0
      ? Math.abs(projectedRemainingAtReset)
      : null;

  const willExhaustBeforeReset =
    projectedExhaustionMs !== null &&
    timeToResetMs !== null &&
    projectedExhaustionMs < timeToResetMs * 0.92;

  const shortfallMs =
    willExhaustBeforeReset && timeToResetMs !== null && projectedExhaustionMs !== null
      ? Math.max(0, timeToResetMs - projectedExhaustionMs)
      : null;

  let status: QuotaPacingStatus;
  if (
    remainingPercent < CRITICAL_REMAINING_PERCENT ||
    (projectedExhaustionMs !== null &&
      projectedExhaustionMs <= CRITICAL_TTE_MS &&
      (timeToResetMs === null || projectedExhaustionMs < timeToResetMs))
  ) {
    status = "critical";
  } else if (willExhaustBeforeReset) {
    status = "fast";
  } else if (burnPerHour !== null) {
    status = "safe";
  } else if (series.length >= 2) {
    status = "steady";
  } else {
    status = "unknown";
  }

  return {
    provider,
    windowId: window.id,
    remainingPercent,
    burnPerHour,
    safeBurnPerHour,
    paceMultiple,
    projectedExhaustionMs,
    timeToResetMs,
    shortfallMs,
    projectedRemainingAtReset,
    projectedOveragePercent,
    willExhaustBeforeReset,
    status,
    sampleCount: series.length,
  };
}

const STATUS_SEVERITY: Record<QuotaPacingStatus, number> = {
  depleted: 5,
  critical: 4,
  fast: 3,
  safe: 1,
  steady: 0,
  unknown: 0,
};

const STATUS_SCORE_PENALTY: Record<QuotaPacingStatus, number> = {
  depleted: 100,
  critical: 35,
  fast: 15,
  safe: 0,
  steady: 0,
  unknown: 0,
};

/**
 * Ranks available quota providers by effective headroom so multi-agent developers can quickly
 * see which pool has the most runway and which pools are under pressure.
 */
export function recommendQuotaProvider(
  overview: Partial<AccountQuotaOverview>,
  pacings: ReadonlyMap<string, QuotaWindowPacing>,
  now = Date.now(),
): QuotaHeadroomRecommendation {
  const ranked: ProviderHeadroomRank[] = [];
  const atRiskWindows: QuotaWindowAlert[] = [];
  const depletedWindows: QuotaWindowAlert[] = [];

  for (const [providerKey, reading] of Object.entries(overview)) {
    const provider = providerKey as AccountQuotaProvider;
    if (!reading || (reading.status !== "ready" && reading.status !== "stale")) continue;
    const activeWindows = reading.windows.filter(
      (row) => row.resetAt === undefined || row.resetAt > now,
    );
    if (activeWindows.length === 0) continue;

    let tightest = activeWindows[0];
    let worstStatus: QuotaPacingStatus = "unknown";
    for (const row of activeWindows) {
      if (row.remainingPercent < tightest.remainingPercent) {
        tightest = row;
      }
      const pacing = pacings.get(`${provider}:${row.id}`);
      const status = pacing?.status ?? (row.remainingPercent <= 0 ? "depleted" : row.remainingPercent < CRITICAL_REMAINING_PERCENT ? "critical" : "unknown");
      if (STATUS_SEVERITY[status] > STATUS_SEVERITY[worstStatus]) {
        worstStatus = status;
      }
      if (pacing) {
        if (pacing.status === "depleted") {
          depletedWindows.push({ provider, windowId: row.id, label: row.label, pacing });
        } else if (pacing.willExhaustBeforeReset || pacing.status === "critical") {
          atRiskWindows.push({ provider, windowId: row.id, label: row.label, pacing });
        }
      }
    }

    const headroomPercent = Math.min(100, Math.max(0, tightest.remainingPercent));
    const score = Math.max(0, headroomPercent - STATUS_SCORE_PENALTY[worstStatus]);
    ranked.push({
      provider,
      headroomPercent,
      tightestWindowId: tightest.id,
      tightestLabel: tightest.label,
      worstStatus,
      score,
    });
  }

  ranked.sort((a, b) => b.score - a.score || b.headroomPercent - a.headroomPercent);
  atRiskWindows.sort(
    (a, b) =>
      (a.pacing.projectedExhaustionMs ?? Infinity) - (b.pacing.projectedExhaustionMs ?? Infinity) ||
      a.pacing.remainingPercent - b.pacing.remainingPercent,
  );
  const healthiest = ranked.length > 0 && ranked[0].headroomPercent > 0 ? ranked[0] : null;
  const pressured = ranked.filter(
    (entry) =>
      entry.worstStatus === "depleted" ||
      entry.worstStatus === "critical" ||
      entry.worstStatus === "fast",
  );

  return { healthiest, pressured, ranked, atRiskWindows, depletedWindows };
}

export function formatShortDuration(ms: number, zh: boolean): string {
  const totalMinutes = Math.max(1, Math.round(ms / 60_000));
  if (totalMinutes < 60) {
    return zh ? `${totalMinutes} 分钟` : `${totalMinutes}m`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    if (remHours === 0) return zh ? `${days} 天` : `${days}d`;
    return zh ? `${days} 天 ${remHours} 小时` : `${days}d ${remHours}h`;
  }
  if (minutes === 0) {
    return zh ? `${hours} 小时` : `${hours}h`;
  }
  return zh ? `${hours} 小时 ${minutes} 分` : `${hours}h ${minutes}m`;
}
