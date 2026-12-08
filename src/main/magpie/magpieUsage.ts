import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import type { TokenUsageWrite } from "../../shared/usageTypes";
import { resolveProjectAttribution } from "../history/projectAttribution";

/**
 * magpie is a local model gateway that logs every Codex request it proxies. CodePal uses it to fill
 * two kinds of holes without double counting:
 * - Codex logged the very same response id with zero usage (Cursor never sends usage back).
 * - The whole Codex session is unknown to CodePal (rollout deleted, archived, or never written), so
 *   magpie is the only record. Sessions Codex already reports stay authoritative, so the dedupe is
 *   per session: once Codex knows a session, its magpie-only rows are dropped again.
 */
export const MAGPIE_USAGE_SOURCE_KIND = "magpie-usage";
export const MAGPIE_SESSION_SOURCE_KEY_PREFIX = "magpie-session:";
const PENDING_RETRY_MS = 15 * 60_000;

export type CodexZeroUsageResponse = {
  sessionId: string;
  model?: string;
  projectPath?: string;
  projectName?: string;
};

export type MagpieUsageCandidate = {
  responseId: string;
  session: string;
  model?: string;
  timestamp: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  reasoningTokens: number;
};

/** What the Codex import learned about requests and sessions, for deduping magpie rows. */
export type CodexUsageIndex = {
  zeroResponses: Map<string, CodexZeroUsageResponse>;
  seenResponses: Set<string>;
  sessions: Set<string>;
};

export function createCodexUsageIndex(): CodexUsageIndex {
  return { zeroResponses: new Map(), seenResponses: new Set(), sessions: new Set() };
}

type UsageWriter = {
  writeTokenUsage: (entry: TokenUsageWrite) => void;
  listTokenUsageSessionIds?: (agent: string, options?: { excludeSourceKeyPrefix?: string }) => string[];
  deleteTokenUsageBySourceKeyPrefix?: (agent: string, prefix: string, sessionIds: Iterable<string>) => number;
};

