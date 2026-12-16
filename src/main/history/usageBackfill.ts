import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import type { TokenUsageWrite, UsageImportStatus } from "../../shared/usageTypes";
import { codexCacheWriteTokens, codexInputTokensForStorage, makeCodexTokenUsageSourceKey } from "../codex/codexUsage";
import {
  listAntigravityConversationFiles,
  readAntigravityConversationMeta,
  readAntigravityConversationUsage,
} from "../antigravity/antigravityUsage";
import { importAntigravityTranscripts } from "../antigravity/antigravityTranscript";
import { type ProjectAttribution } from "../../shared/projectAttribution";
import {
  codexUsageRecordResponse,
  createCodexUsageIndex,
  importMagpieUsage,
  type CodexUsageIndex,
} from "../magpie/magpieUsage";
import type { createHistoryStore } from "./historyStore";
import { resolveProjectAttribution } from "./projectAttribution";

type HistoryStoreForBackfill = Pick<
  ReturnType<typeof createHistoryStore>,
  "writeTokenUsage" | "writeUsageSessionSummary" | "setUsageImportStatus"
> &
  Partial<
    Pick<
      ReturnType<typeof createHistoryStore>,
      | "runInTransaction"
      | "repairTokenUsageProjectAttribution"
      | "listTokenUsageSessionIds"
      | "deleteTokenUsageBySourceKeyPrefix"
      | "writeSessionEvent"
      | "getHistoryMetaValue"
      | "setHistoryMetaValue"
    >
  >;

const BACKFILL_FILE_INDEX_KEY = "usageBackfill.fileIndex.v1";

function loadBackfillFileIndex(store: HistoryStoreForBackfill): Record<string, string> {
  const raw = store.getHistoryMetaValue?.(BACKFILL_FILE_INDEX_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, string>)
      : {};
  } catch {
    return {};
  }
}

function saveBackfillFileIndex(
  store: HistoryStoreForBackfill,
  index: Record<string, string>,
): void {
  store.setHistoryMetaValue?.(BACKFILL_FILE_INDEX_KEY, JSON.stringify(index));
}

async function fileFingerprintAsync(filePath: string, includeWal = false): Promise<string | null> {
  const stat = await fs.promises.stat(filePath).catch(() => null);
  if (!stat?.isFile()) return null;
  if (!includeWal) {
    return `${stat.size}:${Math.trunc(stat.mtimeMs)}`;
  }
  const walStat = await fs.promises.stat(`${filePath}-wal`).catch(() => null);
  return `${stat.size}:${Math.trunc(stat.mtimeMs)}:${walStat?.size ?? 0}:${Math.trunc(walStat?.mtimeMs ?? 0)}`;
}

function flushTokenUsageBatch(
  historyStore: Pick<HistoryStoreForBackfill, "writeTokenUsage" | "runInTransaction">,
  batch: TokenUsageWrite[],
): void {
  if (batch.length === 0) return;
  const writeAll = () => {
    for (const entry of batch) {
      historyStore.writeTokenUsage(entry);
    }
  };
  if (historyStore.runInTransaction && batch.length > 1) {
    historyStore.runInTransaction(writeAll);
  } else {
    writeAll();
  }
  batch.length = 0;
}

type ParsedSessionSummary = {
  sessionId: string;
  agent: string;
  title: string;
  timestamp: number;
  projectPath?: string;
  projectName?: string;
};

type RunUsageBackfillOptions = {
  historyStore: HistoryStoreForBackfill;
  claudeProjectsPath: string;
  codexSessionsPath: string;
  antigravityRoots?: string[];
  /** magpie's usage.jsonl; fills zero-usage Codex requests and sessions Codex never reported. */
  magpieUsagePath?: string;
  now?: () => number;
};

type RunUsageBackfillAsyncOptions = RunUsageBackfillOptions & {
  batchSize?: number;
  signal?: AbortSignal;
  yieldToEventLoop?: () => Promise<void>;
};

type AsyncBackfillContext = {
  batchSize: number;
  processed: number;
  signal?: AbortSignal;
  yieldToEventLoop: () => Promise<void>;
};

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
}

