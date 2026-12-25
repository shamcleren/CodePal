import fs from "node:fs";
import path from "node:path";
import type {
  DataSourceCoverageEntry,
  DataSourceHost,
} from "../../shared/environmentAuditTypes";

export type DiscoveredDataRoot = {
  path: string;
  agentId: "antigravity" | "claude" | "codex";
  host: DataSourceHost;
  label: string;
};

export type DiscoverRootsOptions = {
  homeDir: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  extraRoots?: string[];
};

export function displayHomePath(filePath: string, homeDir: string): string {
  if (!homeDir) return filePath;
  const normalizedHome = homeDir.endsWith(path.sep) ? homeDir.slice(0, -1) : homeDir;
  if (filePath === normalizedHome) return "~";
  if (filePath.startsWith(`${normalizedHome}${path.sep}`)) {
    return `~${filePath.slice(normalizedHome.length)}`;
  }
  return filePath;
}

export function orcaAppSupportRoot(
  homeDir: string,
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform === "darwin") {
    return path.join(homeDir, "Library", "Application Support", "orca");
  }
  return path.join(homeDir, ".config", "orca");
}

export function orcaAgySessionsParentDir(options: {
  homeDir: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
}): string {
  const override = options.env?.CODEPAL_ORCA_AGY_SESSIONS_ROOT?.trim();
  if (override) return path.resolve(override);
  return path.join(orcaAppSupportRoot(options.homeDir, options.platform), "agy-sessions");
}

function isReadableDir(dirPath: string): boolean {
  try {
    return fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function isReadableFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function hasAnyAntigravityArtifacts(root: string): boolean {
  return (
    isReadableDir(path.join(root, "conversations")) ||
    isReadableDir(path.join(root, "brain")) ||
    isReadableFile(path.join(root, "conversation_summaries.db"))
  );
}

function splitEnvPathList(raw: string | undefined): string[] {
  if (!raw?.trim()) return [];
  return raw
    .split(path.delimiter)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/**
 * Discovers all Antigravity data roots across:
 * 1. Global `~/.gemini/antigravity` and `~/.gemini/antigravity-cli`
 * 2. Orca workbench isolated sessions (`~/Library/Application Support/orca/agy-sessions/<hash>`)
 * 3. Explicit environment / custom extra roots (`CODEPAL_ANTIGRAVITY_EXTRA_ROOTS`)
 *
 * Strictly read-only & fail-open: missing or unreadable paths are skipped silently.
 */
export function discoverAntigravityRoots(options: DiscoverRootsOptions): DiscoveredDataRoot[] {
  const seen = new Set<string>();
  const results: DiscoveredDataRoot[] = [];

  const pushUnique = (entry: DiscoveredDataRoot) => {
    const resolved = path.resolve(entry.path);
    if (seen.has(resolved)) return;
    seen.add(resolved);
    results.push({ ...entry, path: resolved });
  };

  // 1. Global IDE + CLI roots (always included for backward compatibility)
  pushUnique({
    path: path.join(options.homeDir, ".gemini", "antigravity"),
    agentId: "antigravity",
    host: "global",
    label: "Antigravity IDE",
  });
  pushUnique({
    path: path.join(options.homeDir, ".gemini", "antigravity-cli"),
    agentId: "antigravity",
    host: "global",
    label: "Antigravity CLI",
  });

  // 2. Orca isolated agy-sessions directories
  const orcaParent = orcaAgySessionsParentDir(options);
  try {
    const entries = fs.readdirSync(orcaParent, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const rootPath = path.join(orcaParent, entry.name);
      if (!hasAnyAntigravityArtifacts(rootPath)) continue;
      pushUnique({
        path: rootPath,
        agentId: "antigravity",
        host: "orca",
        label: `Orca · ${entry.name.slice(0, 8)}`,
      });
    }
  } catch {
    // Orca not installed or directory unreadable — fail open.
  }

  // 3. Env or custom extra roots
  for (const extra of splitEnvPathList(options.env?.CODEPAL_ANTIGRAVITY_EXTRA_ROOTS)) {
    pushUnique({
      path: extra,
      agentId: "antigravity",
      host: "env",
      label: path.basename(extra) || "Antigravity (env)",
    });
  }
  for (const extra of options.extraRoots ?? []) {
    if (!extra?.trim()) continue;
    pushUnique({
      path: extra.trim(),
      agentId: "antigravity",
      host: "custom",
      label: path.basename(extra.trim()) || "Antigravity (custom)",
    });
  }

  return results;
}

export function discoverClaudeProjectsRoots(options: DiscoverRootsOptions): DiscoveredDataRoot[] {
  const seen = new Set<string>();
  const results: DiscoveredDataRoot[] = [];
  const push = (rootPath: string, host: DataSourceHost, label: string) => {
    const resolved = path.resolve(rootPath);
    if (seen.has(resolved)) return;
    seen.add(resolved);
    results.push({ path: resolved, agentId: "claude", host, label });
  };

  const explicit = options.env?.CODEPAL_CLAUDE_PROJECTS_ROOT?.trim();
  if (explicit) {
    push(explicit, "env", "Claude (env override)");
  } else {
    push(path.join(options.homeDir, ".claude", "projects"), "global", "Claude Code");
  }

  const claudeConfigDir = options.env?.CLAUDE_CONFIG_DIR?.trim();
  if (claudeConfigDir) {
    push(path.join(claudeConfigDir, "projects"), "env", "Claude (CLAUDE_CONFIG_DIR)");
  }

  // Check Orca observed Claude config dirs if present and pointing outside ~/.claude
  const observedFile = path.join(
    orcaAppSupportRoot(options.homeDir, options.platform),
    "claude-observed-config-dirs.json",
  );
  if (isReadableFile(observedFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(observedFile, "utf8")) as unknown;
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item === "string" && item.trim()) {
            const candidate = path.join(item.trim(), "projects");
            if (isReadableDir(candidate)) {
              push(candidate, "orca", "Claude (Orca observed)");
            }
          }
        }
      }
    } catch {
      // Fail open on unreadable/malformed Orca metadata.
    }
  }

  return results;
}

