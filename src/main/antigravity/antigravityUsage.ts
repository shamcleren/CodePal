import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import type { TokenUsageWrite } from "../../shared/usageTypes";
import { resolveProjectAttribution } from "../history/projectAttribution";
import { discoverAntigravityRoots } from "../sources/dataSourceRegistry";

type ProtoField = { field: number; wire: number; value: bigint | Uint8Array };

export type AntigravityConversationUsage = {
  entries: TokenUsageWrite[];
  summary?: { sessionId: string; title: string; timestamp: number; projectPath?: string; projectName?: string };
};

export type ConversationMeta = {
  title?: string;
  preview?: string;
  workspacePath?: string;
  agentName?: string;
  parentConversationId?: string;
  rootParentConversationId?: string;
  nestingDepth?: number;
};

function readVarint(bytes: Uint8Array, offset: number): [bigint, number] {
  let result = 0n;
  let shift = 0n;
  let index = offset;
  while (index < bytes.length) {
    const byte = bytes[index];
    index += 1;
    result |= BigInt(byte & 0x7f) << shift;
    if (byte < 0x80) return [result, index];
    shift += 7n;
    if (shift > 70n) break;
  }
  throw new Error("invalid varint");
}

export function parseProtoFields(bytes: Uint8Array): ProtoField[] {
  const fields: ProtoField[] = [];
  let offset = 0;
  while (offset < bytes.length) {
    const [key, afterKey] = readVarint(bytes, offset);
    const field = Number(key >> 3n);
    const wire = Number(key & 7n);
    offset = afterKey;
    if (wire === 0) {
      const [value, next] = readVarint(bytes, offset);
      fields.push({ field, wire, value });
      offset = next;
    } else if (wire === 2) {
      const [length, next] = readVarint(bytes, offset);
      const end = next + Number(length);
      if (end > bytes.length) throw new Error("truncated field");
      fields.push({ field, wire, value: bytes.subarray(next, end) });
      offset = end;
    } else if (wire === 1 || wire === 5) {
      offset += wire === 1 ? 8 : 4;
    } else {
      throw new Error(`unsupported wire type ${wire}`);
    }
  }
  return fields;
}

function messages(fields: ProtoField[], field: number): Uint8Array[] {
  return fields.filter((item) => item.field === field && item.wire === 2).map((item) => item.value as Uint8Array);
}

function firstMessage(fields: ProtoField[], field: number): ProtoField[] | undefined {
  const value = messages(fields, field)[0];
  if (!value) return undefined;
  try {
    return parseProtoFields(value);
  } catch {
    return undefined;
  }
}

function numberField(fields: ProtoField[] | undefined, field: number): number {
  const value = fields?.find((item) => item.field === field && item.wire === 0)?.value;
  return typeof value === "bigint" ? Number(value) : 0;
}

const textDecoder = new TextDecoder();

function stringField(fields: ProtoField[] | undefined, field: number): string | undefined {
  const value = fields ? messages(fields, field)[0] : undefined;
  const text = value ? textDecoder.decode(value).trim() : "";
  return text || undefined;
}

function customMetadata(chatModel: ProtoField[]): Map<string, string> {
  const result = new Map<string, string>();
  for (const entry of messages(chatModel, 20)) {
    try {
      const fields = parseProtoFields(entry);
      const key = stringField(fields, 1);
      const value = stringField(fields, 2);
      if (key && value) result.set(key, value);
    } catch {
      // Skip malformed metadata entries.
    }
  }
  return result;
}

function timestampMillis(fields: ProtoField[] | undefined): number | undefined {
  const seconds = numberField(fields, 1);
  if (seconds <= 0) return undefined;
  return seconds * 1000 + Math.floor(numberField(fields, 2) / 1_000_000);
}

function firstStepIndex(generation: ProtoField[]): number | undefined {
  const field = generation.find((item) => item.field === 2);
  if (!field) return undefined;
  if (field.wire === 0) return Number(field.value);
  try {
    return Number(readVarint(field.value as Uint8Array, 0)[0]);
  } catch {
    return undefined;
  }
}

/**
 * Prefer the stable API model id (`gemini-4-neon`) so it matches pricing rows.
 * Older or display-only records carry names like `Gemini 4 Neon (High)`,
 * `Gemini Neon (High)`, `Gemini Helium (High)`, or `Orchestrator (Neon)`.
 */
