import type { SessionTokenUsageResult } from "../shared/usageTypes";
import { selectUsageCost, type SelectedUsageCost } from "./usageFormat";

export type TokenPart = { key: "input" | "output" | "cacheRead" | "cacheWrite" | "other"; value: number };
type ModelUsage = { name: string; tokens: number; requests: number; estimatedCost?: number };
export type AnalysisUsage = {
  total: number | null;
  requests: number | null;
  cost: SelectedUsageCost | null;
  parts: TokenPart[];
  models: string[];
  byModel: ModelUsage[];
  source: "history" | "live" | null;
};

export function sessionAnalysisUsage(usage: SessionTokenUsageResult): AnalysisUsage {
  const rows = usage.persisted;
  const liveCost = selectUsageCost(usage.live?.cost);
  if (rows.length) {
    let cost = liveCost;
    if (cost?.kind !== "reported" && rows.every((row) => row.estimatedCost !== undefined)) {
      cost = { amount: rows.reduce((sum, row) => sum + row.estimatedCost!, 0), kind: "estimated", currency: "USD" };
    }
    const amounts = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    const byModel = new Map<string, ModelUsage>();
    let requests = 0;
    for (const row of rows) {
      amounts.input += row.inputTokens;
      amounts.output += row.outputTokens;
      amounts.cacheRead += row.cacheReadTokens;
      amounts.cacheWrite += row.cacheCreationTokens;
      requests += row.requestCount;
      const name = row.model || "unknown";
      const model = byModel.get(name) ?? { name, tokens: 0, requests: 0, estimatedCost: 0 };
      model.tokens += row.totalTokens;
      model.requests += row.requestCount;
      model.estimatedCost = model.estimatedCost !== undefined && row.estimatedCost !== undefined
        ? model.estimatedCost + row.estimatedCost : undefined;
      byModel.set(name, model);
    }
    const parts = (["input", "output", "cacheRead", "cacheWrite"] as const).map((key) => ({ key, value: amounts[key] }));
    const modelRows = [...byModel.values()].sort((a, b) => b.tokens - a.tokens);
    return {
      total: parts.reduce((sum, part) => sum + part.value, 0), requests, cost, parts, source: "history",
      models: modelRows.map((model) => model.name).filter((name) => name !== "unknown"), byModel: modelRows,
    };
  }
  const tokens = usage.live?.tokens;
  const total = typeof tokens?.total === "number" && Number.isFinite(tokens.total) && tokens.total >= 0 ? tokens.total : null;
  let input = tokens?.input;
  // Some snapshots include cached reads in the input field. Split only when the reported total reconciles.
  if (input !== undefined && tokens?.output !== undefined && tokens.cachedInput !== undefined &&
      total === input + tokens.output && tokens.cachedInput >= 0 && tokens.cachedInput <= input) input -= tokens.cachedInput;
  const parts: TokenPart[] = [];
  for (const [key, value] of [["input", input], ["output", tokens?.output], ["cacheRead", tokens?.cachedInput]] as const) {
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) parts.push({ key, value });
  }
  const sum = parts.reduce((total, part) => total + part.value, 0);
  if (total !== null && parts.length && total > sum) parts.push({ key: "other", value: total - sum });
  return {
    total, requests: null, cost: liveCost, parts: total === null || sum <= total ? parts : [],
    source: total !== null || parts.length ? "live" : null, models: usage.live?.model ? [usage.live.model] : [], byModel: [],
  };
}