export function discoverCodexSessionsRoots(options: DiscoverRootsOptions): DiscoveredDataRoot[] {
  const seen = new Set<string>();
  const results: DiscoveredDataRoot[] = [];
  const push = (rootPath: string, host: DataSourceHost, label: string) => {
    const resolved = path.resolve(rootPath);
    if (seen.has(resolved)) return;
    seen.add(resolved);
    results.push({ path: resolved, agentId: "codex", host, label });
  };

  const explicit = options.env?.CODEPAL_CODEX_SESSIONS_ROOT?.trim();
  if (explicit) {
    push(explicit, "env", "Codex (env override)");
  } else {
    push(path.join(options.homeDir, ".codex", "sessions"), "global", "Codex");
  }

  const codexHome = options.env?.CODEX_HOME?.trim();
  if (codexHome) {
    push(path.join(codexHome, "sessions"), "env", "Codex (CODEX_HOME)");
  }

  const orcaCodexSessions = path.join(
    orcaAppSupportRoot(options.homeDir, options.platform),
    "codex-runtime-home",
    "home",
    "sessions",
  );
  if (isReadableDir(orcaCodexSessions)) {
    push(orcaCodexSessions, "orca", "Codex (Orca runtime)");
  }

  return results;
}

function countMatchingFilesShallow(dirPath: string, suffix: string): number {
  try {
    return fs
      .readdirSync(dirPath, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(suffix)).length;
  } catch {
    return 0;
  }
}

function countAntigravityTranscriptsInRoot(rootPath: string): number {
  const brainDir = path.join(rootPath, "brain");
  try {
    const entries = fs.readdirSync(brainDir, { withFileTypes: true });
    let count = 0;
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (isReadableFile(path.join(brainDir, entry.name, ".system_generated", "logs", "transcript.jsonl"))) {
        count += 1;
      }
    }
    return count;
  } catch {
    return 0;
  }
}

function countRecursiveJsonl(dirPath: string, maxDepth = 4): number {
  if (!isReadableDir(dirPath)) return 0;
  let count = 0;
  const stack: Array<{ dir: string; depth: number }> = [{ dir: dirPath, depth: 0 }];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) continue;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current.dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        count += 1;
      } else if (entry.isDirectory() && current.depth < maxDepth) {
        stack.push({ dir: path.join(current.dir, entry.name), depth: current.depth + 1 });
      }
    }
  }
  return count;
}

function detectSettingsHookStatus(settingsFile: string): "active" | "overridden" | "missing" {
  if (!isReadableFile(settingsFile)) return "missing";
  try {
    const content = fs.readFileSync(settingsFile, "utf8").toLowerCase();
    if (content.includes("codepal") || content.includes("send-event")) {
      return "active";
    }
    if (content.includes("orca") || content.includes("hooks")) {
      return "overridden";
    }
    return "missing";
  } catch {
    return "missing";
  }
}

export type PersistedCoverageStats = {
  sessionsByAgent: Record<string, { count: number; lastUpdatedAt: number | null }>;
  tokensByAgent: Record<string, { rows: number; lastTimestamp: number | null }>;
  magpieRows: number;
  magpieLastTimestamp: number | null;
};

