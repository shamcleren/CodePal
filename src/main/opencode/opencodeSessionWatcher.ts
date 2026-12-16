import fs from "node:fs";
import path from "node:path";
import {
  normalizeOpenCodeSession,
  type OpenCodeMessageDoc,
  type OpenCodePartDoc,
  type OpenCodeSessionDoc,
} from "../../adapters/opencode/normalizeOpenCodeEvent";
import type { SessionEvent } from "../session/sessionStore";
import { ACTIVE_SESSION_STALENESS_MS } from "../session/sessionStore";
import { createAdaptivePollScheduler } from "../session/createAdaptivePollScheduler";
import { listRecentSessionFiles } from "../session/sessionFileIO";
import type { TokenUsageWrite, UsageSnapshot } from "../../shared/usageTypes";

type OpenCodeSessionWatcherOptions = {
  storageRoot: string;
  onEvent: (event: SessionEvent) => void;
  onUsageSnapshot?: (snapshot: UsageSnapshot) => void;
  onTokenUsage?: (entry: TokenUsageWrite) => void;
  pollIntervalMs?: number;
  initialBootstrapLookbackMs?: number;
};

type DirSnapshot = {
  files: Array<{ filePath: string; id: string; mtimeMs: number; size: number }>;
  maxMtime: number;
  signature: string;
};

async function readJsonFile<T>(filePath: string): Promise<T | null> {
  try {
    const parsed = JSON.parse(await fs.promises.readFile(filePath, "utf8")) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as T) : null;
  } catch {
    return null;
  }
}

async function statJsonDirectory(dirPath: string): Promise<DirSnapshot> {
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
  } catch {
    return { files: [], maxMtime: 0, signature: "0:0:0" };
  }
  const files: DirSnapshot["files"] = [];
  let maxMtime = 0;
  let totalSize = 0;
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    const fullPath = path.join(dirPath, entry.name);
    const stat = await fs.promises.stat(fullPath).catch(() => null);
    if (!stat?.isFile()) continue;
    if (stat.mtimeMs > maxMtime) maxMtime = stat.mtimeMs;
    totalSize += stat.size;
    files.push({
      filePath: fullPath,
      id: entry.name.slice(0, -5),
      mtimeMs: stat.mtimeMs,
      size: stat.size,
    });
  }
  return {
    files,
    maxMtime,
    signature: `${files.length}:${maxMtime}:${totalSize}`,
  };
}

async function loadJsonFiles<T>(files: DirSnapshot["files"]): Promise<T[]> {
  const items: T[] = [];
  for (const file of files) {
    const parsed = await readJsonFile<T>(file.filePath);
    if (parsed) items.push(parsed);
  }
  return items;
}