function numberValue(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function nestedNumberValue(record: Record<string, unknown>, key: string, nestedKey: string): number | undefined {
  const nested = record[key];
  if (!nested || typeof nested !== "object" || Array.isArray(nested)) {
    return undefined;
  }
  return numberValue((nested as Record<string, unknown>)[nestedKey]);
}

function cachedInputValue(usage: Record<string, unknown>): number | undefined {
  return (
    numberValue(usage.cached_input_tokens) ??
    nestedNumberValue(usage, "prompt_tokens_details", "cached_tokens") ??
    nestedNumberValue(usage, "input_tokens_details", "cached_tokens") ??
    numberValue(usage.prompt_cache_hit_tokens)
  );
}

function reasoningOutputValue(usage: Record<string, unknown>): number | undefined {
  return (
    numberValue(usage.reasoning_output_tokens) ??
    nestedNumberValue(usage, "completion_tokens_details", "reasoning_tokens") ??
    nestedNumberValue(usage, "output_tokens_details", "reasoning_tokens")
  );
}

function inputTokensValue(usage: Record<string, unknown>): number | undefined {
  const direct = numberValue(usage.input_tokens);
  if (direct !== undefined) {
    return direct;
  }
  const cacheMiss = numberValue(usage.prompt_cache_miss_tokens);
  const cacheHit = numberValue(usage.prompt_cache_hit_tokens);
  if (cacheMiss !== undefined || cacheHit !== undefined) {
    return (cacheMiss ?? 0) + (cacheHit ?? 0);
  }
  return undefined;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function parseJsonLine(line: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(line) as Record<string, unknown>;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function timestampValue(value: unknown, fallback: number): number {
  if (typeof value !== "string") {
    return fallback;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function firstTextLine(value: string | undefined): string | undefined {
  const line = value
    ?.split(/\r?\n/)
    .map((item) => item.trim())
    .find(Boolean);
  if (!line || line.startsWith("<command-name>")) {
    return undefined;
  }
  return line.length > 160 ? `${line.slice(0, 157)}...` : line;
}

function textFromContent(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value;
  }
  if (!Array.isArray(value)) {
    return undefined;
  }
  const pieces = value
    .map((item) => {
      if (typeof item === "string") {
        return item;
      }
      const record = asRecord(item);
      return typeof record?.text === "string" ? record.text : "";
    })
    .filter(Boolean);
  return pieces.join("\n");
}

function keepFirstSummary(
  summaries: Map<string, ParsedSessionSummary>,
  summary: ParsedSessionSummary | null,
) {
  if (!summary) {
    return;
  }
  const existing = summaries.get(summary.sessionId);
  if (!existing || summary.timestamp < existing.timestamp) {
    summaries.set(summary.sessionId, summary);
  }
}

function listJsonlFiles(root: string): string[] {
  if (!fs.existsSync(root)) {
    return [];
  }
  const files: string[] = [];
  const stack = [root];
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
      const pathname = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(pathname);
      } else if (entry.isFile() && pathname.endsWith(".jsonl")) {
        files.push(pathname);
      }
    }
  }
  return files.sort();
}

function defaultYieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function assertNotAborted(signal: AbortSignal | undefined) {
  if (signal?.aborted) {
    throw new Error("Usage history backfill aborted");
  }
}

async function maybeYield(context: AsyncBackfillContext) {
  context.processed += 1;
  if (context.processed < context.batchSize) {
    return;
  }
  context.processed = 0;
  await context.yieldToEventLoop();
  assertNotAborted(context.signal);
}

async function listJsonlFilesAsync(
  root: string,
  context: AsyncBackfillContext,
): Promise<string[]> {
  try {
    await fs.promises.access(root);
  } catch {
    return [];
  }
  const files: string[] = [];
  const stack = [root];
  while (stack.length > 0) {
    assertNotAborted(context.signal);
    const current = stack.pop();
    if (!current) continue;
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const pathname = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(pathname);
      } else if (entry.isFile() && pathname.endsWith(".jsonl")) {
        files.push(pathname);
      }
    }
    await maybeYield(context);
  }
  return files.sort();
}

function sessionIdFromCodexPath(filePath: string): string {
  const basename = path.basename(filePath, ".jsonl");
  const match = basename.match(/([0-9a-f]{8,}(?:-[0-9a-f]{4,}){3,})$/i);
  return match?.[1] ?? basename;
}