export function antigravityModelId(responseModel: string | undefined, displayName: string | undefined): string | undefined {
  if (responseModel) return responseModel;
  const trimmed = displayName?.trim();
  if (!trimmed) return undefined;
  const orchestrator = /^orchestrator\s*\(\s*(neon|helium|carbon|hydrogen|argon)\s*\)$/i.exec(trimmed);
  if (orchestrator) {
    return `gemini-4-${orchestrator[1].toLowerCase()}`;
  }
  const base = trimmed.replace(/\s*\([^)]*\)\s*$/, "").trim();
  if (!base) return undefined;
  const slug = base.toLowerCase().replace(/\s+/g, "-");
  const geminiElement = /^gemini-(neon|helium|carbon|hydrogen|argon)$/.exec(slug);
  if (geminiElement) {
    return `gemini-4-${geminiElement[1]}`;
  }
  return slug;
}

export function antigravityUsageFromGeneration(
  data: Uint8Array,
  options: { conversationId: string; stepTimestamps: Map<number, number>; fallbackTimestamp: number },
): TokenUsageWrite | null {
  let generation: ProtoField[];
  try {
    generation = parseProtoFields(data);
  } catch {
    return null;
  }
  const chatModel = firstMessage(generation, 1);
  const usage = chatModel ? firstMessage(chatModel, 4) : undefined;
  if (!chatModel || !usage) return null;

  const inputTokens = numberField(usage, 2);
  const outputTokens = numberField(usage, 3);
  const cacheCreationTokens = numberField(usage, 4);
  const cacheReadTokens = numberField(usage, 5);
  const reasoningTokens = numberField(usage, 9);
  if (inputTokens + outputTokens + cacheCreationTokens + cacheReadTokens <= 0) return null;

  const metadata = customMetadata(chatModel);
  const requestId = metadata.get("request_id") ?? stringField(usage, 7);
  if (!requestId) return null;
  // Forked conversations copy their parent's generations; cascade_id names the original owner.
  const conversationId = metadata.get("cascade_id") ?? options.conversationId;
  const stepIndex = firstStepIndex(generation);
  const timestamp =
    (stepIndex !== undefined ? options.stepTimestamps.get(stepIndex) : undefined) ?? options.fallbackTimestamp;

  return {
    sessionId: `antigravity:${conversationId}`,
    agent: "antigravity",
    model: antigravityModelId(stringField(chatModel, 19), stringField(chatModel, 21)),
    timestamp,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheCreationTokens,
    reasoningTokens,
    sourceKind: "antigravity-trajectory",
    sourceKey: `antigravity:${requestId}`,
  };
}

function openReadOnly(filePath: string): DatabaseSync {
  try {
    // A normal read-only WAL reader also sees generations not yet checkpointed.
    const db = new DatabaseSync(filePath, { readOnly: true });
    db.prepare("SELECT 1 FROM sqlite_master LIMIT 1").get();
    return db;
  } catch {
    // Fall through when the WAL index cannot be opened (e.g. restricted sandbox).
  }
  const url = pathToFileURL(filePath);
  url.searchParams.set("immutable", "1");
  return new DatabaseSync(url, { readOnly: true });
}

function bytesOf(value: unknown): Uint8Array | undefined {
  return value instanceof Uint8Array ? value : undefined;
}

