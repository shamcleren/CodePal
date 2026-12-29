export const ranges = ["today", "24h", "7d", "all"] as const;
export type OwnerRange = typeof ranges[number];
export const hour = 3_600_000;
export function rangeStart(range: OwnerRange, now: number) {
  if (range === "today") return new Date(now).setHours(0, 0, 0, 0);
  return range === "all" ? 0 : now - (range === "24h" ? 24 : 168) * hour;
}

export type Change = { at: number; state: string; note?: string };
export type Usage = {
  at: number; model: string; input: number; output: number; read: number; write: number;
  cost: number; unpriced: boolean;
};
export type Interval = { start: number; end: number };
export type Execution = {
  orcaSessionId?: string;
  turns: Interval[]; sessionId?: string; taskTitle?: string; report?: string;
  id: string; agent: string; model: string; effort: string; start: number; end: number | null;
  exit: string; retry: boolean; note?: string; usage: Usage[]; ambiguous?: boolean;
};
export type OwnerItem = {
  ownerBotId?: string; productKey?: string; mixedProject?: boolean;
  id: string; number: number; title: string; project: string; state: string;
  created: number; closed: number | null; changes: Change[]; runs: Execution[];
  latestNote?: { at: number; text: string };
  question?: string; dependencies: number[]; references: number[];
};
export type OwnerSnapshot = {
  now: number; items: OwnerItem[];
  excludedWithoutUniqueProject?: number;
  excluded?: {noDispatch:number;unknownWorkspace:number;mixed:number};
  warnings: ("items" | "dispatch" | "sessions" | "usage" | "ambiguous")[];
};

export const defaults = {
  dispatches: 8, failures: 2, hours: 4, tokens: 2_000_000, stagnant: 24, cycles: 2,
  spike: 3, premium: "astra, opus, pro",
};
export type Limits = typeof defaults;
export type Signal = Exclude<keyof Limits, "premium">;
export type SortKey = "tokens" | "active" | "elapsed" | "wall" | "dispatches" | "retries" | "failures" | "heat" | "cost";

export function sumTokens(u: Pick<Usage, "input" | "output" | "read" | "write">) { return u.input + u.output + u.read + u.write; }

export function byModel(rows: Usage[]) {
  const grouped = new Map<string, Usage>();
  for (const row of rows) {
    const acc = grouped.get(row.model);
    if (!acc) grouped.set(row.model, { ...row });
    else {
      acc.input += row.input;
      acc.output += row.output;
      acc.read += row.read;
      acc.write += row.write;
      acc.cost += row.cost;
      acc.unpriced ||= row.unpriced;
    }
  }
  return [...grouped.values()].sort((a, b) => sumTokens(b) - sumTokens(a));
}

export function closed(state: string) { return state === "done" || state === "canceled"; }

// Merge overlapping turn markers within a dispatch. Parallel dispatches count independently.
export function activeTime(run: Execution, from: number, now: number) {
  let until = Math.max(run.start, from);
  let active = 0;
  for (const turn of run.turns) {
    const end = Math.min(turn.end, run.end ?? now, now);
    active += Math.max(0, end - Math.max(until, turn.start));
    until = Math.max(until, end);
  }
  return active;
}

export function investment(items: OwnerItem[], from: number, now: number, limits: Limits) {
  const premium = limits.premium.toLowerCase().split(/[,，]/).map(s => s.trim()).filter(Boolean);
  let elapsed = 0, timed = 0;
  let active = 0, first = now, last = 0, dispatches = 0, retries = 0, failures = 0;
  let high = 0, known = 0, covered = 0, executions = 0, heat = 0;
  const usage: Usage[] = [];
  for (const item of items) {
    first = Math.min(first, Math.max(from, item.created));
    last = Math.max(last, item.closed ?? now);
    for (const run of item.runs) {
      const end = run.end ?? now;
      if (end < from || run.start > now) continue;
      const duration = Math.max(0, Math.min(now, end) - Math.max(from, run.start));
      elapsed += duration;
      if (run.turns.length) timed++;
      active += activeTime(run, from, now);
      executions++;
      const rows = run.usage.filter(u => u.at >= from && u.at <= now);
      usage.push(...rows);
      if (rows.length) covered++;
      const model = run.model || run.usage[0]?.model || "";
      const isHigh = premium.some(key => model.toLowerCase().includes(key));
      if (run.start >= from) {
        dispatches++;
        if (run.retry) retries++;
        if (model) known++;
        if (isHigh) high++;
      }
      if (run.exit === "failed" && run.end !== null && run.end <= now) failures++;
      // Sum of weighted minutes = weighted mean duration × execution count.
      if (!rows.length && model) heat += duration / 60_000 * (isHigh ? 2 : 1);
    }
  }
  const models = byModel(usage);
  return {
    active, elapsed, timed, wall: Math.max(0, Math.min(now, last) - first), dispatches, retries, failures,
    known, high, heat, executions, covered, models,
    tokens: models.reduce((n, row) => n + sumTokens(row), 0),
    cost: models.reduce((n, row) => n + row.cost, 0),
    unpriced: models.some(row => row.unpriced),
  };
}
export type Investment = ReturnType<typeof investment>;

