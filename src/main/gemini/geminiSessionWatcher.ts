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

function listGeminiChatFiles(tmpRoot: string): Array<{ filePath: string; mtimeMs: number; size: number; projectDir: string }> {
  if (!fs.existsSync(tmpRoot)) return [];
  const results: Array<{ filePath: string; mtimeMs: number; size: number; projectDir: string }> = [];
  let projectDirs: fs.Dirent[];
  try {
    projectDirs = fs.readdirSync(tmpRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const dir of projectDirs) {
    if (!dir.isDirectory()) continue;
    const projectDir = path.join(tmpRoot, dir.name);
    const chatsDir = path.join(projectDir, "chats");
    if (!fs.existsSync(chatsDir)) continue;
    let chatEntries: fs.Dirent[];
    try {
      chatEntries = fs.readdirSync(chatsDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of chatEntries) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      if (!entry.name.startsWith("session-")) continue;
      const fullPath = path.join(chatsDir, entry.name);
      try {
        const stat = fs.statSync(fullPath);
        results.push({
          filePath: fullPath,
          mtimeMs: stat.mtimeMs,
          size: stat.size,
          projectDir,
        });
      } catch {
        continue;
      }
    }
  }
  return results.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, 12);
}

function readAdjacentProjectRoot(projectDir: string): string | undefined {
  const marker = path.join(projectDir, ".project_root");
  if (!fs.existsSync(marker)) return undefined;
  try {
    const content = fs.readFileSync(marker, "utf8").trim();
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
  const emittedTokenKeys = new Set<string>();
  let didInitialBootstrap = false;

  const scheduler = createAdaptivePollScheduler({
    poll: () => api.pollOnce(),
    fastIntervalMs: pollIntervalMs,
    maxIntervalMs: pollIntervalMs * 4,
    onError: (error) => {
      console.error("[CodePal Gemini] poll failed:", (error as Error).message);
    },
  });

  const api = {
    async pollOnce(): Promise<boolean> {
      const files = listGeminiChatFiles(options.tmpRoot);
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
          const parsed = JSON.parse(fs.readFileSync(item.filePath, "utf8")) as unknown;
          if (!parsed || typeof parsed !== "object") continue;
          doc = parsed as GeminiSessionDoc;
        } catch {
          continue;
        }

        const projectPath = readAdjacentProjectRoot(item.projectDir);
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
