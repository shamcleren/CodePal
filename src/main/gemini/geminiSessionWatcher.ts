import fs from "node:fs";
import path from "node:path";
import {
  normalizeGeminiSessionDoc,
  type GeminiSessionDoc,
} from "../../adapters/gemini/normalizeGeminiLogEvent";
import type { SessionEvent } from "../session/sessionStore";
import { ACTIVE_SESSION_STALENESS_MS } from "../session/sessionStore";
import { createAdaptivePollScheduler } from "../session/createAdaptivePollScheduler";
import type { TokenUsageWrite, UsageSnapshot } from "../../shared/usageTypes";

type GeminiSessionWatcherOptions = {
  tmpRoot: string;
  onEvent: (event: SessionEvent) => void;
  onUsageSnapshot?: (snapshot: UsageSnapshot) => void;
  onTokenUsage?: (entry: TokenUsageWrite) => void;
  pollIntervalMs?: number;
  initialBootstrapLookbackMs?: number;
};

async function listGeminiChatFiles(
  tmpRoot: string,
): Promise<Array<{ filePath: string; mtimeMs: number; size: number; projectDir: string }>> {
  let projectDirs: fs.Dirent[];
  try {
    projectDirs = await fs.promises.readdir(tmpRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  const results: Array<{ filePath: string; mtimeMs: number; size: number; projectDir: string }> = [];
  for (const dir of projectDirs) {
    if (!dir.isDirectory()) continue;
    const projectDir = path.join(tmpRoot, dir.name);
    const chatsDir = path.join(projectDir, "chats");
    let chatEntries: fs.Dirent[];
    try {
      chatEntries = await fs.promises.readdir(chatsDir, { withFileTypes: true });
    } catch {
      continue;
    }
    const candidates = chatEntries.filter(
      (entry) => entry.isFile() && entry.name.endsWith(".json") && entry.name.startsWith("session-"),
    );
    const stats = await Promise.all(
      candidates.map(async (entry) => {
        const fullPath = path.join(chatsDir, entry.name);
        const stat = await fs.promises.stat(fullPath).catch(() => null);
        return stat?.isFile()
          ? { filePath: fullPath, mtimeMs: stat.mtimeMs, size: stat.size, projectDir }
          : null;
      }),
    );
    for (const item of stats) {
      if (item) results.push(item);
    }
  }
  return results.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, 12);
}

async function readAdjacentProjectRoot(projectDir: string): Promise<string | undefined> {
  const marker = path.join(projectDir, ".project_root");
  try {
    const content = (await fs.promises.readFile(marker, "utf8")).trim();
    return content || undefined;
  } catch {
    return undefined;
  }
}

export function createGeminiSessionWatcher(options: GeminiSessionWatcherOptions) {
  const pollIntervalMs = options.pollIntervalMs ?? 2000;
  const initialBootstrapLookbackMs =
    options.initialBootstrapLookbackMs ?? ACTIVE_SESSION_STALENESS_MS;
  const fileSignatures = new Map<string, string>();
  const projectRootCache = new Map<string, string | undefined>();
  const emittedTokenKeys = new Set<string>();
  let didInitialBootstrap = false;
  let pendingPoll: Promise<boolean> | undefined;

  const scheduler = createAdaptivePollScheduler({
    poll: () => api.pollOnce(),
    fastIntervalMs: pollIntervalMs,
    maxIntervalMs: pollIntervalMs * 4,
    onError: (error) => {
      console.error("[CodePal Gemini] poll failed:", (error as Error).message);
    },
  });

  async function pollSessions(): Promise<boolean> {
    const files = await listGeminiChatFiles(options.tmpRoot);
    const initialCutoffMs = didInitialBootstrap
      ? null
      : Number.isFinite(initialBootstrapLookbackMs)
        ? Date.now() - initialBootstrapLookbackMs
        : null;

    let hadActivity = false;
    for (const item of files) {
      if (initialCutoffMs !== null && item.mtimeMs < initialCutoffMs) {
        continue;
      }
      const signature = `${item.mtimeMs}:${item.size}`;
      if (fileSignatures.get(item.filePath) === signature) {
        continue;
      }
      fileSignatures.set(item.filePath, signature);

      let doc: GeminiSessionDoc;
      try {
        const parsed = JSON.parse(await fs.promises.readFile(item.filePath, "utf8")) as unknown;
        if (!parsed || typeof parsed !== "object") continue;
        doc = parsed as GeminiSessionDoc;
      } catch {
        continue;
      }

      let projectPath: string | undefined;
      if (projectRootCache.has(item.projectDir)) {
        projectPath = projectRootCache.get(item.projectDir);
      } else {
        projectPath = await readAdjacentProjectRoot(item.projectDir);
        projectRootCache.set(item.projectDir, projectPath);
      }

      const normalized = normalizeGeminiSessionDoc({
        doc,
        filePath: item.filePath,
        projectPath,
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
