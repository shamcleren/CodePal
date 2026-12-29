import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  AgentCapabilityMatrixRow,
  AgentEnvironmentSummary,
  AuditedMcpServer,
  EnvironmentAuditReport,
  McpTransport,
} from "../../shared/environmentAuditTypes";
import {
  buildDataSourceCoverage,
  discoverAntigravityRoots,
  type PersistedCoverageStats,
} from "../sources/dataSourceRegistry";

export const HIGH_MCP_OVERHEAD_THRESHOLD = 8;

export const AGENT_CAPABILITY_MATRIX: readonly AgentCapabilityMatrixRow[] = [
  {
    agentId: "claude",
    label: "Claude Code",
    liveSession: "full",
    transcript: "full",
    quota: "full",
    usage: "full",
    trace: "full",
    jump: "full",
    mechanism: "Hooks + JSONL + Statusline",
  },
  {
    agentId: "cursor",
    label: "Cursor",
    liveSession: "full",
    transcript: "full",
    quota: "full",
    usage: "full",
    trace: "full",
    jump: "full",
    mechanism: "Hooks + Transcript + Cursor API",
  },
  {
    agentId: "codex",
    label: "Codex",
    liveSession: "full",
    transcript: "full",
    quota: "full",
    usage: "full",
    trace: "full",
    jump: "full",
    mechanism: "JSONL + App-Server RPC",
  },
  {
    agentId: "antigravity",
    label: "Antigravity",
    liveSession: "full",
    transcript: "full",
    quota: "full",
    usage: "full",
    trace: "full",
    jump: "partial",
    mechanism: "Local Language Server + Logs",
  },
  {
    agentId: "codebuddy",
    label: "CodeBuddy",
    liveSession: "full",
    transcript: "full",
    quota: "partial",
    usage: "full",
    trace: "full",
    jump: "full",
    mechanism: "Hooks + JSONL",
  },
  {
    agentId: "jetbrains",
    label: "GoLand / PyCharm",
    liveSession: "full",
    transcript: "full",
    quota: "none",
    usage: "full",
    trace: "full",
    jump: "full",
    mechanism: "Shared CodeBuddy JetBrains Path",
  },
  {
    agentId: "opencode",
    label: "OpenCode",
    liveSession: "full",
    transcript: "full",
    quota: "none",
    usage: "full",
    trace: "partial",
    jump: "partial",
    mechanism: "Local Storage Watcher",
  },
  {
    agentId: "gemini",
    label: "Gemini CLI",
    liveSession: "full",
    transcript: "full",
    quota: "none",
    usage: "full",
    trace: "partial",
    jump: "partial",
    mechanism: "Local Chat Checkpoint Watcher",
  },
];

type RawMcpEntry = {
  name: string;
  transport: McpTransport;
  targetSummary: string;
  configPath: string;
};

const SECRET_ARG_PATTERN = /(key|token|secret|password|auth|bearer|cookie|credential)/i;

function displayHomePath(filePath: string, homeDir: string): string {
  if (!homeDir) return filePath;
  const normalizedHome = homeDir.endsWith(path.sep) ? homeDir.slice(0, -1) : homeDir;
  if (filePath === normalizedHome) return "~";
  if (filePath.startsWith(`${normalizedHome}${path.sep}`)) {
    return `~${filePath.slice(normalizedHome.length)}`;
  }
  return filePath;
}

function readJsonRecord(filePath: string): Record<string, unknown> | null {
  if (!existsSync(filePath)) return null;
  try {
    const raw = readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function sanitizeUrlTarget(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "remote";
  try {
    const parsed = new URL(trimmed);
    const cleanPath = parsed.pathname && parsed.pathname !== "/" ? parsed.pathname : "";
    return `${parsed.protocol}//${parsed.host}${cleanPath}`;
  } catch {
    return "remote";
  }
}

function sanitizeCommandTarget(command: unknown, args: unknown): string {
  const tokens: string[] = [];
  if (Array.isArray(command)) {
    for (const part of command) {
      if (typeof part === "string" && part.trim()) tokens.push(part.trim());
    }
  } else if (typeof command === "string" && command.trim()) {
    tokens.push(command.trim());
  }
  if (Array.isArray(args)) {
    for (const arg of args) {
      if (typeof arg === "string" && arg.trim()) tokens.push(arg.trim());
    }
  }
  if (tokens.length === 0) return "stdio";
  const bin = path.basename(tokens[0]);
  const safeArg = tokens.slice(1).find((token) => {
    if (token.startsWith("-")) return false;
    if (SECRET_ARG_PATTERN.test(token)) return false;
    if (token.includes("://")) return false;
    return token.length <= 64;
  });
  return safeArg ? `${bin} ${safeArg}` : bin;
}

function normalizeMcpObjectEntry(
  name: string,
  value: unknown,
  configPath: string,
): RawMcpEntry | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.disabled === true || record.enabled === false) return null;

  const rawType = typeof record.type === "string" ? record.type.toLowerCase() : "";
  const urlField =
    typeof record.url === "string"
      ? record.url
      : typeof record.serverUrl === "string"
        ? record.serverUrl
        : typeof record.httpUrl === "string"
          ? record.httpUrl
          : undefined;

  let transport: McpTransport = "unknown";
  let targetSummary = "configured";

  if (rawType === "sse") {
    transport = "sse";
    targetSummary = urlField ? sanitizeUrlTarget(urlField) : "sse";
  } else if (rawType === "http" || rawType === "streamable-http" || rawType === "remote" || urlField) {
    transport = rawType === "sse" ? "sse" : "http";
    targetSummary = urlField ? sanitizeUrlTarget(urlField) : "http";
  } else if (record.command !== undefined || rawType === "stdio" || rawType === "local") {
    transport = "stdio";
    targetSummary = sanitizeCommandTarget(record.command, record.args);
  }

  return {
    name: name.trim(),
    transport,
    targetSummary,
    configPath,
  };
}

