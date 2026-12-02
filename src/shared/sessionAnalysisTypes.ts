export type SessionRankOrder = "tokens" | "requests";

export type RankedUsageSession = {
  sessionId: string;
  title: string | null;
  agent: string;
  projectName: string | null;
  requestCount: number;
  totalTokens: number;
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

export type SessionTraceScope = {
  start: number | null;
  end: number | null;
  calls: number;
  timed: number;
  longest: SessionToolSpan[];
  recent: SessionToolSpan[];
};

export type SessionAnalysisTurn = {
  id: string;
  number: number;
  prompt: string;
  reply?: string;
  trace: SessionTraceScope;
};

export type SessionActivityAnalysis = {
  title?: string;
  trace: SessionTraceScope;
  turnCount: number;
  turns: SessionAnalysisTurn[];
  lastSignal: { timestamp: number; tone: "waiting" | "error"; text: string } | null;
};