/**
 * Builds a factual, self-verifying inventory of every data source CodePal scans
 * across global directories, Orca isolated workspaces, and sidecar feeds.
 */
export function buildDataSourceCoverage(options: {
  homeDir: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  persisted?: PersistedCoverageStats;
}): DataSourceCoverageEntry[] {
  const { homeDir, env, platform, persisted } = options;
  const entries: DataSourceCoverageEntry[] = [];

  // 1. Antigravity — group global roots individually and summarize Orca isolated roots as one workbench group
  const agyRoots = discoverAntigravityRoots({ homeDir, env, platform });
  const agyGlobal = agyRoots.filter((r) => r.host === "global");
  const agyOrca = agyRoots.filter((r) => r.host === "orca");
  const agyExtra = agyRoots.filter((r) => r.host === "env" || r.host === "custom");

  for (const root of agyGlobal) {
    const exists = isReadableDir(root.path);
    const convCount = exists ? countMatchingFilesShallow(path.join(root.path, "conversations"), ".db") : 0;
    const trCount = exists ? countAntigravityTranscriptsInRoot(root.path) : 0;
    const hookStatus = detectSettingsHookStatus(path.join(root.path, "settings.json"));
    entries.push({
      id: `antigravity:global:${path.basename(root.path)}`,
      agentId: "antigravity",
      label: root.label,
      host: "global",
      hostLabel: "Global",
      displayPath: displayHomePath(root.path, homeDir),
      exists,
      directoryCount: exists ? 1 : 0,
      conversationFileCount: convCount,
      transcriptFileCount: trCount,
      syncMode: hookStatus === "active" ? "hybrid" : "watcher",
      hookStatus,
      syncedSessionCount: persisted?.sessionsByAgent.antigravity?.count,
      syncedTokenRows: persisted?.tokensByAgent.antigravity?.rows,
      lastSyncedAt: persisted?.tokensByAgent.antigravity?.lastTimestamp ?? persisted?.sessionsByAgent.antigravity?.lastUpdatedAt ?? null,
    });
  }

  const orcaParent = orcaAgySessionsParentDir({ homeDir, env, platform });
  if (agyOrca.length > 0 || isReadableDir(orcaParent)) {
    let convCount = 0;
    let trCount = 0;
    let overriddenHooks = 0;
    for (const root of agyOrca) {
      convCount += countMatchingFilesShallow(path.join(root.path, "conversations"), ".db");
      trCount += countAntigravityTranscriptsInRoot(root.path);
      if (detectSettingsHookStatus(path.join(root.path, "settings.json")) === "overridden") {
        overriddenHooks += 1;
      }
    }
    entries.push({
      id: "antigravity:orca:agy-sessions",
      agentId: "antigravity",
      label: "Antigravity (Orca)",
      host: "orca",
      hostLabel: "Orca",
      displayPath: `${displayHomePath(orcaParent, homeDir)}/*`,
      exists: agyOrca.length > 0,
      directoryCount: agyOrca.length,
      conversationFileCount: convCount,
      transcriptFileCount: trCount,
      syncMode: "watcher",
      hookStatus: overriddenHooks > 0 ? "overridden" : "missing",
      syncedSessionCount: persisted?.sessionsByAgent.antigravity?.count,
      syncedTokenRows: persisted?.tokensByAgent.antigravity?.rows,
      lastSyncedAt: persisted?.tokensByAgent.antigravity?.lastTimestamp ?? persisted?.sessionsByAgent.antigravity?.lastUpdatedAt ?? null,
      note:
        overriddenHooks > 0
          ? "Host overrides settings.json hooks; covered automatically via incremental file watcher & backfill."
          : undefined,
    });
  }

  for (const root of agyExtra) {
    const exists = isReadableDir(root.path);
    entries.push({
      id: `antigravity:${root.host}:${root.path}`,
      agentId: "antigravity",
      label: root.label,
      host: root.host,
      hostLabel: root.host === "env" ? "Env" : "Custom",
      displayPath: displayHomePath(root.path, homeDir),
      exists,
      directoryCount: exists ? 1 : 0,
      conversationFileCount: exists ? countMatchingFilesShallow(path.join(root.path, "conversations"), ".db") : 0,
      transcriptFileCount: exists ? countAntigravityTranscriptsInRoot(root.path) : 0,
      syncMode: "watcher",
      hookStatus: detectSettingsHookStatus(path.join(root.path, "settings.json")),
    });
  }

  // 2. Claude Code roots
  const claudeRoots = discoverClaudeProjectsRoots({ homeDir, env, platform });
  for (const root of claudeRoots) {
    const exists = isReadableDir(root.path);
    const files = exists ? countRecursiveJsonl(root.path) : 0;
    const settingsPath = path.join(path.dirname(root.path), "settings.json");
    const hookStatus = detectSettingsHookStatus(settingsPath);
    entries.push({
      id: `claude:${root.host}:${root.path}`,
      agentId: "claude",
      label: root.label,
      host: root.host,
      hostLabel: root.host === "global" ? "Global" : root.host === "orca" ? "Orca" : "Env",
      displayPath: displayHomePath(root.path, homeDir),
      exists,
      directoryCount: exists ? 1 : 0,
      conversationFileCount: files,
      transcriptFileCount: files,
      syncMode: hookStatus === "active" ? "hybrid" : "watcher",
      hookStatus,
      syncedSessionCount: persisted?.sessionsByAgent.claude?.count,
      syncedTokenRows: persisted?.tokensByAgent.claude?.rows,
      lastSyncedAt: persisted?.tokensByAgent.claude?.lastTimestamp ?? persisted?.sessionsByAgent.claude?.lastUpdatedAt ?? null,
    });
  }

  // 3. Codex roots
  const codexRoots = discoverCodexSessionsRoots({ homeDir, env, platform });
  for (const root of codexRoots) {
    const exists = isReadableDir(root.path);
    const files = exists ? countRecursiveJsonl(root.path) : 0;
    entries.push({
      id: `codex:${root.host}:${root.path}`,
      agentId: "codex",
      label: root.label,
      host: root.host,
      hostLabel: root.host === "global" ? "Global" : root.host === "orca" ? "Orca" : "Env",
      displayPath: displayHomePath(root.path, homeDir),
      exists,
      directoryCount: exists ? 1 : 0,
      conversationFileCount: files,
      transcriptFileCount: files,
      syncMode: "watcher",
      hookStatus: "not_applicable",
      syncedSessionCount: persisted?.sessionsByAgent.codex?.count,
      syncedTokenRows: persisted?.tokensByAgent.codex?.rows,
      lastSyncedAt: persisted?.tokensByAgent.codex?.lastTimestamp ?? persisted?.sessionsByAgent.codex?.lastUpdatedAt ?? null,
    });
  }

  // 4. Cursor local agent transcripts + optional hooks
  const cursorProjectsDir = path.join(homeDir, ".cursor", "projects");
  const cursorHooksPath = path.join(homeDir, ".cursor", "hooks.json");
  const cursorDirExists = isReadableDir(path.join(homeDir, ".cursor"));
  const cursorTranscriptCount = isReadableDir(cursorProjectsDir)
    ? countRecursiveJsonl(cursorProjectsDir, 4)
    : 0;
  if (cursorDirExists || (persisted?.sessionsByAgent.cursor?.count ?? 0) > 0) {
    const hookStatus = detectSettingsHookStatus(cursorHooksPath);
    entries.push({
      id: "cursor:global",
      agentId: "cursor",
      label: "Cursor",
      host: "global",
      hostLabel: "Global",
      displayPath: isReadableDir(cursorProjectsDir)
        ? displayHomePath(cursorProjectsDir, homeDir)
        : "~/.cursor/hooks.json",
      exists: cursorDirExists,
      directoryCount: cursorDirExists ? 1 : 0,
      conversationFileCount: cursorTranscriptCount,
      transcriptFileCount: cursorTranscriptCount,
      syncMode: hookStatus === "active" ? "hybrid" : "watcher",
      hookStatus,
      syncedSessionCount: persisted?.sessionsByAgent.cursor?.count,
      syncedTokenRows: persisted?.tokensByAgent.cursor?.rows,
      lastSyncedAt: persisted?.tokensByAgent.cursor?.lastTimestamp ?? persisted?.sessionsByAgent.cursor?.lastUpdatedAt ?? null,
    });
  }

  // 5. Magpie sidecar gap-fill (if present)
  const magpiePath = path.join(homeDir, ".config", "magpie", "usage.jsonl");
  if (isReadableFile(magpiePath) || (persisted?.magpieRows ?? 0) > 0) {
    entries.push({
      id: "codex:magpie",
      agentId: "codex",
      label: "Magpie Usage Sidecar",
      host: "magpie",
      hostLabel: "Magpie",
      displayPath: displayHomePath(magpiePath, homeDir),
      exists: isReadableFile(magpiePath),
      directoryCount: isReadableFile(magpiePath) ? 1 : 0,
      conversationFileCount: isReadableFile(magpiePath) ? 1 : 0,
      transcriptFileCount: 0,
      syncMode: "backfill",
      hookStatus: "not_applicable",
      syncedTokenRows: persisted?.magpieRows,
      lastSyncedAt: persisted?.magpieLastTimestamp ?? null,
    });
  }

  return entries;
}