export function readAntigravityConversationUsage(
  filePath: string,
  meta: ConversationMeta = {},
): AntigravityConversationUsage {
  const conversationId = path.basename(filePath, ".db");
  const fallbackTimestamp = fs.statSync(filePath).mtimeMs;
  const db = openReadOnly(filePath);
  try {
    const stepTimestamps = new Map<number, number>();
    for (const row of db.prepare("SELECT idx, metadata FROM steps").all() as Array<{ idx: number; metadata: unknown }>) {
      const bytes = bytesOf(row.metadata);
      if (!bytes) continue;
      try {
        const created = timestampMillis(firstMessage(parseProtoFields(bytes), 1));
        if (created) stepTimestamps.set(row.idx, created);
      } catch {
        // Ignore malformed step metadata; generation falls back to file mtime.
      }
    }

    const effectiveConversationId = meta.rootParentConversationId || conversationId;
    const project = resolveProjectAttribution({ workspacePath: meta.workspacePath });
    const projectFields = project ? { projectPath: project.projectPath, projectName: project.projectName } : {};
    const entries: TokenUsageWrite[] = [];
    for (const row of db.prepare("SELECT data FROM gen_metadata ORDER BY idx").all() as Array<{ data: unknown }>) {
      const bytes = bytesOf(row.data);
      if (!bytes) continue;
      const entry = antigravityUsageFromGeneration(bytes, { conversationId: effectiveConversationId, stepTimestamps, fallbackTimestamp });
      if (entry) {
        entries.push({
          ...entry,
          // Always fold subagent usage under the root parent conversation id.
          ...(meta.rootParentConversationId ? { sessionId: `antigravity:${effectiveConversationId}` } : {}),
          ...projectFields,
        });
      }
    }

    const firstTimestamp = entries.reduce((min, entry) => Math.min(min, entry.timestamp), Number.POSITIVE_INFINITY);
    const title = meta.title?.trim();
    return {
      entries,
      ...(!meta.rootParentConversationId && title && entries.length > 0
        ? {
            summary: {
              sessionId: `antigravity:${effectiveConversationId}`,
              title: title.length > 160 ? `${title.slice(0, 157)}...` : title,
              timestamp: Number.isFinite(firstTimestamp) ? firstTimestamp : fallbackTimestamp,
              ...projectFields,
            },
          }
        : {}),
    };
  } finally {
    db.close();
  }
}

function workspacePathFromUris(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const uris = JSON.parse(value) as unknown;
    if (!Array.isArray(uris)) return undefined;
    const paths = uris
      .filter((uri): uri is string => typeof uri === "string" && uri.startsWith("file://"))
      .map((uri) => decodeURIComponent(new URL(uri).pathname));
    return new Set(paths).size === 1 ? paths[0] : undefined;
  } catch {
    return undefined;
  }
}

function resolveRootParentId(
  conversationId: string,
  parentById: Map<string, string>,
): string | undefined {
  let current = parentById.get(conversationId);
  if (!current || current === conversationId) return undefined;
  const visited = new Set<string>([conversationId]);
  let root = current;
  while (current && !visited.has(current)) {
    visited.add(current);
    root = current;
    const next = parentById.get(current);
    if (!next || next === current) break;
    current = next;
  }
  return root !== conversationId ? root : undefined;
}

export function readAntigravityConversationMeta(root: string): Map<string, ConversationMeta> {
  const result = new Map<string, ConversationMeta>();
  const parentById = new Map<string, string>();
  const summaryPath = path.join(root, "conversation_summaries.db");
  if (!fs.existsSync(summaryPath)) return result;
  let db: DatabaseSync | undefined;
  try {
    db = openReadOnly(summaryPath);
    const columns = new Set(
      (db.prepare("PRAGMA table_info(conversation_summaries)").all() as Array<{ name?: unknown }>)
        .map((row) => (typeof row.name === "string" ? row.name : "")),
    );
    const selectCols = [
      "conversation_id AS id",
      columns.has("title") ? "title" : "'' AS title",
      columns.has("preview") ? "preview" : "'' AS preview",
      columns.has("workspace_uris") ? "workspace_uris AS workspaceUris" : "'' AS workspaceUris",
      columns.has("agent_name") ? "agent_name AS agentName" : "'' AS agentName",
      columns.has("parent_conversation_id") ? "parent_conversation_id AS parentConversationId" : "'' AS parentConversationId",
      columns.has("nesting_depth") ? "nesting_depth AS nestingDepth" : "0 AS nestingDepth",
    ];
    const rows = db
      .prepare(`SELECT ${selectCols.join(", ")} FROM conversation_summaries`)
      .all() as Array<{
        id: unknown;
        title: unknown;
        preview: unknown;
        workspaceUris: unknown;
        agentName: unknown;
        parentConversationId: unknown;
        nestingDepth: unknown;
      }>;
    for (const row of rows) {
      if (typeof row.id !== "string" || !row.id.trim()) continue;
      const parentConversationId =
        typeof row.parentConversationId === "string" && row.parentConversationId.trim()
          ? row.parentConversationId.trim()
          : undefined;
      if (parentConversationId && parentConversationId !== row.id) {
        parentById.set(row.id, parentConversationId);
      }
      result.set(row.id, {
        title: typeof row.title === "string" && row.title.trim() ? row.title.trim() : undefined,
        preview: typeof row.preview === "string" && row.preview.trim() ? row.preview.trim() : undefined,
        workspacePath: workspacePathFromUris(row.workspaceUris),
        agentName: typeof row.agentName === "string" && row.agentName.trim() ? row.agentName.trim() : undefined,
        ...(parentConversationId ? { parentConversationId } : {}),
        ...(typeof row.nestingDepth === "number" && row.nestingDepth > 0 ? { nestingDepth: row.nestingDepth } : {}),
      });
    }

    const hasParentsTable = Boolean(
      db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'conversation_parents'").get(),
    );
    if (hasParentsTable) {
      const parentRows = db
        .prepare("SELECT conversation_id AS id, parent_id AS parentId FROM conversation_parents")
        .all() as Array<{ id: unknown; parentId: unknown }>;
      for (const row of parentRows) {
        if (typeof row.id !== "string" || typeof row.parentId !== "string") continue;
        const id = row.id.trim();
        const parentId = row.parentId.trim();
        if (!id || !parentId || id === parentId) continue;
        parentById.set(id, parentId);
        const existing = result.get(id);
        if (existing) {
          existing.parentConversationId ??= parentId;
        } else {
          result.set(id, { parentConversationId: parentId, nestingDepth: 1 });
        }
      }
    }

    for (const [id, meta] of result.entries()) {
      const rootParentConversationId = resolveRootParentId(id, parentById);
      if (rootParentConversationId) {
        meta.rootParentConversationId = rootParentConversationId;
        const parentMeta = result.get(rootParentConversationId);
        if (!meta.workspacePath && parentMeta?.workspacePath) {
          meta.workspacePath = parentMeta.workspacePath;
        }
      }
    }
  } catch {
    // Summaries are optional; usage still imports without titles/projects.
  } finally {
    db?.close();
  }
  return result;
}

