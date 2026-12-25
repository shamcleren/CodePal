import fs from "node:fs";
import path from "node:path";
import type { SessionStatus } from "../../shared/sessionTypes";
import type { TokenUsageWrite, UsageSnapshot } from "../../shared/usageTypes";
import type { SessionEvent } from "../session/sessionStore";
import { ACTIVE_SESSION_STALENESS_MS } from "../session/sessionStore";
import { createAdaptivePollScheduler } from "../session/createAdaptivePollScheduler";
import { resolveProjectAttribution } from "../history/projectAttribution";
import {
  discoverAntigravityRoots,
  orcaAgySessionsParentDir,
  type DiscoveredDataRoot,
} from "../sources/dataSourceRegistry";
import {
  createAntigravitySubagentResolver,
  readAntigravityConversationUsage,
  type AntigravityConversationUsage,
} from "./antigravityUsage";
import {
  antigravityTranscriptPath,
  buildAntigravitySubagentDelegationItem,
  readAntigravityTranscript,
  type AntigravityTranscriptRead,
} from "./antigravityTranscript";

const DEFAULT_POLL_INTERVAL_MS = 2_000;
const MAX_POLL_INTERVAL_MS = 8_000;
const ROOT_DISCOVERY_TTL_MS = 10_000;
const RUNNING_ACTIVITY_WINDOW_MS = 90_000;
const CONVERSATION_ID_RE = /^[A-Za-z0-9-]+$/;

type AntigravitySessionWatcherOptions = {
  homeDir: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  onEvent: (event: SessionEvent) => void;
  onUsageSnapshot?: (snapshot: UsageSnapshot) => void;
  onTokenUsage?: (entry: TokenUsageWrite) => void;
  onUsageSummary?: (summary: NonNullable<AntigravityConversationUsage["summary"]> & { agent: string }) => void;
  pollIntervalMs?: number;
  initialBootstrapLookbackMs?: number;
  now?: () => number;
};

type TranscriptCursor = {
  offset: number;
  size: number;
  mtimeMs: number;
};

function safeStat(target: string): fs.Stats | null {
  try {
    return fs.statSync(target);
  } catch {
    return null;
  }
}

function fileWalSignature(filePath: string): { signature: string; latestMtimeMs: number } | null {
  const stat = safeStat(filePath);
  if (!stat?.isFile()) return null;
  const wal = safeStat(`${filePath}-wal`);
  const walMtime = wal?.mtimeMs ?? 0;
  const walSize = wal?.size ?? 0;
  return {
    signature: `${Math.trunc(stat.mtimeMs)}:${stat.size}:${Math.trunc(walMtime)}:${walSize}`,
    latestMtimeMs: Math.max(stat.mtimeMs, walMtime),
  };
}

function inferAntigravityStatus(read: AntigravityTranscriptRead, nowMs: number): SessionStatus {
  const lastTs = read.lastTimestamp ?? 0;
  const isFresh = lastTs > 0 && nowMs - lastTs <= RUNNING_ACTIVITY_WINDOW_MS;
  if (read.lastEventType === "ERROR_MESSAGE") {
    return "error";
  }
  if ((read.pendingToolCalls ?? 0) > 0 && isFresh) {
    return "running";
  }
  if (isFresh && (read.lastEventType === "USER_INPUT" || read.lastEventType === "GENERIC")) {
    return "running";
  }
  return "completed";
}

function summarizeTokens(entries: TokenUsageWrite[]): {
  input: number;
  output: number;
  cachedInput: number;
  total: number;
  model?: string;
  updatedAt: number;
} {
  let input = 0;
  let output = 0;
  let cachedInput = 0;
  let cacheCreation = 0;
  let updatedAt = 0;
  let model: string | undefined;
  for (const entry of entries) {
    input += entry.inputTokens ?? 0;
    output += entry.outputTokens ?? 0;
    cachedInput += entry.cacheReadTokens ?? 0;
    cacheCreation += entry.cacheCreationTokens ?? 0;
    if (entry.timestamp >= updatedAt) {
      updatedAt = entry.timestamp;
      if (entry.model) model = entry.model;
    }
  }
  return {
    input,
    output,
    cachedInput,
    total: input + output + cachedInput + cacheCreation,
    model,
    updatedAt,
  };
}

