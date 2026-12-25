export type CapabilityLevel = "full" | "partial" | "none";

export type McpTransport = "stdio" | "http" | "sse" | "unknown";

export type AuditedMcpServer = {
  name: string;
  agents: string[];
  transport: McpTransport;
  targetSummary: string;
  configPaths: string[];
};

export type AgentEnvironmentSummary = {
  agentId: string;
  label: string;
  installed: boolean;
  detectedPaths: string[];
  mcpServerCount: number;
  highMcpOverhead: boolean;
  instructionFiles: string[];
  hooksConfigured: boolean | null;
  supportsHooks: boolean;
};

export type AgentCapabilityMatrixRow = {
  agentId: string;
  label: string;
  liveSession: CapabilityLevel;
  transcript: CapabilityLevel;
  quota: CapabilityLevel;
  usage: CapabilityLevel;
  trace: CapabilityLevel;
  jump: CapabilityLevel;
  mechanism: string;
};

export type DataSourceHost = "global" | "orca" | "env" | "magpie" | "otlp" | "custom";

export type DataSourceSyncMode = "hook" | "watcher" | "backfill" | "hybrid" | "otlp";

export type DataSourceCoverageEntry = {
  id: string;
  agentId: string;
  label: string;
  host: DataSourceHost;
  hostLabel: string;
  displayPath: string;
  exists: boolean;
  directoryCount: number;
  conversationFileCount: number;
  transcriptFileCount: number;
  syncMode: DataSourceSyncMode;
  hookStatus: "active" | "overridden" | "missing" | "not_applicable";
  syncedSessionCount?: number;
  syncedTokenRows?: number;
  lastSyncedAt?: number | null;
  note?: string;
};

export type EnvironmentAuditReport = {
  generatedAt: number;
  agents: AgentEnvironmentSummary[];
  mcpServers: AuditedMcpServer[];
  totalMcpServers: number;
  duplicateMcpServers: number;
  highOverheadAgents: string[];
  capabilityMatrix: AgentCapabilityMatrixRow[];
  dataSources?: DataSourceCoverageEntry[];
};