function summaryDbSignature(root: string): string | null {
  const summaryPath = path.join(root, "conversation_summaries.db");
  let stat: fs.Stats;
  try {
    stat = fs.statSync(summaryPath);
  } catch {
    return null;
  }
  let walSig = "0:0";
  try {
    const wal = fs.statSync(`${summaryPath}-wal`);
    walSig = `${Math.trunc(wal.mtimeMs)}:${wal.size}`;
  } catch {
    // No WAL sidecar.
  }
  return `${Math.trunc(stat.mtimeMs)}:${stat.size}:${walSig}`;
}

export function createAntigravitySubagentResolver(
  homeDir: string,
  ttlMs = 5_000,
  options?: { env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform },
) {
  let cachedAt = 0;
  let cachedMerged = new Map<string, ConversationMeta>();
  const perRootCache = new Map<string, { signature: string; meta: Map<string, ConversationMeta> }>();

  function refresh(force = false): Map<string, ConversationMeta> {
    const now = Date.now();
    if (!force && now - cachedAt < ttlMs && cachedMerged.size > 0) {
      return cachedMerged;
    }
    const roots = antigravityDataRoots(homeDir, options);
    const activeRootSet = new Set(roots);
    let anyChanged = cachedMerged.size === 0;

    for (const cachedRoot of perRootCache.keys()) {
      if (!activeRootSet.has(cachedRoot)) {
        perRootCache.delete(cachedRoot);
        anyChanged = true;
      }
    }

    for (const root of roots) {
      const sig = summaryDbSignature(root);
      const existing = perRootCache.get(root);
      if (!sig) {
        if (existing) {
          perRootCache.delete(root);
          anyChanged = true;
        }
        continue;
      }
      if (existing && existing.signature === sig) {
        continue;
      }
      perRootCache.set(root, {
        signature: sig,
        meta: readAntigravityConversationMeta(root),
      });
      anyChanged = true;
    }

    if (anyChanged) {
      const merged = new Map<string, ConversationMeta>();
      for (const root of roots) {
        const entry = perRootCache.get(root);
        if (!entry) continue;
        for (const [id, meta] of entry.meta) {
          merged.set(id, meta);
        }
      }
      cachedMerged = merged;
    }
    cachedAt = now;
    return cachedMerged;
  }

  return {
    resolve(conversationId: string): ConversationMeta | undefined {
      const normalized = conversationId.replace(/^antigravity:/, "").trim();
      if (!normalized) return undefined;
      const map = refresh(false);
      if (map.has(normalized)) return map.get(normalized);
      return refresh(true).get(normalized);
    },
    resolveForRoot(root: string, conversationId: string): ConversationMeta | undefined {
      const normalized = conversationId.replace(/^antigravity:/, "").trim();
      if (!normalized) return undefined;
      refresh(false);
      const resolvedRoot = path.resolve(root);
      const local = perRootCache.get(resolvedRoot)?.meta.get(normalized);
      if (local) return local;
      const merged = cachedMerged.get(normalized);
      if (merged) return merged;
      refresh(true);
      return perRootCache.get(resolvedRoot)?.meta.get(normalized) ?? cachedMerged.get(normalized);
    },
    getAllSubagentIds(): Set<string> {
      const map = refresh(true);
      const ids = new Set<string>();
      for (const [id, meta] of map.entries()) {
        if (meta.rootParentConversationId || (meta.nestingDepth ?? 0) > 0) {
          ids.add(id);
        }
      }
      return ids;
    },
  };
}