function projectFields(project: ProjectAttribution | null | undefined) {
  return project
    ? { projectPath: project.projectPath, projectName: project.projectName }
    : {};
}

function decodedClaudeProjectPath(root: string, filePath: string): string | undefined {
  const relative = path.relative(root, filePath);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    return undefined;
  }
  const projectDir = relative.split(path.sep).find(Boolean);
  if (!projectDir?.startsWith("-")) {
    return undefined;
  }
  const decoded = `/${projectDir.slice(1).replace(/-/g, "/")}`;
  return decoded === "/" ? undefined : decoded;
}

function claudeProjectFromEntry(
  entry: Record<string, unknown>,
  filePath: string,
  root: string,
): ProjectAttribution | null {
  return (
    resolveProjectAttribution({ cwd: stringValue(entry.cwd) }) ??
    resolveProjectAttribution({ cwd: decodedClaudeProjectPath(root, filePath) })
  );
}

function linesFromFile(filePath: string): string[] {
  try {
    return fs.readFileSync(filePath, "utf8").split("\n");
  } catch {
    return [];
  }
}

async function readLinesFromFileAsync(
  filePath: string,
  onLine: (line: string, lineIndex: number) => Promise<void> | void,
) {
  let streamError: unknown = null;
  const stream = fs.createReadStream(filePath, { encoding: "utf8" });
  stream.once("error", (error) => {
    streamError = error;
  });
  const reader = readline.createInterface({
    input: stream,
    crlfDelay: Infinity,
  });
  try {
    let lineIndex = 0;
    for await (const line of reader) {
      await onLine(line, lineIndex);
      lineIndex += 1;
    }
  } catch (error) {
    if (streamError) {
      return;
    }
    throw error;
  } finally {
    reader.close();
    stream.destroy();
  }
}

function claudeUsageFromLine(
  line: string,
  filePath: string,
  root: string,
  lineIndex: number,
  fallbackNow: number,
): TokenUsageWrite | null {
  const entry = parseJsonLine(line);
  if (!entry || entry.type !== "assistant") {
    return null;
  }
  const message = asRecord(entry.message);
  const usage = asRecord(message?.usage);
  if (!usage) {
    return null;
  }
  const sessionId =
    (typeof entry.sessionId === "string" && entry.sessionId.trim()) ||
    path.basename(filePath, ".jsonl");
  if (!sessionId) {
    return null;
  }
  const messageId =
    (typeof message?.id === "string" && message.id.trim()) ||
    (typeof entry.uuid === "string" && entry.uuid.trim());
  const timestamp = timestampValue(entry.timestamp, fallbackNow);
  const project = claudeProjectFromEntry(entry, filePath, root);

  return {
    sessionId,
    agent: "claude",
    model: typeof message?.model === "string" ? message.model : undefined,
    timestamp,
    inputTokens: numberValue(usage.prompt_cache_miss_tokens) ?? numberValue(usage.input_tokens),
    outputTokens: numberValue(usage.output_tokens),
    cacheReadTokens:
      numberValue(usage.cache_read_input_tokens) ?? numberValue(usage.prompt_cache_hit_tokens),
    cacheCreationTokens: numberValue(usage.cache_creation_input_tokens),
    sourceKind: "claude-jsonl",
    sourceKey: messageId
      ? `claude:${messageId}`
      : `claude:${path.resolve(filePath)}:${lineIndex}`,
    ...projectFields(project),
  };
}

function claudeSummaryFromLine(
  line: string,
  filePath: string,
  root: string,
  fallbackNow: number,
): ParsedSessionSummary | null {
  const entry = parseJsonLine(line);
  if (!entry || entry.type !== "user") {
    return null;
  }
  const sessionId =
    (typeof entry.sessionId === "string" && entry.sessionId.trim()) ||
    path.basename(filePath, ".jsonl");
  if (!sessionId) {
    return null;
  }
  const message = asRecord(entry.message);
  const title = firstTextLine(textFromContent(message?.content));
  if (!title) {
    return null;
  }
  return {
    sessionId,
    agent: "claude",
    title,
    timestamp: timestampValue(entry.timestamp, fallbackNow),
    ...projectFields(claudeProjectFromEntry(entry, filePath, root)),
  };
}

