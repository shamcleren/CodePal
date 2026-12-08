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
import type { TokenUsageWrite, UsageSnapshot } from "../../shared/usageTypes";

type OpenCodeSessionWatcherOptions = {
  storageRoot: string;
  onEvent: (event: SessionEvent) => void;
  onUsageSnapshot?: (snapshot: UsageSnapshot) => void;
  onTokenUsage?: (entry: TokenUsageWrite) => void;
  pollIntervalMs?: number;
  initialBootstrapLookbackMs?: number;
};

function readJsonFile<T>(filePath: string): T | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as T) : null;
  } catch {
    return null;
  }
}

function listRecentSessionFiles(sessionDir: string): string[] {
  if (!fs.existsSync(sessionDir)) return [];
  const files: Array<{ filePath: string; mtimeMs: number }> = [];
  const stack = [sessionDir];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) continue;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile() && entry.name.endsWith(".json")) {
        try {
          files.push({ filePath: fullPath, mtimeMs: fs.statSync(fullPath).mtimeMs });
        } catch {
          // ignore disappeared file
        }
      }
    }
  }
  return files
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, 12)
    .map((item) => item.filePath);
}

function loadJsonDirectory<T>(dirPath: string): { items: T[]; maxMtime: number } {
  if (!fs.existsSync(dirPath)) return { items: [], maxMtime: 0 };
  const items: T[] = [];
  let maxMtime = 0;
  try {
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      const fullPath = path.join(dirPath, entry.name);
      try {
        const mtime = fs.statSync(fullPath).mtimeMs;
        if (mtime > maxMtime) maxMtime = mtime;
      } catch {
        continue;
      }
      const parsed = readJsonFile<T>(fullPath);
      if (parsed) items.push(parsed);
    }
  } catch {
    return { items: [], maxMtime: 0 };
  }
  return { items, maxMtime };
}

export function createOpenCodeSessionWatcher(options: OpenCodeSessionWatcherOptions) {
  const pollIntervalMs = options.pollIntervalMs ?? 2000;
  const initialBootstrapLookbackMs =
    options.initialBootstrapLookbackMs ?? ACTIVE_SESSION_STALENESS_MS;
  const sessionSignatures = new Map<string, string>();
  const emittedTokenKeys = new Set<string>();
  let didInitialBootstrap = false;

  const scheduler = createAdaptivePollScheduler({
    poll: () => api.pollOnce(),
    fastIntervalMs: pollIntervalMs,
    maxIntervalMs: pollIntervalMs * 4,
    onError: (error) => {
      console.error("[CodePal OpenCode] poll failed:", (error as Error).message);
    },
  });

  const api = {
    async pollOnce(): Promise<boolean> {
      const sessionRoot = path.join(options.storageRoot, "session");
      const messageRoot = path.join(options.storageRoot, "message");
      const partRoot = path.join(options.storageRoot, "part");
      const files = listRecentSessionFiles(sessionRoot);
      const initialCutoffMs = didInitialBootstrap
        ? null
        : Number.isFinite(initialBootstrapLookbackMs)
          ? Date.now() - initialBootstrapLookbackMs
          : null;

      let hadActivity = false;
      for (const filePath of files) {
        let sessionMtime = 0;
        try {
          sessionMtime = fs.statSync(filePath).mtimeMs;
        } catch {
          continue;
        }
        const sessionDoc = readJsonFile<OpenCodeSessionDoc>(filePath);
        if (!sessionDoc?.id) continue;

        const msgDir = path.join(messageRoot, sessionDoc.id);
        const { items: messages, maxMtime: msgMtime } = loadJsonDirectory<OpenCodeMessageDoc>(msgDir);
        const partsByMessageId = new Map<string, OpenCodePartDoc[]>();
        let partMtime = 0;
        for (const msg of messages) {
          if (!msg.id) continue;
          const partDir = path.join(partRoot, msg.id);
          const loadedParts = loadJsonDirectory<OpenCodePartDoc>(partDir);
          if (loadedParts.maxMtime > partMtime) partMtime = loadedParts.maxMtime;
          if (loadedParts.items.length > 0) {
            partsByMessageId.set(msg.id, loadedParts.items);
          }
        }

        const effectiveMtime = Math.max(sessionMtime, msgMtime, partMtime, sessionDoc.time?.updated ?? 0);
        if (initialCutoffMs !== null && effectiveMtime < initialCutoffMs) {
          continue;
        }

        const signature = `${sessionMtime}:${msgMtime}:${partMtime}:${messages.length}`;
        if (sessionSignatures.get(sessionDoc.id) === signature) {
          continue;
        }
        sessionSignatures.set(sessionDoc.id, signature);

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