export function evaluateItem(item: OwnerItem, from: number, now: number, limits: Limits) {
  const metrics = investment([item], from, now, limits);
  const signals: Signal[] = [];
  const open = !closed(item.state);
  let cycles = 0, advanced = false, started = false, waiting = false;
  let previous = "", lastProgress = item.created;
  for (const { state, at } of item.changes) {
    if (at > now || state === previous) continue;
    if (state === "done" || (state === "working" && !started && previous === "planned")) {
      if (at >= from) advanced = true;
      lastProgress = at;
    }
    if (state === "working") {
      if (waiting && at >= from) cycles++;
      started = true;
      waiting = false;
    } else if (["waiting", "needs_you", "failed"].includes(state)) {
      if (previous === "working") waiting = true;
    } else waiting = false;
    previous = state;
  }
  const since = item.changes.at(-1)?.at ?? item.created;
  const stalled = open && now - since >= limits.stagnant * hour;
  let streak = 0;
  for (const run of item.runs.filter(r => r.end !== null).sort((a, b) => a.end! - b.end!)) {
    streak = run.exit === "failed" ? streak + 1 : 0;
  }
  // Intervention is a current, lifetime check even when a shorter spend window is selected.
  const lifetime = from ? investment([item], 0, now, limits) : metrics;
  let spike = "";
  if (open) {
    // Compare equal rolling hours. Avoid ratios against a missing or tiny baseline.
    const recent = investment([item], now - hour, now, limits);
    const prior = investment([item], now - 2*hour, now - hour - 1, limits);
    const tokenSpike = prior.tokens > 0 && recent.tokens >= limits.tokens / 24 && recent.tokens >= limits.spike * prior.tokens;
    const timeSpike = prior.active > 0 && recent.active >= limits.hours * hour / 24 && recent.active >= limits.spike * prior.active;
    if (tokenSpike || timeSpike) {
      spike = tokenSpike && timeSpike ? "both" : tokenSpike ? "tokens" : "active";
      signals.push("spike");
    }
    if (lifetime.dispatches >= limits.dispatches) signals.push("dispatches");
    if (streak >= limits.failures) signals.push("failures");
    if (lifetime.active >= limits.hours * hour) signals.push("hours");
    if (lifetime.tokens >= limits.tokens) signals.push("tokens");
    if (now - lastProgress >= limits.stagnant * hour) signals.push("stagnant");
    if (cycles >= limits.cycles) signals.push("cycles");
  }
  const oscillating = cycles >= limits.cycles;
  const highSpend = signals.includes("hours") || signals.includes("tokens") || signals.includes("dispatches");
  const stuck = highSpend && (signals.includes("stagnant") || oscillating);
  const afterClose = closed(item.state) && item.closed !== null && item.closed < now
    ? investment([item], Math.max(from, item.closed), now, limits)
    : undefined;
  const continued = Boolean(afterClose && (afterClose.dispatches || afterClose.active || afterClose.tokens));
  return { item, metrics, lifetime, signals, spike, since, lastProgress, stalled, stuck, afterClose, continued, cycles, oscillating, streak,
    advanced: advanced && item.state !== "canceled", decision: item.state === "needs_you" };
}
export type ItemRow = ReturnType<typeof evaluateItem>;

export function blockers(items: OwnerItem[], all: OwnerItem[]) {
  const lookup = new Map(all.map(i => [i.number, i]));
  const groups = new Map<number, { upstream: OwnerItem; blocked: OwnerItem[]; hints: OwnerItem[] }>();
  for (const item of items) {
    if (closed(item.state)) continue;
    for (const number of new Set([...item.dependencies, ...item.references])) {
      const upstream = lookup.get(number);
      if (!upstream || upstream === item || closed(upstream.state)) continue;
      const group = groups.get(number) ?? { upstream, blocked: [], hints: [] };
      if (item.dependencies.includes(number)) group.blocked.push(item);
      else group.hints.push(item);
      groups.set(number, group);
    }
  }
  return [...groups.values()].sort((a,b) => b.blocked.length + b.hints.length - a.blocked.length - a.hints.length);
}

export function inOwnerWindow(item: OwnerItem, from: number, now: number) {
  return item.closed === null || item.closed >= from || item.runs.some(r => (r.end ?? now) >= from)
    || item.changes.some(c => c.at >= from);
}

export function decisionQueues(rows: ItemRow[], all: OwnerItem[]) {
  const pending = rows.filter(row => row.decision).sort((a,b) => a.since - b.since);
  const continued = rows.filter(row => row.continued)
    .sort((a,b) => b.afterClose!.tokens - a.afterClose!.tokens || b.afterClose!.active - a.afterClose!.active);
  const stuck = rows.filter(row => row.stuck)
    .sort((a,b) => b.lifetime.tokens - a.lifetime.tokens || b.lifetime.active - a.lifetime.active);
  const shared = blockers(rows.map(row => row.item), all)
    .filter(group => group.blocked.length + group.hints.length >= 2);
  return { pending, continued, stuck, shared };
}