function codexUsageFromLine(
  line: string,
  filePath: string,
  model: string | undefined,
  project: ProjectAttribution | null,
  fallbackNow: number,
): TokenUsageWrite | null {
  const entry = parseJsonLine(line);
  if (!entry || entry.type !== "event_msg") {
    return null;
  }
  const payload = asRecord(entry.payload) ?? asRecord(entry.msg);
  if (!payload || payload.type !== "token_count") {
    return null;
  }
  const info = asRecord(payload.info) ?? {};
  const totalUsage = asRecord(info.total_token_usage) ?? {};
  const lastUsage = asRecord(info.last_token_usage) ?? {};
  const usage = Object.keys(lastUsage).length > 0 ? lastUsage : totalUsage;
  if (Object.keys(usage).length === 0) {
    return null;
  }
  const sessionId = sessionIdFromCodexPath(filePath);
  const timestamp = timestampValue(entry.timestamp, fallbackNow);
  const inputTokens = inputTokensValue(usage);
  const outputTokens = numberValue(usage.output_tokens);
  const cacheReadTokens = cachedInputValue(usage);
  const cacheCreationTokens = codexCacheWriteTokens(usage);
  const reasoningTokens = reasoningOutputValue(usage);
  const totalInputTokens = inputTokensValue(totalUsage);
  const totalOutputTokens = numberValue(totalUsage.output_tokens);
  const totalCacheReadTokens = cachedInputValue(totalUsage);
  const totalReasoningTokens = reasoningOutputValue(totalUsage);

  return {
    sessionId,
    agent: "codex",
    model,
    timestamp,
    inputTokens: codexInputTokensForStorage(inputTokens, cacheReadTokens, cacheCreationTokens),
    outputTokens,
    cacheReadTokens,
    cacheCreationTokens,
    reasoningTokens,
    sourceKind: "codex-jsonl",
    sourceKey: makeCodexTokenUsageSourceKey(sessionId, {
      inputTokens,
      outputTokens,
      cacheReadTokens,
      reasoningTokens,
      totalInputTokens,
      totalOutputTokens,
      totalCacheReadTokens,
      totalReasoningTokens,
    }),
    ...projectFields(project),
  };
}

function codexSummaryFromLine(
  line: string,
  filePath: string,
  project: ProjectAttribution | null,
  fallbackNow: number,
): ParsedSessionSummary | null {
  const entry = parseJsonLine(line);
  if (!entry || entry.type !== "event_msg") {
    return null;
  }
  const payload = asRecord(entry.payload) ?? asRecord(entry.msg);
  if (!payload || payload.type !== "user_message") {
    return null;
  }
  const title = firstTextLine(typeof payload.message === "string" ? payload.message : undefined);
  if (!title) {
    return null;
  }
  return {
    sessionId: sessionIdFromCodexPath(filePath),
    agent: "codex",
    title,
    timestamp: timestampValue(entry.timestamp, fallbackNow),
    ...projectFields(project),
  };
}

function importClaudeUsage(
  historyStore: Pick<HistoryStoreForBackfill, "writeTokenUsage" | "writeUsageSessionSummary">,
  root: string,
  fallbackNow: number,
): number {
  let rows = 0;
  const summaries = new Map<string, ParsedSessionSummary>();
  for (const filePath of listJsonlFiles(root)) {
    linesFromFile(filePath).forEach((line, index) => {
      const trimmed = line.trim();
      keepFirstSummary(summaries, claudeSummaryFromLine(trimmed, filePath, root, fallbackNow));
      const entry = claudeUsageFromLine(trimmed, filePath, root, index, fallbackNow);
      if (!entry) {
        return;
      }
      historyStore.writeTokenUsage(entry);
      rows += 1;
    });
  }
  for (const summary of summaries.values()) {
    historyStore.writeUsageSessionSummary(summary);
  }
  return rows;
}

