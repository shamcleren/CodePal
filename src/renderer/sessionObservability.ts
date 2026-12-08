import type { SessionActivityAnalysis, SessionAnalysisTurn } from "../shared/sessionAnalysisTypes";

export type TurnMetric = "latency" | "tokens" | "cost";
export const TURN_METRICS: readonly TurnMetric[] = ["latency", "tokens", "cost"];

export function turnLatency(turn: SessionAnalysisTurn): number | null {
  const { start, end } = turn.trace;
  return start === null || end === null ? null : Math.max(0, end - start);
}

export function turnMetricValue(turn: SessionAnalysisTurn, metric: TurnMetric): number {
  if (metric === "latency") return turnLatency(turn) ?? 0;
  return metric === "tokens" ? turn.trace.generations.tokens : turn.trace.generations.cost;
}

function nearestRank(values: number[], ratio: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(ratio * sorted.length) - 1)];
}

export type TurnOverview = {
  p50LatencyMs: number | null;
  p95LatencyMs: number | null;
  medianFirstResponseMs: number | null;
  errorTurns: number;
  max: number;
};

/** Session-level latency distribution across turns, like the trace latency percentiles in tracing tools. */
export function summarizeTurns(activity: SessionActivityAnalysis, metric: TurnMetric): TurnOverview {
  const latencies = activity.turns.map(turnLatency).filter((value): value is number => value !== null && value > 0);
  const firstResponses = activity.turns.map((turn) => turn.firstResponseMs).filter((value): value is number => value !== undefined);
  return {
    p50LatencyMs: nearestRank(latencies, 0.5),
    p95LatencyMs: nearestRank(latencies, 0.95),
    medianFirstResponseMs: nearestRank(firstResponses, 0.5),
    errorTurns: activity.turns.filter((turn) => turn.trace.errors > 0).length,
    max: activity.turns.reduce((max, turn) => Math.max(max, turnMetricValue(turn, metric)), 0),
  };
}

export function errorRate(errors: number, calls: number): number | null {
  return calls > 0 ? errors / calls : null;
}