export function magpieUsageFilePath(homeDir: string): string {
  return path.join(homeDir, ".config", "magpie", "usage.jsonl");
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

/** A successful Codex request in magpie's usage log that carries tokens. */
export function magpieUsageCandidateFromLine(line: string): MagpieUsageCandidate | null {
  if (!line.includes('"agent":"codex"') || !line.includes('"response_id"')) return null;
  let entry: Record<string, unknown>;
  try {
    entry = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (entry.agent !== "codex" || entry.status !== 200) return null;
  const responseId = text(entry.response_id);
  const session = text(entry.session);
  const timestamp = typeof entry.t === "string" ? Date.parse(entry.t) : Number.NaN;
  if (!responseId || !session || !Number.isFinite(timestamp)) return null;
  const candidate: MagpieUsageCandidate = {
    responseId,
    session,
    model: text(entry.req) ?? text(entry.model),
    timestamp,
    inputTokens: count(entry.in),
    outputTokens: count(entry.out),
    cacheReadTokens: count(entry.cache_read),
    cacheCreationTokens: count(entry.cache_write),
    reasoningTokens: count(entry.reasoning),
  };
  const total = candidate.inputTokens + candidate.outputTokens + candidate.cacheReadTokens + candidate.cacheCreationTokens;
  return total > 0 ? candidate : null;
}

function isZeroUsage(usage: Record<string, unknown>): boolean {
  return Object.values(usage).every((value) => value === 0 || value === undefined || value === null);
}

/** A Codex `token_usage_record`, and whether it reported no usage at all. */
export function codexUsageRecordResponse(
  entry: Record<string, unknown>,
): { responseId: string; model?: string; zero: boolean } | null {
  if (entry.type !== "token_usage_record") return null;
  const payload = record(entry.payload);
  const usage = record(payload?.usage);
  const responseId = text(payload?.response_id);
  if (!payload || !usage || !responseId) return null;
  return { responseId, model: text(payload.model), zero: isZeroUsage(usage) };
}

export function magpieTokenUsageWrite(candidate: MagpieUsageCandidate, codex: CodexZeroUsageResponse): TokenUsageWrite {
  return {
    sessionId: codex.sessionId,
    agent: "codex",
    model: codex.model ?? candidate.model,
    timestamp: candidate.timestamp,
    inputTokens: candidate.inputTokens,
    outputTokens: candidate.outputTokens,
    cacheReadTokens: candidate.cacheReadTokens,
    cacheCreationTokens: candidate.cacheCreationTokens,
    reasoningTokens: candidate.reasoningTokens,
    sourceKind: MAGPIE_USAGE_SOURCE_KIND,
    sourceKey: `magpie:${candidate.responseId}`,
    ...(codex.projectPath ? { projectPath: codex.projectPath, projectName: codex.projectName } : {}),
  };
}

/** A request from a session Codex never reported; `codex/` is magpie's route prefix, not part of the model. */
export function magpieSessionTokenUsageWrite(candidate: MagpieUsageCandidate): TokenUsageWrite {
  return {
    sessionId: candidate.session,
    agent: "codex",
    model: candidate.model?.replace(/^codex\//, ""),
    timestamp: candidate.timestamp,
    inputTokens: candidate.inputTokens,
    outputTokens: candidate.outputTokens,
    cacheReadTokens: candidate.cacheReadTokens,
    cacheCreationTokens: candidate.cacheCreationTokens,
    reasoningTokens: candidate.reasoningTokens,
    sourceKind: MAGPIE_USAGE_SOURCE_KIND,
    sourceKey: `${MAGPIE_SESSION_SOURCE_KEY_PREFIX}${candidate.responseId}`,
  };
}

/** Codex sessions with their own usage in CodePal, plus `extra` (session files seen on disk). */
function knownCodexSessions(writer: UsageWriter, extra: Iterable<string> = []): Set<string> {
  const known = new Set(extra);
  const stored = writer.listTokenUsageSessionIds?.("codex", { excludeSourceKeyPrefix: MAGPIE_SESSION_SOURCE_KEY_PREFIX });
  for (const sessionId of stored ?? []) known.add(sessionId);
  return known;
}

/** Reads magpie's usage log from `start` and returns the byte offset after the last complete line. */
async function readMagpieCandidates(
  filePath: string,
  start: number,
  onCandidate: (candidate: MagpieUsageCandidate) => void,
): Promise<number> {
  const stream = fs.createReadStream(filePath, { start, encoding: "utf8" });
  const lines = readline.createInterface({ input: stream, crlfDelay: Infinity });
  let offset = start;
  for await (const line of lines) {
    offset += Buffer.byteLength(line, "utf8") + 1;
    const candidate = magpieUsageCandidateFromLine(line);
    if (candidate) onCandidate(candidate);
  }
  return offset;
}

/** Backfill: `index` comes from the Codex import, which already reads every session file. */
export async function importMagpieUsage(
  writer: UsageWriter,
  filePath: string,
  index: CodexUsageIndex,
): Promise<number> {
  if (!fs.existsSync(filePath)) return 0;
  const known = knownCodexSessions(writer, index.sessions);
  writer.deleteTokenUsageBySourceKeyPrefix?.("codex", MAGPIE_SESSION_SOURCE_KEY_PREFIX, known);
  let rows = 0;
  await readMagpieCandidates(filePath, 0, (candidate) => {
    const codex = index.zeroResponses.get(candidate.responseId);
    if (codex) {
      writer.writeTokenUsage(magpieTokenUsageWrite(candidate, codex));
    } else if (index.seenResponses.has(candidate.responseId) || known.has(candidate.session)) {
      return;
    } else {
      writer.writeTokenUsage(magpieSessionTokenUsageWrite(candidate));
    }
    rows += 1;
  });
  return rows;
}

/** One walk of the Codex sessions tree that resolves every wanted session id it can. */
function findCodexSessionFiles(root: string, sessionIds: Set<string>): Map<string, string> {
  const found = new Map<string, string>();
  if (sessionIds.size === 0) return found;
  const stack = [root];
  while (stack.length > 0 && found.size < sessionIds.size) {
    const dir = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
        continue;
      }
      const sessionId = entry.isFile() ? /([0-9a-f-]{36})\.jsonl$/i.exec(entry.name)?.[1] : undefined;
      if (sessionId && sessionIds.has(sessionId)) found.set(sessionId, full);
    }
  }
  return found;
}

function readCodexUsageRecords(filePath: string, sessionId: string) {
  const zero = new Map<string, CodexZeroUsageResponse>();
  const seen = new Set<string>();
  let project: ReturnType<typeof resolveProjectAttribution> = null;
  for (const line of fs.readFileSync(filePath, "utf8").split("\n")) {
    const isRecord = line.includes('"type":"token_usage_record"');
    if (!isRecord && !line.includes('"type":"turn_context"')) continue;
    let entry: Record<string, unknown>;
    try {
      entry = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (entry.type === "turn_context") {
      project = resolveProjectAttribution({ cwd: text(record(entry.payload)?.cwd) }) ?? project;
      continue;
    }
    const hit = codexUsageRecordResponse(entry);
    if (!hit) continue;
    seen.add(hit.responseId);
    if (hit.zero) zero.set(hit.responseId, { sessionId, model: hit.model, ...(project ?? {}) });
    else zero.delete(hit.responseId);
  }
  return { zero, seen };
}

/**
 * Live refresh: follows magpie's log from its current end and fills holes as they appear. A row
 * whose Codex record is not written yet is retried for a while; if no Codex session file shows up
 * by then and CodePal has no usage for that session, magpie's row is imported on its own.
 */
export function createMagpieUsageRefresher(options: {
  homeDir: string;
  codexSessionsPath: string;
  getWriter: () => UsageWriter | null;
  onImported: () => void;
  intervalMs?: number;
  now?: () => number;
}) {
  const filePath = magpieUsageFilePath(options.homeDir);
  const now = options.now ?? Date.now;
  const sessionFiles = new Map<string, string>();
  let offset: number | null = null;
  let pending: MagpieUsageCandidate[] = [];
  let running = false;
  let timer: ReturnType<typeof setInterval> | null = null;

  async function refreshNow(): Promise<number> {
    if (running) return 0;
    const writer = options.getWriter();
    let size: number;
    try {
      size = fs.statSync(filePath).size;
    } catch {
      return 0;
    }
    if (offset === null || size < offset) {
      offset = size;
      return 0;
    }
    if (!writer || (size === offset && pending.length === 0)) return 0;
    running = true;
    try {
      const candidates = pending;
      if (size > offset) offset = await readMagpieCandidates(filePath, offset, (candidate) => candidates.push(candidate));
      const bySession = new Map<string, MagpieUsageCandidate[]>();
      for (const candidate of candidates) bySession.set(candidate.session, [...(bySession.get(candidate.session) ?? []), candidate]);
      const stillPending: MagpieUsageCandidate[] = [];
      let known: Set<string> | null = null;
      let rows = 0;
      const missing = new Set(
        [...bySession.keys()].filter((session) => {
          const file = sessionFiles.get(session);
          if (file && fs.existsSync(file)) return false;
          sessionFiles.delete(session);
          return true;
        }),
      );
      for (const [session, file] of findCodexSessionFiles(options.codexSessionsPath, missing)) sessionFiles.set(session, file);
      for (const [session, rowsForSession] of bySession) {
        const codexFile = sessionFiles.get(session) ?? null;
        const records = codexFile ? readCodexUsageRecords(codexFile, session) : null;
        for (const candidate of rowsForSession) {
          const codex = records?.zero.get(candidate.responseId);
          const fresh = now() - candidate.timestamp < PENDING_RETRY_MS;
          if (codex) {
            writer.writeTokenUsage(magpieTokenUsageWrite(candidate, codex));
            rows += 1;
          } else if (records) {
            if (fresh && !records.seen.has(candidate.responseId)) stillPending.push(candidate);
          } else if (fresh) {
            stillPending.push(candidate);
          } else if (!(known ??= knownCodexSessions(writer)).has(session)) {
            writer.writeTokenUsage(magpieSessionTokenUsageWrite(candidate));
            rows += 1;
          }
        }
      }
      pending = stillPending;
      if (rows > 0) options.onImported();
      return rows;
    } catch (error) {
      console.warn("[CodePal Usage] magpie refresh failed:", error instanceof Error ? error.message : String(error));
      return 0;
    } finally {
      running = false;
    }
  }

  return {
    refreshNow,
    start() {
      if (timer !== null) return;
      void refreshNow();
      timer = setInterval(() => void refreshNow(), options.intervalMs ?? 60_000);
    },
    dispose() {
      if (timer !== null) clearInterval(timer);
      timer = null;
    },
  };
}