async function importClaudeUsageAsync(
  historyStore: Pick<HistoryStoreForBackfill, "writeTokenUsage" | "writeUsageSessionSummary" | "runInTransaction">,
  root: string,
  fallbackNow: number,
  context: AsyncBackfillContext,
  fileIndex?: Record<string, string>,
): Promise<number> {
  let rows = 0;
  const summaries = new Map<string, ParsedSessionSummary>();
  const pendingBatch: TokenUsageWrite[] = [];
  for (const filePath of await listJsonlFilesAsync(root, context)) {
    assertNotAborted(context.signal);
    const fingerprint = fileIndex ? await fileFingerprintAsync(filePath) : null;
    if (fileIndex && fingerprint && fileIndex[filePath] === fingerprint) {
      await maybeYield(context);
      continue;
    }
    await readLinesFromFileAsync(filePath, async (line, index) => {
      assertNotAborted(context.signal);
      const trimmed = line.trim();
      keepFirstSummary(summaries, claudeSummaryFromLine(trimmed, filePath, root, fallbackNow));
      const entry = claudeUsageFromLine(trimmed, filePath, root, index, fallbackNow);
      if (entry) {
        pendingBatch.push(entry);
        rows += 1;
        if (pendingBatch.length >= context.batchSize) {
          flushTokenUsageBatch(historyStore, pendingBatch);
        }
      }
      await maybeYield(context);
    });
    flushTokenUsageBatch(historyStore, pendingBatch);
    if (fileIndex && fingerprint) {
      fileIndex[filePath] = fingerprint;
    }
  }
  flushTokenUsageBatch(historyStore, pendingBatch);
  for (const summary of summaries.values()) {
    assertNotAborted(context.signal);
    historyStore.writeUsageSessionSummary(summary);
    await maybeYield(context);
  }
  return rows;
}

function importCodexUsage(
  historyStore: Pick<HistoryStoreForBackfill, "writeTokenUsage" | "writeUsageSessionSummary">,
  root: string,
  fallbackNow: number,
): number {
  let rows = 0;
  const summaries = new Map<string, ParsedSessionSummary>();
  for (const filePath of listJsonlFiles(root)) {
    let model: string | undefined;
    let project: ProjectAttribution | null = null;
    linesFromFile(filePath).forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed) {
        return;
      }
      const parsed = parseJsonLine(trimmed);
      if (parsed?.type === "turn_context") {
        const payload = asRecord(parsed.payload);
        if (typeof payload?.model === "string" && payload.model.trim()) {
          model = payload.model.trim();
        }
        project = resolveProjectAttribution({ cwd: stringValue(payload?.cwd) }) ?? project;
      }
      keepFirstSummary(summaries, codexSummaryFromLine(trimmed, filePath, project, fallbackNow));
      const entry = codexUsageFromLine(trimmed, filePath, model, project, fallbackNow);
      if (!entry) {
        return;
      }
      historyStore.writeTokenUsage(entry);
      rows += 1;
    });
  }
  for (const summary of summaries.values()) {
    historyStore.writeUsageSessionSummary(summary);
  }
  return rows;
}

async function importCodexUsageAsync(
  historyStore: Pick<HistoryStoreForBackfill, "writeTokenUsage" | "writeUsageSessionSummary" | "runInTransaction">,
  root: string,
  fallbackNow: number,
  context: AsyncBackfillContext,
  codexIndex?: CodexUsageIndex,
  fileIndex?: Record<string, string>,
  skipUnchanged = false,
): Promise<{ rows: number; changedFiles: number }> {
  let rows = 0;
  let changedFiles = 0;
  const summaries = new Map<string, ParsedSessionSummary>();
  const pendingBatch: TokenUsageWrite[] = [];
  for (const filePath of await listJsonlFilesAsync(root, context)) {
    assertNotAborted(context.signal);
    codexIndex?.sessions.add(sessionIdFromCodexPath(filePath));
    const fingerprint = fileIndex ? await fileFingerprintAsync(filePath) : null;
    if (skipUnchanged && fileIndex && fingerprint && fileIndex[filePath] === fingerprint) {
      await maybeYield(context);
      continue;
    }
    changedFiles += 1;
    let model: string | undefined;
    let project: ProjectAttribution | null = null;
    await readLinesFromFileAsync(filePath, async (line) => {
      assertNotAborted(context.signal);
      const trimmed = line.trim();
      if (!trimmed) {
        await maybeYield(context);
        return;
      }
      const parsed = parseJsonLine(trimmed);
      if (parsed?.type === "turn_context") {
        const payload = asRecord(parsed.payload);
        if (typeof payload?.model === "string" && payload.model.trim()) {
          model = payload.model.trim();
        }
        project = resolveProjectAttribution({ cwd: stringValue(payload?.cwd) }) ?? project;
      }
      const usageRecord = codexIndex && parsed ? codexUsageRecordResponse(parsed) : null;
      if (usageRecord && codexIndex) {
        codexIndex.seenResponses.add(usageRecord.responseId);
        if (usageRecord.zero) {
          codexIndex.zeroResponses.set(usageRecord.responseId, {
            sessionId: sessionIdFromCodexPath(filePath),
            model: usageRecord.model ?? model,
            ...projectFields(project),
          });
        } else {
          codexIndex.zeroResponses.delete(usageRecord.responseId);
        }
      }
      keepFirstSummary(summaries, codexSummaryFromLine(trimmed, filePath, project, fallbackNow));
      const entry = codexUsageFromLine(trimmed, filePath, model, project, fallbackNow);
      if (entry) {
        pendingBatch.push(entry);
        rows += 1;
        if (pendingBatch.length >= context.batchSize) {
          flushTokenUsageBatch(historyStore, pendingBatch);
        }
      }
      await maybeYield(context);
    });
    flushTokenUsageBatch(historyStore, pendingBatch);
    if (fileIndex && fingerprint) {
      fileIndex[filePath] = fingerprint;
    }
  }
  flushTokenUsageBatch(historyStore, pendingBatch);
  for (const summary of summaries.values()) {
    assertNotAborted(context.signal);
    historyStore.writeUsageSessionSummary(summary);
    await maybeYield(context);
  }
  return { rows, changedFiles };
}

