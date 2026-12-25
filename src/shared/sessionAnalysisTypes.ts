export type SessionRankOrder = "tokens" | "requests" | "cost";

export type SessionRankFilters = {
  agent?: string;
  projectPath?: string;
  model?: string;
  modelPool?: "gemini" | "claude-gpt";
};

export type RankedUsageSession = {
  sessionId: string;
  title: string | null;
  agent: string;
  projectName: string | null;
  requestCount: number;
  totalTokens: number;
  estimatedCost?: number | null;
  unpricedRequests?: number;
};

export const SESSION_RANK_PAGE_SIZE = 12;
export type SessionRankPage = { rows: RankedUsageSession[]; count: number; metricTotal: number };

export type SessionToolSpan = {
  id: string;
  name: string;
  start: number;
  end?: number;
  input: string;
  output?: string;
  error: boolean;
};

/** Per-tool latency and reliability, in the spirit of observation-level metrics in tracing tools. */
export type SessionToolStat = {
  name: string;
  calls: number;
  errors: number;
  timed: number;
  totalMs: number;
  p50Ms: number | null;
  p95Ms: number | null;
  maxMs: number | null;
};

/** LLM requests (generations) recorded in token usage for a scope. Cost is in USD. */
export type SessionGenerationStats = {
  requests: number;
  tokens: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cost: number;
  unpriced: number;
  models: string[];
};

export type SessionTraceScope = {
  start: number | null;
  end: number | null;
  calls: number;
  timed: number;
  errors: number;
  longest: SessionToolSpan[];
  recent: SessionToolSpan[];
  tools: SessionToolStat[];
  generations: SessionGenerationStats;
};

export type SessionAnalysisTurn = {
  id: string;
  number: number;
  prompt: string;
  reply?: string;
  /** Time from the prompt to the first assistant message, tool call or LLM request. */
  firstResponseMs?: number;
  trace: SessionTraceScope;
};

export type SessionActivityAnalysis = {
  title?: string;
  trace: SessionTraceScope;
  turnCount: number;
  turns: SessionAnalysisTurn[];
  lastSignal: { timestamp: number; tone: "waiting" | "error"; text: string } | null;
};

export type GlobalToolStat = SessionToolStat & {
  sessionCount: number;
  isMcp: boolean;
  mcpServer?: string;
};

export type GlobalToolObservability = {
  totalCalls: number;
  totalErrors: number;
  mcpCalls: number;
  mcpErrors: number;
  tools: GlobalToolStat[];
};