function extractMcpMapFromJson(
  filePath: string,
  homeDir: string,
  keys: readonly string[] = ["mcpServers", "mcp"],
): RawMcpEntry[] {
  const doc = readJsonRecord(filePath);
  if (!doc) return [];
  const entries: RawMcpEntry[] = [];
  const displayPath = displayHomePath(filePath, homeDir);
  for (const key of keys) {
    const map = doc[key];
    if (!map || typeof map !== "object" || Array.isArray(map)) continue;
    for (const [name, rawVal] of Object.entries(map as Record<string, unknown>)) {
      if (!name.trim()) continue;
      const normalized = normalizeMcpObjectEntry(name, rawVal, displayPath);
      if (normalized) entries.push(normalized);
    }
  }
  return entries;
}

export function extractCodexMcpServersFromToml(
  tomlContent: string,
  configDisplayPath: string,
): RawMcpEntry[] {
  const entries = new Map<
    string,
    { command?: string; url?: string; type?: string; enabled?: boolean }
  >();
  let currentServer: string | null = null;
  let insideSubtable = false;

  for (const rawLine of tomlContent.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const sectionMatch = /^\[([^\]]+)\]$/.exec(line);
    if (sectionMatch) {
      const section = sectionMatch[1].trim();
      const mcpMatch = /^mcp_servers\.("([^"]+)"|'([^']+)'|([^.\s]+))(?:\.(.+))?$/.exec(section);
      if (mcpMatch) {
        const name = (mcpMatch[2] ?? mcpMatch[3] ?? mcpMatch[4] ?? "").trim();
        const subtable = mcpMatch[5];
        if (name && !subtable) {
          currentServer = name;
          insideSubtable = false;
          if (!entries.has(name)) entries.set(name, {});
        } else {
          currentServer = null;
          insideSubtable = true;
        }
      } else {
        currentServer = null;
        insideSubtable = false;
      }
      continue;
    }

    if (!currentServer || insideSubtable) continue;
    const record = entries.get(currentServer);
    if (!record) continue;

    const kvMatch = /^([a-zA-Z0-9_-]+)\s*=\s*(.+)$/.exec(line);
    if (!kvMatch) continue;
    const key = kvMatch[1];
    const rawVal = kvMatch[2].replace(/\s+#.*$/, "").trim();
    const unquoted =
      (rawVal.startsWith('"') && rawVal.endsWith('"')) ||
      (rawVal.startsWith("'") && rawVal.endsWith("'"))
        ? rawVal.slice(1, -1)
        : rawVal;

    if (key === "command") record.command = unquoted;
    else if (key === "url") record.url = unquoted;
    else if (key === "type") record.type = unquoted.toLowerCase();
    else if (key === "enabled") record.enabled = rawVal !== "false";
  }

  const results: RawMcpEntry[] = [];
  for (const [name, data] of entries.entries()) {
    if (data.enabled === false) continue;
    if (data.url) {
      results.push({
        name,
        transport: data.type === "sse" ? "sse" : "http",
        targetSummary: sanitizeUrlTarget(data.url),
        configPath: configDisplayPath,
      });
    } else if (data.command) {
      results.push({
        name,
        transport: "stdio",
        targetSummary: sanitizeCommandTarget(data.command, undefined),
        configPath: configDisplayPath,
      });
    } else {
      results.push({
        name,
        transport: "unknown",
        targetSummary: "configured",
        configPath: configDisplayPath,
      });
    }
  }
  return results;
}