/**
 * Discovers Antigravity IDE, `agy` CLI, Orca isolated `agy-sessions/*`,
 * and any configured extra Antigravity data roots.
 */
export function antigravityDataRoots(
  homeDir: string,
  options?: { env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform; extraRoots?: string[] },
): string[] {
  return discoverAntigravityRoots({
    homeDir,
    env: options?.env ?? process.env,
    platform: options?.platform ?? process.platform,
    extraRoots: options?.extraRoots,
  }).map((entry) => entry.path);
}

export function listAntigravityConversationFiles(root: string): string[] {
  const dir = path.join(root, "conversations");
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".db"))
      .map((entry) => path.join(dir, entry.name))
      .sort();
  } catch {
    return [];
  }
}

type UsageWriter = {
  writeTokenUsage: (entry: TokenUsageWrite) => void;
  writeUsageSessionSummary: (summary: AntigravityConversationUsage["summary"] & { agent: string }) => void;
  runInTransaction?: <T>(fn: () => T) => T;
};

/**
 * Antigravity has no live token stream, so re-read a conversation shortly after its
 * hooks fire. Rows are keyed by request id, so repeated reads are idempotent.
 */
export function createAntigravityUsageRefresher(options: {
  homeDir: string;
  getWriter: () => UsageWriter | null;
  onImported: () => void;
  resolveMeta?: (conversationId: string) => ConversationMeta | undefined;
  delayMs?: number;
}) {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const lastFileSignature = new Map<string, string>();
  const delayMs = options.delayMs ?? 1_500;

  function refreshNow(conversationId: string) {
    const writer = options.getWriter();
    if (!writer) return;
    for (const root of antigravityDataRoots(options.homeDir)) {
      const filePath = path.join(root, "conversations", `${conversationId}.db`);
      let stat: fs.Stats;
      try {
        stat = fs.statSync(filePath);
      } catch {
        continue;
      }
      const walStat = (() => {
        try {
          return fs.statSync(`${filePath}-wal`);
        } catch {
          return null;
        }
      })();
      const signature = `${stat.mtimeMs}:${stat.size}:${walStat?.mtimeMs ?? 0}:${walStat?.size ?? 0}`;
      if (lastFileSignature.get(filePath) === signature) {
        continue;
      }
      try {
        const meta = options.resolveMeta
          ? options.resolveMeta(conversationId)
          : readAntigravityConversationMeta(root).get(conversationId);
        const usage = readAntigravityConversationUsage(filePath, meta);
        const writeAll = () => {
          for (const entry of usage.entries) writer.writeTokenUsage(entry);
          if (usage.summary) writer.writeUsageSessionSummary({ ...usage.summary, agent: "antigravity" });
        };
        if (writer.runInTransaction && usage.entries.length > 1) {
          writer.runInTransaction(writeAll);
        } else {
          writeAll();
        }
        lastFileSignature.set(filePath, signature);
        if (usage.entries.length > 0) options.onImported();
      } catch (error) {
        console.warn("[CodePal Usage] Antigravity refresh failed:", error instanceof Error ? error.message : String(error));
      }
    }
  }

  return {
    schedule(sessionId: string) {
      const conversationId = sessionId.replace(/^antigravity:/, "");
      if (!/^[A-Za-z0-9-]+$/.test(conversationId)) return;
      const existing = timers.get(conversationId);
      if (existing) clearTimeout(existing);
      timers.set(
        conversationId,
        setTimeout(() => {
          timers.delete(conversationId);
          refreshNow(conversationId);
        }, delayMs),
      );
    },
    dispose() {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    },
  };
}