export function createOpenCodeSessionWatcher(options: OpenCodeSessionWatcherOptions) {
  const pollIntervalMs = options.pollIntervalMs ?? 2000;
  const initialBootstrapLookbackMs =
    options.initialBootstrapLookbackMs ?? ACTIVE_SESSION_STALENESS_MS;
  const sessionSignatures = new Map<string, string>();
  const sessionIdByPath = new Map<string, { mtimeMs: number; size: number; id: string }>();
  const emittedTokenKeys = new Set<string>();
  let didInitialBootstrap = false;
  let pendingPoll: Promise<boolean> | undefined;

  const scheduler = createAdaptivePollScheduler({
    poll: () => api.pollOnce(),
    fastIntervalMs: pollIntervalMs,
    maxIntervalMs: pollIntervalMs * 4,
    onError: (error) => {
      console.error("[CodePal OpenCode] poll failed:", (error as Error).message);
    },
  });

  async function pollSessions(): Promise<boolean> {
    const sessionRoot = path.join(options.storageRoot, "session");
    const messageRoot = path.join(options.storageRoot, "message");
    const partRoot = path.join(options.storageRoot, "part");
    const files = await listRecentSessionFiles(sessionRoot, 12, (filePath) =>
      filePath.endsWith(".json"),
    );
    const initialCutoffMs = didInitialBootstrap
      ? null
      : Number.isFinite(initialBootstrapLookbackMs)
        ? Date.now() - initialBootstrapLookbackMs
        : null;

    let hadActivity = false;
    for (const { filePath, stat } of files) {
      const sessionMtime = stat.mtimeMs;
      let sessionDoc: OpenCodeSessionDoc | null = null;
      const cachedId = sessionIdByPath.get(filePath);
      let sessionId: string | undefined;
      if (cachedId && cachedId.mtimeMs === sessionMtime && cachedId.size === stat.size) {
        sessionId = cachedId.id;
      } else {
        sessionDoc = await readJsonFile<OpenCodeSessionDoc>(filePath);
        if (!sessionDoc?.id) continue;
        sessionId = sessionDoc.id;
        sessionIdByPath.set(filePath, { mtimeMs: sessionMtime, size: stat.size, id: sessionId });
      }

      // Check directory mtimes/sizes via stat only before reading any message or part JSON files.
      const msgDir = path.join(messageRoot, sessionId);
      const msgSnap = await statJsonDirectory(msgDir);
      let partMaxMtime = 0;
      const partSnaps = new Map<string, DirSnapshot>();
      const partSigParts: string[] = [];
      for (const msgFile of msgSnap.files) {
        const partSnap = await statJsonDirectory(path.join(partRoot, msgFile.id));
        if (partSnap.maxMtime > partMaxMtime) partMaxMtime = partSnap.maxMtime;
        if (partSnap.files.length > 0) {
          partSnaps.set(msgFile.id, partSnap);
          partSigParts.push(`${msgFile.id}=${partSnap.signature}`);
        }
      }

      const signature = `${sessionMtime}:${stat.size}|${msgSnap.signature}|${partSigParts.join(",")}`;
      if (sessionSignatures.get(sessionId) === signature) {
        continue;
      }

      if (!sessionDoc) {
        sessionDoc = await readJsonFile<OpenCodeSessionDoc>(filePath);
        if (!sessionDoc?.id) continue;
      }

      const effectiveMtime = Math.max(
        sessionMtime,
        msgSnap.maxMtime,
        partMaxMtime,
        sessionDoc.time?.updated ?? 0,
      );
      if (initialCutoffMs !== null && effectiveMtime < initialCutoffMs) {
        sessionSignatures.set(sessionId, signature);
        continue;
      }

      const messages = await loadJsonFiles<OpenCodeMessageDoc>(msgSnap.files);
      const partsByMessageId = new Map<string, OpenCodePartDoc[]>();
      for (const msg of messages) {
        if (!msg.id) continue;
        const partSnap = partSnaps.get(msg.id) ?? (await statJsonDirectory(path.join(partRoot, msg.id)));
        if (partSnap.files.length > 0) {
          const loadedParts = await loadJsonFiles<OpenCodePartDoc>(partSnap.files);
          if (loadedParts.length > 0) {
            partsByMessageId.set(msg.id, loadedParts);
          }
        }
      }

      sessionSignatures.set(sessionId, signature);

      const normalized = normalizeOpenCodeSession({
        session: sessionDoc,
        messages,
        partsByMessageId,
      });
      if (!normalized) continue;

      hadActivity = true;
      options.onEvent(normalized.event);
      if (normalized.usageSnapshot) {
        options.onUsageSnapshot?.(normalized.usageSnapshot);
      }
      for (const write of normalized.tokenWrites) {
        if (write.sourceKey && emittedTokenKeys.has(write.sourceKey)) continue;
        if (write.sourceKey) emittedTokenKeys.add(write.sourceKey);
        options.onTokenUsage?.(write);
      }
    }

    didInitialBootstrap = true;
    return hadActivity;
  }

  const api = {
    pollOnce() {
      pendingPoll ??= pollSessions().finally(() => {
        pendingPoll = undefined;
      });
      return pendingPoll;
    },
    start() {
      scheduler.start();
    },
    stop() {
      scheduler.stop();
    },
  };

  return api;
}