function hasCodepalHookInFile(filePath: string): boolean {
  if (!existsSync(filePath)) return false;
  try {
    const content = readFileSync(filePath, "utf8");
    return content.includes("codepal") || content.includes("send-event");
  } catch {
    return false;
  }
}

function collectExistingPaths(paths: string[], homeDir: string): string[] {
  return paths.filter((p) => existsSync(p)).map((p) => displayHomePath(p, homeDir));
}

export function auditAgentEnvironment(options?: {
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  persisted?: PersistedCoverageStats;
  now?: () => number;
}): EnvironmentAuditReport {
  const homeDir = options?.homeDir ?? os.homedir();
  const env = options?.env ?? process.env;
  const platform = options?.platform ?? process.platform;
  const now = options?.now ?? (() => Date.now());

  const mcpByAgent = new Map<string, RawMcpEntry[]>();

  // 1. Claude Code
  const claudeDir = path.join(homeDir, ".claude");
  const claudeJson = path.join(homeDir, ".claude.json");
  const claudeSettings = path.join(claudeDir, "settings.json");
  const claudeMcps = [
    ...extractMcpMapFromJson(claudeJson, homeDir, ["mcpServers"]),
    ...extractMcpMapFromJson(claudeSettings, homeDir, ["mcpServers"]),
  ];
  mcpByAgent.set("claude", claudeMcps);

  // 2. Cursor
  const cursorDir = path.join(homeDir, ".cursor");
  const cursorMcp = path.join(cursorDir, "mcp.json");
  const cursorHooks = path.join(cursorDir, "hooks.json");
  const cursorMcps = extractMcpMapFromJson(cursorMcp, homeDir, ["mcpServers"]);
  mcpByAgent.set("cursor", cursorMcps);

  // 3. Codex
  const codexDir = path.join(homeDir, ".codex");
  const codexToml = path.join(codexDir, "config.toml");
  let codexMcps: RawMcpEntry[] = [];
  if (existsSync(codexToml)) {
    try {
      codexMcps = extractCodexMcpServersFromToml(
        readFileSync(codexToml, "utf8"),
        displayHomePath(codexToml, homeDir),
      );
    } catch {
      codexMcps = [];
    }
  }
  mcpByAgent.set("codex", codexMcps);

  // 4. Antigravity (global + Orca isolated roots)
  const antigravityDir = path.join(homeDir, ".gemini", "antigravity");
  const antigravityCliDir = path.join(homeDir, ".gemini", "antigravity-cli");
  const antigravityMcp = path.join(homeDir, ".gemini", "config", "mcp_config.json");
  const antigravityMcps = [
    ...extractMcpMapFromJson(antigravityMcp, homeDir, ["mcpServers"]),
    ...extractMcpMapFromJson(path.join(antigravityDir, "mcp_config.json"), homeDir, ["mcpServers"]),
  ];
  const discoveredAgyRoots = discoverAntigravityRoots({ homeDir, env, platform });
  mcpByAgent.set("antigravity", antigravityMcps);

  // 5. CodeBuddy
  const codebuddyDir = path.join(homeDir, ".codebuddy");
  const codebuddySettings = path.join(codebuddyDir, "settings.json");
  const codebuddyMcp = path.join(codebuddyDir, "mcp.json");
  const codebuddyMcps = [
    ...extractMcpMapFromJson(codebuddySettings, homeDir, ["mcpServers"]),
    ...extractMcpMapFromJson(codebuddyMcp, homeDir, ["mcpServers"]),
  ];
  mcpByAgent.set("codebuddy", codebuddyMcps);

  // 6. JetBrains (GoLand / PyCharm)
  const jetbrainsDir = path.join(homeDir, "Library", "Application Support", "JetBrains");
  mcpByAgent.set("jetbrains", []);

  // 7. OpenCode
  const opencodeConfigDir = path.join(homeDir, ".config", "opencode");
  const opencodeStorageDir = path.join(homeDir, ".local", "share", "opencode");
  const opencodeJson = path.join(opencodeConfigDir, "opencode.json");
  const opencodeMcps = extractMcpMapFromJson(opencodeJson, homeDir, ["mcp", "mcpServers"]);
  mcpByAgent.set("opencode", opencodeMcps);

  // 8. Gemini CLI
  const geminiSettings = path.join(homeDir, ".gemini", "settings.json");
  const geminiTmpDir = path.join(homeDir, ".gemini", "tmp");
  const geminiMcps = extractMcpMapFromJson(geminiSettings, homeDir, ["mcpServers"]);
  mcpByAgent.set("gemini", geminiMcps);

  const uniqueCount = (entries: RawMcpEntry[]) =>
    new Set(entries.map((entry) => entry.name.toLowerCase())).size;

  const agentSpecs: Array<{
    agentId: string;
    label: string;
    detectPaths: string[];
    instructionPaths: string[];
    supportsHooks: boolean;
    hooksFile?: string;
  }> = [
    {
      agentId: "claude",
      label: "Claude Code",
      detectPaths: [claudeDir, claudeJson],
      instructionPaths: [path.join(claudeDir, "CLAUDE.md")],
      supportsHooks: true,
      hooksFile: claudeSettings,
    },
    {
      agentId: "cursor",
      label: "Cursor",
      detectPaths: [cursorDir],
      instructionPaths: [path.join(cursorDir, "rules")],
      supportsHooks: true,
      hooksFile: cursorHooks,
    },
    {
      agentId: "codex",
      label: "Codex",
      detectPaths: [codexDir],
      instructionPaths: [path.join(codexDir, "AGENTS.md")],
      supportsHooks: false,
    },
    {
      agentId: "antigravity",
      label: "Antigravity",
      detectPaths: [
        antigravityMcp,
        antigravityDir,
        antigravityCliDir,
        ...discoveredAgyRoots.filter((r) => r.host !== "global").map((r) => r.path),
      ],
      instructionPaths: [path.join(homeDir, ".gemini", "GEMINI.md")],
      supportsHooks: false,
    },
    {
      agentId: "codebuddy",
      label: "CodeBuddy",
      detectPaths: [codebuddyDir],
      instructionPaths: [path.join(codebuddyDir, "CODEBUDDY.md")],
      supportsHooks: true,
      hooksFile: codebuddySettings,
    },
    {
      agentId: "jetbrains",
      label: "GoLand / PyCharm",
      detectPaths: [jetbrainsDir],
      instructionPaths: [],
      supportsHooks: false,
    },
    {
      agentId: "opencode",
      label: "OpenCode",
      detectPaths: [opencodeConfigDir, opencodeStorageDir],
      instructionPaths: [path.join(opencodeConfigDir, "AGENTS.md")],
      supportsHooks: false,
    },
    {
      agentId: "gemini",
      label: "Gemini CLI",
      detectPaths: [geminiSettings, geminiTmpDir],
      instructionPaths: [path.join(homeDir, ".gemini", "GEMINI.md")],
      supportsHooks: false,
    },
  ];

  const agents: AgentEnvironmentSummary[] = agentSpecs.map((spec) => {
    const detectedPaths = collectExistingPaths(spec.detectPaths, homeDir);
    const entries = mcpByAgent.get(spec.agentId) ?? [];
    const mcpServerCount = uniqueCount(entries);
    return {
      agentId: spec.agentId,
      label: spec.label,
      installed: detectedPaths.length > 0,
      detectedPaths,
      mcpServerCount,
      highMcpOverhead: mcpServerCount >= HIGH_MCP_OVERHEAD_THRESHOLD,
      instructionFiles: collectExistingPaths(spec.instructionPaths, homeDir),
      hooksConfigured:
        spec.supportsHooks && spec.hooksFile
          ? hasCodepalHookInFile(spec.hooksFile)
          : null,
      supportsHooks: spec.supportsHooks,
    };
  });

  // Merge unique MCP servers across agents
  const mergedMcp = new Map<string, AuditedMcpServer>();
  for (const [agentId, entries] of mcpByAgent.entries()) {
    for (const entry of entries) {
      const key = entry.name.toLowerCase();
      const existing = mergedMcp.get(key);
      if (!existing) {
        mergedMcp.set(key, {
          name: entry.name,
          agents: [agentId],
          transport: entry.transport,
          targetSummary: entry.targetSummary,
          configPaths: [entry.configPath],
        });
      } else {
        if (!existing.agents.includes(agentId)) existing.agents.push(agentId);
        if (!existing.configPaths.includes(entry.configPath)) {
          existing.configPaths.push(entry.configPath);
        }
        if (existing.transport === "unknown" && entry.transport !== "unknown") {
          existing.transport = entry.transport;
          existing.targetSummary = entry.targetSummary;
        }
      }
    }
  }

  const mcpServers = [...mergedMcp.values()].sort(
    (a, b) => b.agents.length - a.agents.length || a.name.localeCompare(b.name),
  );

  const dataSources = buildDataSourceCoverage({
    homeDir,
    env,
    platform,
    persisted: options?.persisted,
  });

  return {
    generatedAt: now(),
    agents,
    mcpServers,
    totalMcpServers: mcpServers.length,
    duplicateMcpServers: mcpServers.filter((server) => server.agents.length >= 2).length,
    highOverheadAgents: agents
      .filter((agent) => agent.highMcpOverhead)
      .map((agent) => agent.agentId),
    capabilityMatrix: [...AGENT_CAPABILITY_MATRIX],
    dataSources,
  };
}