function importAntigravityConversation(
  historyStore: Pick<HistoryStoreForBackfill, "writeTokenUsage" | "writeUsageSessionSummary" | "runInTransaction">,
  filePath: string,
  meta: ReturnType<typeof readAntigravityConversationMeta>,
): number {
  let usage: ReturnType<typeof readAntigravityConversationUsage>;
  try {
    usage = readAntigravityConversationUsage(filePath, meta.get(path.basename(filePath, ".db")));
  } catch (error) {
    console.warn(
      "[CodePal Usage] Skipped Antigravity conversation:",
      path.basename(filePath),
      error instanceof Error ? error.message : String(error),
    );
    return 0;
  }
  const writeAll = () => {
    for (const entry of usage.entries) {
      historyStore.writeTokenUsage(entry);
    }
    if (usage.summary) {
      historyStore.writeUsageSessionSummary({ ...usage.summary, agent: "antigravity" });
    }
  };
  if (historyStore.runInTransaction && usage.entries.length > 1) {
    historyStore.runInTransaction(writeAll);
  } else {
    writeAll();
  }
  return usage.entries.length;
}

export function importAntigravityUsage(
  historyStore: Pick<HistoryStoreForBackfill, "writeTokenUsage" | "writeUsageSessionSummary">,
  roots: string[],
): number {
  let rows = 0;
  for (const root of roots) {
    const meta = readAntigravityConversationMeta(root);
    for (const filePath of listAntigravityConversationFiles(root)) {
      rows += importAntigravityConversation(historyStore, filePath, meta);
    }
  }
  return rows;
}

async function importAntigravityUsageAsync(
  historyStore: Pick<HistoryStoreForBackfill, "writeTokenUsage" | "writeUsageSessionSummary" | "runInTransaction">,
  roots: string[],
  context: AsyncBackfillContext,
  fileIndex?: Record<string, string>,
): Promise<number> {
  let rows = 0;
  for (const root of roots) {
    assertNotAborted(context.signal);
    const files = listAntigravityConversationFiles(root);
    if (files.length === 0) continue;
    let meta: ReturnType<typeof readAntigravityConversationMeta> | null = null;
    for (const filePath of files) {
      assertNotAborted(context.signal);
      const fingerprint = fileIndex ? await fileFingerprintAsync(filePath, true) : null;
      if (fileIndex && fingerprint && fileIndex[filePath] === fingerprint) {
        continue;
      }
      meta ??= readAntigravityConversationMeta(root);
      rows += importAntigravityConversation(historyStore, filePath, meta);
      if (fileIndex && fingerprint) {
        fileIndex[filePath] = fingerprint;
      }
      await context.yieldToEventLoop();
    }
  }
  return rows;
}