/**
 * Lightweight, incremental file watcher for Antigravity data roots — including
 * isolated workbench directories (such as Orca's `agy-sessions/*`) where the host
 * overrides `settings.json` hooks and CodePal receives no hook events.
 *
 * Uses parent-dir + per-root mtime pruning and cached `conversation_summaries.db`
 * fingerprints so dozens of isolated session directories cost near-zero CPU when idle.
 */
export function createAntigravitySessionWatcher(options: AntigravitySessionWatcherOptions) {
  const now = options.now ?? Date.now;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const initialBootstrapLookbackMs =
    options.initialBootstrapLookbackMs ?? ACTIVE_SESSION_STALENESS_MS;
  const resolver = createAntigravitySubagentResolver(options.homeDir, 5_000, {
    env: options.env,
    platform: options.platform,
  });

  let bootstrapped = false;
  let cachedRoots: DiscoveredDataRoot[] = [];
  let lastRootDiscoveryAt = 0;
  let lastOrcaParentMtimeMs = -1;

  const transcriptCursors = new Map<string, TranscriptCursor>();
  const dbSignatures = new Map<string, string>();
  const brainDirMtimes = new Map<string, number>();
  const convDirMtimes = new Map<string, number>();

  function getRoots(force = false): DiscoveredDataRoot[] {
    const currentNow = now();
    const orcaParent = orcaAgySessionsParentDir({
      homeDir: options.homeDir,
      env: options.env,
      platform: options.platform,
    });
    const orcaStat = safeStat(orcaParent);
    const orcaMtime = orcaStat?.mtimeMs ?? -1;
    const orcaDirChanged = orcaMtime !== lastOrcaParentMtimeMs;

    if (
      !force &&
      !orcaDirChanged &&
      cachedRoots.length > 0 &&
      currentNow - lastRootDiscoveryAt < ROOT_DISCOVERY_TTL_MS
    ) {
      return cachedRoots;
    }
    cachedRoots = discoverAntigravityRoots({
      homeDir: options.homeDir,
      env: options.env,
      platform: options.platform,
    });
    lastRootDiscoveryAt = currentNow;
    lastOrcaParentMtimeMs = orcaMtime;
    return cachedRoots;
  }

  function scanRootTranscripts(
    root: DiscoveredDataRoot,
    currentNow: number,
    isBootstrap: boolean,
  ): boolean {
    const brainDir = path.join(root.path, "brain");
    const brainStat = safeStat(brainDir);
    if (!brainStat?.isDirectory()) return false;

    const prevDirMtime = brainDirMtimes.get(brainDir);
    // On non-bootstrap polls, if a root has no tracked active transcripts and its brain dir
    // hasn't been touched recently, skip listing only when root itself is old.
    if (
      !isBootstrap &&
      prevDirMtime !== undefined &&
      prevDirMtime === brainStat.mtimeMs &&
      currentNow - brainStat.mtimeMs > initialBootstrapLookbackMs
    ) {
      // Still check already-tracked active files below via direct stat, without readdir.
      let activeChanged = false;
      const prefix = `${brainDir}${path.sep}`;
      for (const [filePath, cursor] of transcriptCursors.entries()) {
        if (!filePath.startsWith(prefix)) continue;
        const stat = safeStat(filePath);
        if (!stat?.isFile()) continue;
        if (stat.size === cursor.size && stat.mtimeMs === cursor.mtimeMs) continue;
        const rel = filePath.slice(prefix.length);
        const cid = rel.split(path.sep)[0];
        if (cid && CONVERSATION_ID_RE.test(cid)) {
          if (processTranscriptFile(root, cid, filePath, stat, currentNow)) {
            activeChanged = true;
          }
        }
      }
      return activeChanged;
    }

    brainDirMtimes.set(brainDir, brainStat.mtimeMs);
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(brainDir, { withFileTypes: true });
    } catch {
      return false;
    }

    let hadActivity = false;
    for (const entry of entries) {
      if (!entry.isDirectory() || !CONVERSATION_ID_RE.test(entry.name)) continue;
      const conversationId = entry.name;
      const filePath = antigravityTranscriptPath(root.path, conversationId);
      const stat = safeStat(filePath);
      if (!stat?.isFile()) continue;

      const cursor = transcriptCursors.get(filePath);
      if (!cursor) {
        if (currentNow - stat.mtimeMs > initialBootstrapLookbackMs) {
          // Record cursor at EOF so old archived transcripts are handled by backfill, not live watcher.
          transcriptCursors.set(filePath, { offset: stat.size, size: stat.size, mtimeMs: stat.mtimeMs });
          continue;
        }
      } else if (cursor.size === stat.size && cursor.mtimeMs === stat.mtimeMs) {
        continue;
      }

      if (processTranscriptFile(root, conversationId, filePath, stat, currentNow)) {
        hadActivity = true;
      }
    }
    return hadActivity;
  }

  function processTranscriptFile(
    root: DiscoveredDataRoot,
    conversationId: string,
    filePath: string,
    stat: fs.Stats,
    currentNow: number,
  ): boolean {
    const cursor = transcriptCursors.get(filePath);
    const meta = resolver.resolveForRoot(root.path, conversationId);
    const rootParentId = meta?.rootParentConversationId;

    if (rootParentId) {
      const fullRead = readAntigravityTranscript(filePath, conversationId, 0);
      transcriptCursors.set(filePath, {
        offset: fullRead.nextOffset,
        size: stat.size,
        mtimeMs: stat.mtimeMs,
      });
      const delegation = buildAntigravitySubagentDelegationItem({
        subagentId: conversationId,
        rootParentId,
        read: fullRead,
        meta,
      });
      if (!delegation) return false;
      const parentMeta = resolver.resolveForRoot(root.path, rootParentId);
      const project = resolveProjectAttribution({
        workspacePath: parentMeta?.workspacePath ?? meta?.workspacePath,
      });
      options.onEvent({
        sessionId: `antigravity:${rootParentId}`,
        tool: "antigravity",
        status: "running",
        ...(parentMeta?.title?.trim() ? { title: parentMeta.title.trim() } : {}),
        timestamp: fullRead.lastTimestamp ?? stat.mtimeMs,
        activityItems: [delegation],
        meta: {
          host: root.host,
          ...(project ? { workspacePath: project.projectPath } : {}),
        },
      });
      return true;
    }

    const startOffset = cursor ? cursor.offset : 0;
    const read = readAntigravityTranscript(filePath, conversationId, startOffset);
    transcriptCursors.set(filePath, {
      offset: read.nextOffset,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
    });
    if (read.items.length === 0) {
      return false;
    }

    const project = resolveProjectAttribution({ workspacePath: meta?.workspacePath });
    const title =
      meta?.title?.trim() ||
      read.firstPrompt?.replace(/\s+/g, " ").trim().slice(0, 160) ||
      undefined;
    const status = inferAntigravityStatus(read, currentNow);
    const latestTimestamp = read.lastTimestamp ?? stat.mtimeMs;

    options.onEvent({
      sessionId: `antigravity:${conversationId}`,
      tool: "antigravity",
      status,
      ...(title ? { title } : {}),
      timestamp: latestTimestamp,
      activityItems: read.items,
      meta: {
        host: root.host,
        ...(read.model ? { model: read.model } : {}),
        ...(project ? { workspacePath: project.projectPath } : {}),
      },
    });
    return true;
  }

  function scanRootUsageDbs(
    root: DiscoveredDataRoot,
    currentNow: number,
    isBootstrap: boolean,
  ): boolean {
    if (!options.onTokenUsage && !options.onUsageSnapshot) return false;
    const convDir = path.join(root.path, "conversations");
    const convStat = safeStat(convDir);
    if (!convStat?.isDirectory()) return false;

    const prevDirMtime = convDirMtimes.get(convDir);
    if (
      !isBootstrap &&
      prevDirMtime !== undefined &&
      prevDirMtime === convStat.mtimeMs &&
      currentNow - convStat.mtimeMs > initialBootstrapLookbackMs
    ) {
      // Still check tracked active DBs directly in case WAL changed without dir mtime change.
      let activeChanged = false;
      const prefix = `${convDir}${path.sep}`;
      for (const filePath of dbSignatures.keys()) {
        if (!filePath.startsWith(prefix)) continue;
        if (processUsageDb(root, filePath, currentNow, false)) {
          activeChanged = true;
        }
      }
      return activeChanged;
    }

    convDirMtimes.set(convDir, convStat.mtimeMs);
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(convDir, { withFileTypes: true });
    } catch {
      return false;
    }

    let hadActivity = false;
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".db")) continue;
      const filePath = path.join(convDir, entry.name);
      if (processUsageDb(root, filePath, currentNow, isBootstrap)) {
        hadActivity = true;
      }
    }
    return hadActivity;
  }

  function processUsageDb(
    root: DiscoveredDataRoot,
    filePath: string,
    currentNow: number,
    isBootstrap: boolean,
  ): boolean {
    const info = fileWalSignature(filePath);
    if (!info) return false;

    const prevSig = dbSignatures.get(filePath);
    if (prevSig === info.signature) return false;

    // On initial bootstrap, skip old DBs so startup backfill handles historical archives.
    if (isBootstrap && !prevSig && currentNow - info.latestMtimeMs > initialBootstrapLookbackMs) {
      dbSignatures.set(filePath, info.signature);
      return false;
    }

    dbSignatures.set(filePath, info.signature);
    const conversationId = path.basename(filePath, ".db");
    try {
      const meta = resolver.resolveForRoot(root.path, conversationId);
      const usage = readAntigravityConversationUsage(filePath, meta);
      if (usage.entries.length === 0) return false;

      if (options.onTokenUsage) {
        for (const entry of usage.entries) {
          options.onTokenUsage(entry);
        }
      }
      if (usage.summary && options.onUsageSummary) {
        options.onUsageSummary({ ...usage.summary, agent: "antigravity" });
      }
      if (options.onUsageSnapshot) {
        const totals = summarizeTokens(usage.entries);
        const sessionId = usage.entries[0]?.sessionId ?? `antigravity:${conversationId}`;
        options.onUsageSnapshot({
          agent: "antigravity",
          sessionId,
          source: "session-derived",
          updatedAt: totals.updatedAt || info.latestMtimeMs,
          ...(totals.model ? { title: totals.model } : {}),
          tokens: {
            input: totals.input,
            output: totals.output,
            cachedInput: totals.cachedInput,
            total: totals.total,
          },
          meta: {
            host: root.host,
            ...(totals.model ? { model: totals.model } : {}),
          },
        });
      }
      return true;
    } catch {
      // Fail open on transient SQLite lock or partial write.
      dbSignatures.delete(filePath);
      return false;
    }
  }

  async function pollOnce(): Promise<boolean> {
    const currentNow = now();
    const isBootstrap = !bootstrapped;
    bootstrapped = true;

    const roots = getRoots(isBootstrap);
    let hadActivity = false;
    for (const root of roots) {
      if (scanRootTranscripts(root, currentNow, isBootstrap)) {
        hadActivity = true;
      }
      if (scanRootUsageDbs(root, currentNow, isBootstrap)) {
        hadActivity = true;
      }
    }
    return hadActivity;
  }

  const scheduler = createAdaptivePollScheduler({
    poll: pollOnce,
    fastIntervalMs: pollIntervalMs,
    maxIntervalMs: Math.max(pollIntervalMs * 4, MAX_POLL_INTERVAL_MS),
    onError: (error) => {
      console.warn(
        "[CodePal Antigravity] watcher poll failed:",
        error instanceof Error ? error.message : String(error),
      );
    },
  });

  return {
    pollOnce,
    start() {
      scheduler.start();
    },
    stop() {
      scheduler.stop();
    },
  };
}
