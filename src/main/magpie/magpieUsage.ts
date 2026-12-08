import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import type { TokenUsageWrite } from "../../shared/usageTypes";
import { resolveProjectAttribution } from "../history/projectAttribution";

/**
 * magpie is a local model gateway. Some providers it routes Codex to (Cursor today) never send
 * usage back to Codex, so Codex logs those requests as zero tokens while magpie still records
 * what the upstream billed. CodePal only fills those holes: a magpie row is imported when Codex
 * logged the very same response id with zero usage. Every other request is already counted from
 * Codex's own session files, so importing it again would double count.
 */
export const MAGPIE_USAGE_SOURCE_KIND = "magpie-usage";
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

type UsageWriter = { writeTokenUsage: (entry: TokenUsageWrite) => void };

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

/** Backfill: `zeroResponses` comes from the Codex import, which already reads every session file. */
export async function importMagpieGapUsage(
  writer: UsageWriter,
  filePath: string,
  zeroResponses: Map<string, CodexZeroUsageResponse>,
): Promise<number> {
  if (zeroResponses.size === 0 || !fs.existsSync(filePath)) return 0;
  let rows = 0;
  await readMagpieCandidates(filePath, 0, (candidate) => {
    const codex = zeroResponses.get(candidate.responseId);
    if (!codex) return;
    writer.writeTokenUsage(magpieTokenUsageWrite(candidate, codex));
    rows += 1;
  });
  return rows;
}

function findCodexSessionFile(root: string, sessionId: string): string | null {
  const stack = [root];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile() && entry.name.endsWith(`${sessionId}.jsonl`)) return full;
    }
  }
  return null;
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
 * Live refresh: follows magpie's log from its current end and fills Codex zero-usage holes as
 * they appear. A row whose Codex record is not written yet is retried for a while.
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
      let rows = 0;
      for (const [session, rowsForSession] of bySession) {
        let codexFile = sessionFiles.get(session) ?? null;
        if (!codexFile || !fs.existsSync(codexFile)) {
          codexFile = findCodexSessionFile(options.codexSessionsPath, session);
          if (codexFile) sessionFiles.set(session, codexFile);
        }
        const records = codexFile ? readCodexUsageRecords(codexFile, session) : null;
        for (const candidate of rowsForSession) {
          const codex = records?.zero.get(candidate.responseId);
          if (codex) {
            writer.writeTokenUsage(magpieTokenUsageWrite(candidate, codex));
            rows += 1;
          } else if (!records?.seen.has(candidate.responseId) && now() - candidate.timestamp < PENDING_RETRY_MS) {
            stillPending.push(candidate);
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