export function runUsageBackfill(options: RunUsageBackfillOptions): UsageImportStatus {
  const completedAt = options.now?.() ?? Date.now();
  try {
    const claudeRowsImported = importClaudeUsage(
      options.historyStore,
      options.claudeProjectsPath,
      completedAt,
    );
    const codexRowsImported = importCodexUsage(
      options.historyStore,
      options.codexSessionsPath,
      completedAt,
    );
    const antigravityRowsImported = importAntigravityUsage(options.historyStore, options.antigravityRoots ?? []);
    options.historyStore.repairTokenUsageProjectAttribution?.();
    const status: UsageImportStatus = {
      completedAt,
      claudeRowsImported,
      codexRowsImported,
      antigravityRowsImported,
      lastError: null,
    };
    options.historyStore.setUsageImportStatus(status);
    return status;
  } catch (error) {
    const status: UsageImportStatus = {
      completedAt,
      claudeRowsImported: 0,
      codexRowsImported: 0,
      lastError: error instanceof Error ? error.message : String(error),
    };
    options.historyStore.setUsageImportStatus(status);
    return status;
  }
}

export async function runUsageBackfillAsync(
  options: RunUsageBackfillAsyncOptions,
): Promise<UsageImportStatus> {
  const completedAt = options.now?.() ?? Date.now();
  const context: AsyncBackfillContext = {
    batchSize: Math.max(1, Math.trunc(options.batchSize ?? 250)),
    processed: 0,
    signal: options.signal,
    yieldToEventLoop: options.yieldToEventLoop ?? defaultYieldToEventLoop,
  };
  try {
    assertNotAborted(options.signal);
    const fileIndex = loadBackfillFileIndex(options.historyStore);
    const claudeRowsImported = await importClaudeUsageAsync(
      options.historyStore,
      options.claudeProjectsPath,
      completedAt,
      context,
      fileIndex,
    );
    const magpieFingerprint = options.magpieUsagePath
      ? await fileFingerprintAsync(options.magpieUsagePath)
      : null;
    const magpieChanged =
      Boolean(magpieFingerprint) && fileIndex[options.magpieUsagePath!] !== magpieFingerprint;
    const codexIndex = magpieFingerprint ? createCodexUsageIndex() : undefined;
    const codexResult = await importCodexUsageAsync(
      options.historyStore,
      options.codexSessionsPath,
      completedAt,
      context,
      codexIndex,
      fileIndex,
      !magpieChanged,
    );
    const shouldRunMagpie =
      Boolean(magpieFingerprint && options.magpieUsagePath && codexIndex) &&
      (magpieChanged || codexResult.changedFiles > 0);
    const magpieRowsImported =
      shouldRunMagpie && options.magpieUsagePath && codexIndex
        ? await importMagpieUsage(options.historyStore, options.magpieUsagePath, codexIndex)
        : 0;
    if (shouldRunMagpie && options.magpieUsagePath && magpieFingerprint) {
      fileIndex[options.magpieUsagePath] = magpieFingerprint;
    }
    const codexRowsImported = codexResult.rows + magpieRowsImported;
    assertNotAborted(options.signal);
    const antigravityRowsImported = await importAntigravityUsageAsync(
      options.historyStore,
      options.antigravityRoots ?? [],
      context,
      fileIndex,
    );
    const { writeSessionEvent } = options.historyStore;
    if (writeSessionEvent) {
      importAntigravityTranscripts({ ...options.historyStore, writeSessionEvent }, options.antigravityRoots ?? []);
    }
    if (claudeRowsImported > 0 || codexRowsImported > 0 || antigravityRowsImported > 0) {
      options.historyStore.repairTokenUsageProjectAttribution?.();
    }
    saveBackfillFileIndex(options.historyStore, fileIndex);
    assertNotAborted(options.signal);
    const status: UsageImportStatus = {
      completedAt,
      claudeRowsImported,
      codexRowsImported,
      antigravityRowsImported,
      lastError: null,
    };
    options.historyStore.setUsageImportStatus(status);
    return status;
  } catch (error) {
    if (options.signal?.aborted) {
      throw error;
    }
    const status: UsageImportStatus = {
      completedAt,
      claudeRowsImported: 0,
      codexRowsImported: 0,
      lastError: error instanceof Error ? error.message : String(error),
    };
    options.historyStore.setUsageImportStatus(status);
    return status;
  }
}
