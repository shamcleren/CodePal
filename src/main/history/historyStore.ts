import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { HistoryRetentionPreset } from "../../shared/appSettings";
import { SESSION_RANK_PAGE_SIZE, type GlobalToolObservability, type RankedUsageSession, type SessionRankFilters, type SessionRankOrder, type SessionRankPage } from "../../shared/sessionAnalysisTypes";
import { analyzeSessionActivity, type AnalysisEvent, type AnalysisGeneration } from "./sessionActivityAnalysis";
import { aggregateGlobalToolObservability, type GlobalToolEvent } from "./globalToolObservability";
import type { TokenTrendGranularity, TokenTrendPoint } from "../../shared/analyticsTypes";
import type {
  HistoryDiagnostics,
  SessionHistoryPage,
  SessionHistoryPageRequest,
  SessionMemorySearchHit,
  UserPromptSummary,
} from "../../shared/historyTypes";
import { isSessionStatus } from "../../shared/sessionTypes";
import { computeSessionTiming } from "../../shared/sessionTiming";
import {
  CODEX_AUTO_REVIEW_MODEL,
  type ActivityItem,
  type SessionModelSource,
} from "../../shared/sessionTypes";
import {
  buildPricingHistoryIndex,
  estimateHistoricalTokenCost,
  listPricingChangeEvents,
} from "../../shared/pricingHistory";
import { createPricingModelKeyResolver } from "../../shared/modelPricing";
import type { ModelPricingHistoryEntry } from "../../shared/pricingManifest";
import { PRICING_MANIFEST_HASH_KEY, PRICING_MANIFEST_UPDATED_AT_KEY } from "../pricing/modelPricingSync";
import type {
  AgentTokenStats,
  DailyTokenStats,
  ModelPricing,
  ModelTokenStats,
  PricingChangeEvent,
  PricingCoverageSummary,
  ProjectTokenStats,
  SessionTokenStats,
  TokenStatsFilters,
  TokenUsageWrite,
  UsageImportStatus,
} from "../../shared/usageTypes";
import type { PersistedCoverageStats } from "../sources/dataSourceRegistry";
import {
  UNKNOWN_PROJECT_NAME,
  UNKNOWN_PROJECT_PATH,
} from "../../shared/projectAttribution";
import { normalizeSessionProject } from "./projectAttribution";
import {
  QUOTA_SAMPLE_MIN_INTERVAL_MS,
  QUOTA_SAMPLE_RETENTION_MS,
  type AccountQuotaProvider,
  type AccountQuotaSample,
} from "../../shared/accountQuotaTypes";

const DEFAULT_PAGE_LIMIT = 100;
const MAX_PAGE_LIMIT = 200;
const LAST_CLEANUP_AT_KEY = "lastCleanupAt";
const USAGE_IMPORT_COMPLETED_AT_KEY = "usageImport.completedAt";
const USAGE_IMPORT_CLAUDE_ROWS_KEY = "usageImport.claudeRowsImported";
const USAGE_IMPORT_CODEX_ROWS_KEY = "usageImport.codexRowsImported";
const USAGE_IMPORT_ANTIGRAVITY_ROWS_KEY = "usageImport.antigravityRowsImported";
const USAGE_IMPORT_LAST_ERROR_KEY = "usageImport.lastError";
const CODEX_CACHED_INPUT_NORMALIZED_KEY = "usage.codexCachedInputNormalized.v1";
const TOKEN_USAGE_SEMANTIC_CLEANUP_KEY = "usage.semanticCleanup.v1";
const ACTIVITY_FTS_INDEXED_KEY = "fts5.activityIndexed.v1";
const SQLITE_SIDE_FILES = ["", "-wal", "-shm"] as const;

const TOKEN_USAGE_FILTERS_SQL = `
  AND ($agent IS NULL OR token_usage.agent = $agent)
  AND ($model IS NULL OR COALESCE(token_usage.model, 'unknown') = $model)
  AND (
    $projectPath IS NULL
    OR COALESCE(
      NULLIF(token_usage.project_path, ''),
      NULLIF(sessions.project_path, ''),
      '${UNKNOWN_PROJECT_PATH}'
    ) = $projectPath
  )
  AND (
    $modelPool IS NULL
    OR ($modelPool = 'gemini' AND lower(COALESCE(token_usage.model, '')) LIKE '%gemini%')
    OR (
      $modelPool = 'claude-gpt'
      AND (
        lower(COALESCE(token_usage.model, '')) LIKE '%claude%'
        OR lower(COALESCE(token_usage.model, '')) LIKE '%gpt%'
        OR lower(COALESCE(token_usage.model, '')) LIKE '%opus%'
        OR lower(COALESCE(token_usage.model, '')) LIKE '%sonnet%'
        OR lower(COALESCE(token_usage.model, '')) LIKE '%haiku%'
        OR lower(COALESCE(token_usage.model, '')) LIKE '%fable%'
      )
    )
  )
`;

function normalizeTokenStatsFilters(agentOrFilters?: string | TokenStatsFilters): {
  $agent: string | null;
  $model: string | null;
  $projectPath: string | null;
  $modelPool: string | null;
} {
  if (!agentOrFilters) {
    return { $agent: null, $model: null, $projectPath: null, $modelPool: null };
  }
  if (typeof agentOrFilters === "string") {
    return {
      $agent: agentOrFilters.trim() || null,
      $model: null,
      $projectPath: null,
      $modelPool: null,
    };
  }
  return {
    $agent: agentOrFilters.agent?.trim() || null,
    $model: agentOrFilters.model?.trim() || null,
    $projectPath: agentOrFilters.projectPath?.trim() || null,
    $modelPool: agentOrFilters.modelPool ?? null,
  };
}

export function summarizePricingCoverage(byModel: ModelTokenStats[]): PricingCoverageSummary {
  let totalTokens = 0;
  let unpricedTokens = 0;
  let unpricedRequests = 0;
  const unpricedModels: PricingCoverageSummary["unpricedModels"] = [];

  for (const row of byModel) {
    if (row.totalTokens <= 0) continue;
    totalTokens += row.totalTokens;
    const rowUnpricedTokens =
      row.unpricedTokens !== undefined
        ? row.unpricedTokens
        : row.estimatedCost === undefined
          ? row.totalTokens
          : 0;
    const rowUnpricedReqs =
      row.unpricedRequests !== undefined
        ? row.unpricedRequests
        : row.estimatedCost === undefined
          ? row.requestCount
          : 0;
    if (rowUnpricedTokens > 0 || rowUnpricedReqs > 0) {
      unpricedTokens += rowUnpricedTokens;
      unpricedRequests += rowUnpricedReqs;
      if (row.model !== "<synthetic>") {
        unpricedModels.push({
          model: row.model,
          agent: row.agent,
          tokens: rowUnpricedTokens,
          requests: rowUnpricedReqs,
        });
      }
    }
  }

  unpricedModels.sort((a, b) => b.tokens - a.tokens || b.requests - a.requests);
  return {
    totalTokens,
    pricedTokens: Math.max(0, totalTokens - unpricedTokens),
    unpricedTokens,
    unpricedRequests,
    unpricedModels,
  };
}

const HISTORICAL_PRICING_JOIN = `
  LEFT JOIN model_pricing_history mph ON mph.model_id = codepal_pricing_model(token_usage.model)
    AND mph.effective_from = COALESCE(
      (
        SELECT MAX(h2.effective_from)
        FROM model_pricing_history h2
        WHERE h2.model_id = codepal_pricing_model(token_usage.model)
          AND h2.effective_from <= token_usage.timestamp
      ),
      (
        SELECT MIN(h3.effective_from)
        FROM model_pricing_history h3
        WHERE h3.model_id = codepal_pricing_model(token_usage.model)
      )
    )
`;

const HISTORICAL_ROW_COST_SQL = `
  (
    (token_usage.input_tokens / 1000000.0) * COALESCE(CAST(mph.input_per_million AS REAL), 0) +
    (token_usage.output_tokens / 1000000.0) * COALESCE(CAST(mph.output_per_million AS REAL), 0) +
    (token_usage.cache_read_tokens / 1000000.0) * COALESCE(CAST(mph.cache_read_per_million AS REAL), 0) +
    (token_usage.cache_creation_tokens / 1000000.0) * COALESCE(CAST(mph.cache_creation_per_million AS REAL), 0)
  )
`;

type CleanupRetention = HistoryRetentionPreset | `${number}d`;

type CleanupOptions = {
  detailRetention: CleanupRetention;
  analyticsRetention: CleanupRetention;
};

function bucketStartFor(timestamp: number, granularity: TokenTrendGranularity): number {
  if (granularity === "day") {
    const day = new Date(timestamp);
    day.setHours(0, 0, 0, 0);
    return day.getTime();
  }
  const bucketMs = granularity === "minute" ? 60_000 : 60 * 60_000;
  return Math.floor(timestamp / bucketMs) * bucketMs;
}

type HistoryCursor = {
  timestamp: number;
  insertSeq: number;
};

export type PersistedSessionWrite = {
  session: {
    id: string;
    tool: string;
    status: string;
    title?: string;
    latestTask?: string;
    model?: string;
    modelSource?: SessionModelSource;
    updatedAt: number;
    lastUserMessageAt?: number;
    hasPendingActions: boolean;
    projectPath?: string;
    projectName?: string;
  };
  activityItems: ActivityItem[];
  debugEvent?: {
    timestamp: number;
    tool: string;
    status: string;
    eventType?: string;
    rawSubset: Record<string, unknown>;
  };
};

export type SessionSeedRecord = {
  id: string;
  tool: string;
  status: string;
  title: string | null;
  latestTask: string | null;
  model?: string | null;
  modelSource?: SessionModelSource | null;
  projectPath?: string | null;
  projectName?: string | null;
  updatedAt: number;
  lastUserMessageAt: number | null;
  startedAt?: number | null;
  sessionDurationMs?: number | null;
  latestRunningDurationMs?: number | null;
  userPrompts?: UserPromptSummary[];
};

export type GetRecentSessionsOptions = {
  maxAgeMs?: number;
  limit: number;
};

export type UsageSessionSummaryWrite = {
  sessionId: string;
  agent: string;
  title: string;
  timestamp: number;
  projectPath?: string;
  projectName?: string;
};

function parseJsonObject(value: string | null): Record<string, unknown> | undefined {
  if (!value) return undefined;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

function normalizedProjectFields(input: {
  projectPath?: string;
  projectName?: string;
}): { projectPath: string | null; projectName: string | null } {
  const project = normalizeSessionProject(input.projectPath, input.projectName);
  return {
    projectPath: project?.projectPath ?? null,
    projectName: project?.projectName ?? null,
  };
}

function normalizedSessionModel(value: string | undefined | null): string | null {
  const model = value?.trim();
  if (!model || model.toLowerCase() === "unknown") {
    return null;
  }
  return model;
}

function normalizedSessionModelSource(
  source: SessionModelSource | undefined,
  model: string | null,
): SessionModelSource | null {
  if (!model) {
    return null;
  }
  return source ?? "event-meta";
}

function encodeCursor(cursor: HistoryCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

function decodeCursor(cursor: string): HistoryCursor {
  const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as Record<string, unknown>;
  if (typeof parsed.timestamp !== "number" || typeof parsed.insertSeq !== "number") {
    throw new Error("Invalid history cursor");
  }
  return { timestamp: parsed.timestamp, insertSeq: parsed.insertSeq };
}

function fileSizeOrZero(filePath: string): number {
  try {
    return fs.statSync(filePath).size;
  } catch {
    return 0;
  }
}

function totalSqliteSize(filePath: string): number {
  return SQLITE_SIDE_FILES.reduce((total, suffix) => total + fileSizeOrZero(`${filePath}${suffix}`), 0);
}

function normalizeLimit(limit: number | undefined): number {
  if (!Number.isFinite(limit)) {
    return DEFAULT_PAGE_LIMIT;
  }
  return Math.max(1, Math.min(MAX_PAGE_LIMIT, Math.trunc(limit ?? DEFAULT_PAGE_LIMIT)));
}

function retentionDays(value: CleanupRetention): number | null {
  if (value === "forever") {
    return null;
  }
  const days = Number.parseInt(value.replace("d", ""), 10);
  return Number.isFinite(days) ? Math.max(1, days) : 30;
}

function cutoffForRetention(nowMs: number, retention: CleanupRetention): number | null {
  const days = retentionDays(retention);
  return days === null ? null : nowMs - days * 24 * 60 * 60 * 1000;
}

function deleteOrphanSessions(db: DatabaseSync) {
  db.exec(`
    DELETE FROM sessions
    WHERE id NOT IN (SELECT DISTINCT session_id FROM session_activity_items)
      AND id NOT IN (SELECT DISTINCT session_id FROM session_event_debug)
      AND id NOT IN (SELECT DISTINCT session_id FROM token_usage)
  `);
}

export function createHistoryStore(options: { dbPath: string; now?: () => number }) {
  const now = options.now ?? Date.now;
  fs.mkdirSync(path.dirname(options.dbPath), { recursive: true });

  const db = new DatabaseSync(options.dbPath);
  let isClosed = false;
  let pricingModelKey: ((model: string | null | undefined) => string) | null = null;
  function resolvePricingModelKey(model: string | null): string {
    if (!pricingModelKey) {
      const rows = db
        .prepare(`
          SELECT model_id AS modelId, MAX(display_name) AS displayName FROM (
            SELECT model_id, display_name FROM model_pricing_history
            UNION ALL
            SELECT model_id, display_name FROM model_pricing
          ) GROUP BY model_id
        `)
        .all() as Array<{ modelId: string; displayName: string }>;
      pricingModelKey = createPricingModelKeyResolver(rows);
    }
    return pricingModelKey(model);
  }
  // Usage rows keep the raw model string (e.g. `cursor/claude-opus-5-5@1m`); map it to
  // the priced model id so SQL cost aggregation matches the renderer's pricing rules.
  db.function("codepal_pricing_model", (model) =>
    resolvePricingModelKey(typeof model === "string" ? model : null),
  );
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA synchronous = NORMAL");
  db.exec("PRAGMA busy_timeout = 5000");
  db.exec("PRAGMA temp_store = MEMORY");
  db.exec("PRAGMA cache_size = -16000");
  db.exec("PRAGMA foreign_keys = ON");
  let transactionDepth = 0;

  function runInTransaction<T>(fn: () => T): T {
    assertOpen();
    if (transactionDepth > 0) {
      transactionDepth += 1;
      try {
        return fn();
      } finally {
        transactionDepth -= 1;
      }
    }
    db.exec("BEGIN");
    transactionDepth = 1;
    try {
      const result = fn();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // Ignore rollback failure if SQLite already rolled back the transaction.
      }
      throw error;
    } finally {
      transactionDepth = 0;
    }
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      tool TEXT NOT NULL,
      status TEXT NOT NULL,
      title TEXT,
      latest_task TEXT,
      model TEXT,
      model_source TEXT,
      updated_at INTEGER NOT NULL,
      last_user_message_at INTEGER,
      has_pending_actions INTEGER NOT NULL DEFAULT 0,
      project_path TEXT,
      project_name TEXT
    );

    CREATE TABLE IF NOT EXISTS session_activity_items (
      insert_seq INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      timestamp INTEGER NOT NULL,
      kind TEXT NOT NULL,
      source TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      tone TEXT,
      tool_name TEXT,
      tool_phase TEXT,
      meta_json TEXT,
      UNIQUE (session_id, item_id),
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS session_event_debug (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL,
      timestamp INTEGER NOT NULL,
      tool TEXT NOT NULL,
      status TEXT NOT NULL,
      event_type TEXT,
      raw_subset_json TEXT NOT NULL,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS history_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_session_activity_items_session_timestamp
      ON session_activity_items (session_id, timestamp DESC, insert_seq DESC);
    CREATE INDEX IF NOT EXISTS idx_session_activity_items_session_item
      ON session_activity_items (session_id, item_id);
    CREATE INDEX IF NOT EXISTS idx_session_event_debug_session_timestamp
      ON session_event_debug (session_id, timestamp DESC, id DESC);

    CREATE TABLE IF NOT EXISTS token_usage (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL,
      agent TEXT NOT NULL,
      model TEXT,
      timestamp INTEGER NOT NULL,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      cache_read_tokens INTEGER NOT NULL DEFAULT 0,
      cache_creation_tokens INTEGER NOT NULL DEFAULT 0,
      reasoning_tokens INTEGER NOT NULL DEFAULT 0,
      source_kind TEXT,
      source_key TEXT,
      project_path TEXT,
      project_name TEXT,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_token_usage_ts
      ON token_usage (timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_token_usage_agent_ts
      ON token_usage (agent, timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_token_usage_session_model_ts
      ON token_usage (session_id, model, timestamp DESC);

    CREATE TABLE IF NOT EXISTS model_pricing (
      model_id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      input_per_million TEXT NOT NULL,
      output_per_million TEXT NOT NULL,
      cache_read_per_million TEXT NOT NULL DEFAULT '0',
      cache_creation_per_million TEXT NOT NULL DEFAULT '0',
      is_current INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS model_pricing_history (
      model_id TEXT NOT NULL,
      display_name TEXT NOT NULL,
      effective_from INTEGER NOT NULL,
      input_per_million TEXT NOT NULL,
      output_per_million TEXT NOT NULL,
      cache_read_per_million TEXT NOT NULL DEFAULT '0',
      cache_creation_per_million TEXT NOT NULL DEFAULT '0',
      change_kind TEXT,
      note TEXT,
      is_current INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (model_id, effective_from)
    );

    CREATE INDEX IF NOT EXISTS idx_model_pricing_history_model_effective
      ON model_pricing_history (model_id, effective_from DESC);

    CREATE TABLE IF NOT EXISTS quota_samples (
      provider TEXT NOT NULL,
      window_id TEXT NOT NULL,
      label TEXT NOT NULL,
      remaining_percent REAL NOT NULL,
      reset_at INTEGER,
      sampled_at INTEGER NOT NULL,
      PRIMARY KEY (provider, window_id, sampled_at)
    );

    CREATE INDEX IF NOT EXISTS idx_quota_samples_sampled_at
      ON quota_samples (sampled_at);
  `);

  for (const statement of [
    "ALTER TABLE sessions ADD COLUMN model TEXT",
    "ALTER TABLE sessions ADD COLUMN model_source TEXT",
    "ALTER TABLE sessions ADD COLUMN project_path TEXT",
    "ALTER TABLE sessions ADD COLUMN project_name TEXT",
    "ALTER TABLE token_usage ADD COLUMN source_kind TEXT",
    "ALTER TABLE token_usage ADD COLUMN source_key TEXT",
    "ALTER TABLE token_usage ADD COLUMN project_path TEXT",
    "ALTER TABLE token_usage ADD COLUMN project_name TEXT",
    "ALTER TABLE model_pricing ADD COLUMN is_current INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE model_pricing_history ADD COLUMN is_current INTEGER NOT NULL DEFAULT 0",
  ]) {
    try {
      db.exec(statement);
    } catch (error) {
      if (!String((error as Error).message).toLowerCase().includes("duplicate column")) {
        throw error;
      }
    }
  }
  db.prepare(`
    UPDATE sessions SET project_path = NULL, project_name = NULL
    WHERE rtrim(trim(project_path), '/') IN (?, '', 'unknown')
  `).run(path.resolve(os.homedir()));
  // Keep column migrations before indexes that depend on the migrated columns.
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_token_usage_project_ts
      ON token_usage (project_path, timestamp DESC);

    CREATE UNIQUE INDEX IF NOT EXISTS idx_token_usage_source_key
      ON token_usage (agent, source_key)
      WHERE source_key IS NOT NULL
  `);
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_token_usage_semantic
      ON token_usage (
        agent, session_id, model, input_tokens, output_tokens,
        cache_read_tokens, cache_creation_tokens, reasoning_tokens
      )
  `);

  const codexCachedInputNormalized = db
    .prepare(`SELECT value FROM history_meta WHERE key = ?`)
    .get(CODEX_CACHED_INPUT_NORMALIZED_KEY);

  let ftsEnabled = false;
  try {
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS session_activity_fts USING fts5(
        title,
        body,
        tool_name,
        content='session_activity_items',
        content_rowid='insert_seq',
        tokenize='trigram'
      );

      CREATE TRIGGER IF NOT EXISTS trg_session_activity_fts_ai
      AFTER INSERT ON session_activity_items BEGIN
        INSERT INTO session_activity_fts(rowid, title, body, tool_name)
        VALUES (new.insert_seq, new.title, new.body, COALESCE(new.tool_name, ''));
      END;

      CREATE TRIGGER IF NOT EXISTS trg_session_activity_fts_ad
      AFTER DELETE ON session_activity_items BEGIN
        INSERT INTO session_activity_fts(session_activity_fts, rowid, title, body, tool_name)
        VALUES ('delete', old.insert_seq, old.title, old.body, COALESCE(old.tool_name, ''));
      END;

      CREATE TRIGGER IF NOT EXISTS trg_session_activity_fts_au
      AFTER UPDATE ON session_activity_items BEGIN
        INSERT INTO session_activity_fts(session_activity_fts, rowid, title, body, tool_name)
        VALUES ('delete', old.insert_seq, old.title, old.body, COALESCE(old.tool_name, ''));
        INSERT INTO session_activity_fts(rowid, title, body, tool_name)
        VALUES (new.insert_seq, new.title, new.body, COALESCE(new.tool_name, ''));
      END;
    `);
    const ftsIndexed = db.prepare(`SELECT value FROM history_meta WHERE key = ?`).get(ACTIVITY_FTS_INDEXED_KEY);
    if (!ftsIndexed) {
      db.exec(`INSERT INTO session_activity_fts(session_activity_fts) VALUES('rebuild')`);
      db.prepare(`INSERT OR REPLACE INTO history_meta (key, value) VALUES (?, ?)`).run(
        ACTIVITY_FTS_INDEXED_KEY,
        String(now()),
      );
    }
    ftsEnabled = true;
  } catch {
    ftsEnabled = false;
  }
  if (!codexCachedInputNormalized) {
    db.exec(`
      UPDATE token_usage
      SET input_tokens = MAX(input_tokens - cache_read_tokens, 0)
      WHERE agent = 'codex'
        AND cache_read_tokens > 0;

      INSERT INTO history_meta (key, value)
      VALUES ('${CODEX_CACHED_INPUT_NORMALIZED_KEY}', '1')
      ON CONFLICT(key) DO UPDATE SET value = excluded.value;
    `);
  }

  const semanticCleanupCompleted = db
    .prepare(`SELECT value FROM history_meta WHERE key = ?`)
    .get(TOKEN_USAGE_SEMANTIC_CLEANUP_KEY);
  if (!semanticCleanupCompleted) {
    db.exec(`
    DROP TABLE IF EXISTS temp_token_usage_keyed_semantic;
    CREATE TEMP TABLE temp_token_usage_keyed_semantic AS
      SELECT
        agent,
        session_id,
        COALESCE(model, '') AS model_key,
        input_tokens,
        output_tokens,
        cache_read_tokens,
        cache_creation_tokens,
        reasoning_tokens
      FROM token_usage
      WHERE source_key IS NOT NULL
        AND source_key != ''
      GROUP BY agent, session_id, COALESCE(model, ''), input_tokens, output_tokens,
        cache_read_tokens, cache_creation_tokens, reasoning_tokens;
    CREATE INDEX temp_token_usage_keyed_semantic_idx
      ON temp_token_usage_keyed_semantic (
        agent, session_id, model_key, input_tokens, output_tokens,
        cache_read_tokens, cache_creation_tokens, reasoning_tokens
      );

    DELETE FROM token_usage
    WHERE id IN (
      SELECT legacy.id
      FROM token_usage AS legacy
      JOIN temp_token_usage_keyed_semantic AS keyed
        ON keyed.agent = legacy.agent
       AND keyed.session_id = legacy.session_id
       AND keyed.model_key = COALESCE(legacy.model, '')
       AND keyed.input_tokens = legacy.input_tokens
       AND keyed.output_tokens = legacy.output_tokens
       AND keyed.cache_read_tokens = legacy.cache_read_tokens
       AND keyed.cache_creation_tokens = legacy.cache_creation_tokens
       AND keyed.reasoning_tokens = legacy.reasoning_tokens
      WHERE legacy.source_key IS NULL
         OR legacy.source_key = ''
    );
    DROP TABLE IF EXISTS temp_token_usage_keyed_semantic;

    DROP TABLE IF EXISTS temp_token_usage_missing_keep;
    CREATE TEMP TABLE temp_token_usage_missing_keep AS
      SELECT
        MIN(id) AS keep_id,
        agent,
        session_id,
        COALESCE(model, '') AS model_key,
        input_tokens,
        output_tokens,
        cache_read_tokens,
        cache_creation_tokens,
        reasoning_tokens
      FROM token_usage
      WHERE source_key IS NULL
         OR source_key = ''
      GROUP BY agent, session_id, COALESCE(model, ''), input_tokens, output_tokens,
        cache_read_tokens, cache_creation_tokens, reasoning_tokens;
    CREATE INDEX temp_token_usage_missing_keep_idx
      ON temp_token_usage_missing_keep (
        agent, session_id, model_key, input_tokens, output_tokens,
        cache_read_tokens, cache_creation_tokens, reasoning_tokens
      );

    DELETE FROM token_usage
    WHERE id IN (
      SELECT missing.id
      FROM token_usage AS missing
      JOIN temp_token_usage_missing_keep AS keep
        ON keep.agent = missing.agent
       AND keep.session_id = missing.session_id
       AND keep.model_key = COALESCE(missing.model, '')
       AND keep.input_tokens = missing.input_tokens
       AND keep.output_tokens = missing.output_tokens
       AND keep.cache_read_tokens = missing.cache_read_tokens
       AND keep.cache_creation_tokens = missing.cache_creation_tokens
       AND keep.reasoning_tokens = missing.reasoning_tokens
      WHERE (missing.source_key IS NULL OR missing.source_key = '')
        AND missing.id != keep.keep_id
    );
    DROP TABLE IF EXISTS temp_token_usage_missing_keep;

    DROP TABLE IF EXISTS temp_codex_stable_semantic;
    CREATE TEMP TABLE temp_codex_stable_semantic AS
      SELECT
        session_id,
        COALESCE(model, '') AS model_key,
        input_tokens,
        output_tokens,
        cache_read_tokens,
        cache_creation_tokens,
        reasoning_tokens
      FROM token_usage
      WHERE agent = 'codex'
        AND source_kind = 'codex-jsonl'
        AND source_key LIKE '%:total:%:last:%'
      GROUP BY session_id, COALESCE(model, ''), input_tokens, output_tokens,
        cache_read_tokens, cache_creation_tokens, reasoning_tokens;
    CREATE INDEX temp_codex_stable_semantic_idx
      ON temp_codex_stable_semantic (
        session_id, model_key, input_tokens, output_tokens,
        cache_read_tokens, cache_creation_tokens, reasoning_tokens
      );

    DELETE FROM token_usage
    WHERE id IN (
      SELECT old.id
      FROM token_usage AS old
      JOIN temp_codex_stable_semantic AS stable
        ON stable.session_id = old.session_id
       AND stable.model_key = COALESCE(old.model, '')
       AND stable.input_tokens = old.input_tokens
       AND stable.output_tokens = old.output_tokens
       AND stable.cache_read_tokens = old.cache_read_tokens
       AND stable.cache_creation_tokens = old.cache_creation_tokens
       AND stable.reasoning_tokens = old.reasoning_tokens
      WHERE old.agent = 'codex'
        AND old.source_kind = 'codex-jsonl'
        AND old.source_key IS NOT NULL
        AND old.source_key != ''
        AND old.source_key NOT LIKE '%:total:%:last:%'
    );
    DROP TABLE IF EXISTS temp_codex_stable_semantic;

    DROP TABLE IF EXISTS temp_codex_old_keep;
    CREATE TEMP TABLE temp_codex_old_keep AS
      SELECT
        MIN(id) AS keep_id,
        session_id,
        COALESCE(model, '') AS model_key,
        input_tokens,
        output_tokens,
        cache_read_tokens,
        cache_creation_tokens,
        reasoning_tokens
      FROM token_usage
      WHERE agent = 'codex'
        AND source_kind = 'codex-jsonl'
        AND source_key IS NOT NULL
        AND source_key != ''
        AND source_key NOT LIKE '%:total:%:last:%'
      GROUP BY session_id, COALESCE(model, ''), input_tokens, output_tokens,
        cache_read_tokens, cache_creation_tokens, reasoning_tokens;
    CREATE INDEX temp_codex_old_keep_idx
      ON temp_codex_old_keep (
        session_id, model_key, input_tokens, output_tokens,
        cache_read_tokens, cache_creation_tokens, reasoning_tokens
      );

    DELETE FROM token_usage
    WHERE id IN (
      SELECT old.id
      FROM token_usage AS old
      JOIN temp_codex_old_keep AS keep
        ON keep.session_id = old.session_id
       AND keep.model_key = COALESCE(old.model, '')
       AND keep.input_tokens = old.input_tokens
       AND keep.output_tokens = old.output_tokens
       AND keep.cache_read_tokens = old.cache_read_tokens
       AND keep.cache_creation_tokens = old.cache_creation_tokens
       AND keep.reasoning_tokens = old.reasoning_tokens
      WHERE old.agent = 'codex'
        AND old.source_kind = 'codex-jsonl'
        AND old.source_key IS NOT NULL
        AND old.source_key != ''
        AND old.source_key NOT LIKE '%:total:%:last:%'
        AND old.id != keep.keep_id
    );
    DROP TABLE IF EXISTS temp_codex_old_keep;

    INSERT INTO history_meta (key, value)
    VALUES ('${TOKEN_USAGE_SEMANTIC_CLEANUP_KEY}', '1')
    ON CONFLICT(key) DO UPDATE SET value = excluded.value;
  `);
  }

  // Seed default model pricing (upsert so user edits survive)
  const seedPricing = db.prepare(`
    INSERT INTO model_pricing (model_id, display_name, input_per_million, output_per_million, cache_read_per_million, cache_creation_per_million, is_current)
    VALUES (?, ?, ?, ?, ?, ?, 1)
    ON CONFLICT(model_id) DO NOTHING
  `);
  const DEFAULT_PRICING: Array<[string, string, string, string, string, string]> = [
    // Claude (Anthropic)
    ["claude-opus-4-8", "Claude Opus 4.8", "5", "25", "0.50", "6.25"],
    ["claude-opus-4-8-fast", "Claude Opus 4.8 Fast", "10", "50", "1", "12.5"],
    ["claude-opus-4-7", "Claude Opus 4.7", "5", "25", "0.50", "6.25"],
    ["claude-opus-4-6-20260206", "Claude Opus 4.6", "5", "25", "0.50", "6.25"],
    ["claude-sonnet-4-6-20260217", "Claude Sonnet 4.6", "3", "15", "0.30", "3.75"],
    ["claude-opus-4-5-20251101", "Claude Opus 4.5", "5", "25", "0.50", "6.25"],
    ["claude-sonnet-4-5-20250929", "Claude Sonnet 4.5", "3", "15", "0.30", "3.75"],
    ["claude-haiku-4-5-20251001", "Claude Haiku 4.5", "1", "5", "0.10", "1.25"],
    ["claude-opus-4-20250514", "Claude Opus 4", "15", "75", "1.50", "18.75"],
    ["claude-sonnet-4-20250514", "Claude Sonnet 4", "3", "15", "0.30", "3.75"],
    ["claude-3-5-haiku-20241022", "Claude 3.5 Haiku", "0.80", "4", "0.08", "1"],
    ["claude-3-5-sonnet-20241022", "Claude 3.5 Sonnet", "3", "15", "0.30", "3.75"],
    // Codex / OpenAI
    ["codex-default", "Codex (default)", "1.50", "6", "0.375", "0"],
    ["codex-mini-latest", "Codex Mini", "1.50", "6", "0.375", "0"],
    ["gpt-5.5", "GPT-5.5", "5", "30", "0.50", "0"],
    ["gpt-5", "GPT-5", "1.25", "10", "0.125", "0"],
    ["gpt-4.1", "GPT-4.1", "2", "8", "0.50", "0"],
    // DeepSeek
    ["deepseek-v4-flash", "DeepSeek V4 Flash", "0.14", "0.28", "0.0028", "0"],
    ["deepseek-v4-pro", "DeepSeek V4 Pro", "0.435", "0.87", "0.003625", "0"],
  ];
  for (const row of DEFAULT_PRICING) {
    seedPricing.run(...row);
  }

  const seedPricingHistory = db.prepare(`
    INSERT INTO model_pricing_history (
      model_id, display_name, effective_from, input_per_million, output_per_million,
      cache_read_per_million, cache_creation_per_million, change_kind, is_current
    )
    VALUES (?, ?, 0, ?, ?, ?, ?, 'initial', 1)
    ON CONFLICT(model_id, effective_from) DO NOTHING
  `);
  for (const row of DEFAULT_PRICING) {
    seedPricingHistory.run(...row);
  }

  // Backfill: codex rows that predate model tracking have NULL or "unknown" model
  db.exec(`UPDATE token_usage SET model = 'gpt-5.5' WHERE agent = 'codex' AND (model IS NULL OR model = '' OR model = 'unknown')`);
  // Backfill persisted session summaries after app updates. Token usage rows
  // can predate the session-level model field, so choose the last observed
  // non-empty model for each session.
  db.exec(`
    UPDATE sessions
    SET model = (
      SELECT token_usage.model
      FROM token_usage
      WHERE token_usage.session_id = sessions.id
        AND NULLIF(token_usage.model, '') IS NOT NULL
        AND lower(token_usage.model) != 'unknown'
      ORDER BY token_usage.timestamp DESC, token_usage.id DESC
      LIMIT 1
    )
    WHERE EXISTS (
        SELECT 1
        FROM token_usage
        WHERE token_usage.session_id = sessions.id
          AND NULLIF(token_usage.model, '') IS NOT NULL
          AND lower(token_usage.model) != 'unknown'
      )
  `);
  db.exec(`
    UPDATE sessions
    SET model_source = 'token-usage'
    WHERE model_source IS NULL
      AND NULLIF(model, '') IS NOT NULL
      AND lower(model) != 'unknown'
      AND EXISTS (
        SELECT 1
        FROM token_usage
        WHERE token_usage.session_id = sessions.id
          AND NULLIF(token_usage.model, '') IS NOT NULL
          AND lower(token_usage.model) != 'unknown'
      )
  `);

  function assertOpen() {
    if (isClosed) {
      throw new Error("History store is closed");
    }
  }

  function checkpointWal(mode: "PASSIVE" | "FULL" | "RESTART" | "TRUNCATE" = "PASSIVE") {
    assertOpen();
    db.exec(`PRAGMA wal_checkpoint(${mode})`);
  }

  function tokenUsageProjectFields(entry: TokenUsageWrite): {
    projectPath: string | null;
    projectName: string | null;
  } {
    const explicit = normalizedProjectFields(entry);
    if (explicit.projectPath) {
      return explicit;
    }
    const sessionProject = sessionProjectStmt.get(entry.sessionId) as
      | { projectPath: string | null; projectName: string | null }
      | undefined;
    return normalizedProjectFields({
      projectPath: sessionProject?.projectPath ?? undefined,
      projectName: sessionProject?.projectName ?? undefined,
    });
  }

  const upsertSessionStmt = db.prepare(`
    INSERT INTO sessions (
      id, tool, status, title, latest_task, model, model_source, updated_at, last_user_message_at,
      has_pending_actions, project_path, project_name
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      tool = CASE
        WHEN sessions.tool IS NULL OR sessions.tool = '' THEN excluded.tool
        ELSE sessions.tool
      END,
      status = CASE
        WHEN excluded.updated_at >= sessions.updated_at THEN excluded.status
        ELSE sessions.status
      END,
      title = CASE
        WHEN (sessions.title IS NULL OR sessions.title = '') AND excluded.title IS NOT NULL THEN excluded.title
        WHEN excluded.updated_at >= sessions.updated_at AND excluded.title IS NOT NULL THEN excluded.title
        ELSE sessions.title
      END,
      latest_task = CASE
        WHEN excluded.updated_at >= sessions.updated_at AND excluded.latest_task IS NOT NULL THEN excluded.latest_task
        ELSE sessions.latest_task
      END,
      model = CASE
        WHEN excluded.model IS NOT NULL
          AND (
            sessions.model IS NULL
            OR sessions.model = ''
            OR excluded.updated_at >= sessions.updated_at
          )
        THEN excluded.model
        ELSE sessions.model
      END,
      model_source = CASE
        WHEN excluded.model IS NOT NULL
          AND (
            sessions.model IS NULL
            OR sessions.model = ''
            OR excluded.updated_at >= sessions.updated_at
          )
        THEN excluded.model_source
        ELSE sessions.model_source
      END,
      updated_at = MAX(sessions.updated_at, excluded.updated_at),
      last_user_message_at = CASE
        WHEN sessions.last_user_message_at IS NULL THEN excluded.last_user_message_at
        WHEN excluded.last_user_message_at IS NULL THEN sessions.last_user_message_at
        ELSE MAX(sessions.last_user_message_at, excluded.last_user_message_at)
      END,
      has_pending_actions = CASE
        WHEN excluded.updated_at >= sessions.updated_at THEN excluded.has_pending_actions
        ELSE sessions.has_pending_actions
      END,
      project_path = CASE
        WHEN sessions.project_path IS NULL OR sessions.project_path = '' THEN excluded.project_path
        ELSE sessions.project_path
      END,
      project_name = CASE
        WHEN sessions.project_name IS NULL OR sessions.project_name = '' THEN excluded.project_name
        ELSE sessions.project_name
      END
  `);

  const insertActivityStmt = db.prepare(`
    INSERT INTO session_activity_items (
      item_id, session_id, timestamp, kind, source, title, body, tone, tool_name, tool_phase, meta_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(session_id, item_id) DO NOTHING
  `);

  const insertDebugStmt = db.prepare(`
    INSERT INTO session_event_debug (
      session_id, timestamp, tool, status, event_type, raw_subset_json
    ) VALUES (?, ?, ?, ?, ?, ?)
  `);

  const historyCountsStmt = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM sessions) AS sessionCount,
      (SELECT COUNT(*) FROM session_activity_items) AS activityCount
  `);
  const lastCleanupStmt = db.prepare(`SELECT value FROM history_meta WHERE key = ?`);
  const upsertMetaStmt = db.prepare(`
    INSERT INTO history_meta (key, value)
    VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);
  const pageStmt = db.prepare(`
    SELECT
      insert_seq AS insertSeq,
      item_id AS id,
      timestamp,
      kind,
      source,
      title,
      body,
      tone,
      tool_name AS toolName,
      tool_phase AS toolPhase,
      meta_json
    FROM session_activity_items
    WHERE session_id = ?
      AND (
        ? IS NULL OR timestamp < ?
        OR (timestamp = ? AND insert_seq < ?)
      )
    ORDER BY timestamp DESC, insert_seq DESC
    LIMIT ?
  `);
  const recentSessionsStmt = db.prepare(`
    SELECT id, tool, status, title, latest_task, model, model_source, project_path, project_name, updated_at, last_user_message_at
    FROM sessions
    WHERE updated_at >= ?
      AND (last_user_message_at IS NOT NULL OR tool = 'antigravity')
      AND NOT (
        tool = 'codex'
        AND lower(COALESCE(model, '')) = '${CODEX_AUTO_REVIEW_MODEL}'
      )
    ORDER BY updated_at DESC
    LIMIT ?
  `);
  const sessionTimingItemsStmt = db.prepare(`
    SELECT timestamp, tone
    FROM session_activity_items
    WHERE session_id = ?
    ORDER BY timestamp ASC, insert_seq ASC
  `);
  const sessionUserPromptsStmt = db.prepare(`
    SELECT item_id AS id, body, timestamp
    FROM session_activity_items
    WHERE session_id = ?
      AND kind = 'message'
      AND source = 'user'
    ORDER BY timestamp ASC, insert_seq ASC
  `);
  const deleteActivityBeforeStmt = db.prepare(`DELETE FROM session_activity_items WHERE timestamp < ?`);
  const deleteDebugBeforeStmt = db.prepare(`DELETE FROM session_event_debug WHERE timestamp < ?`);

  // Token usage statements
  const ensureTokenUsageSessionStmt = db.prepare(`
    INSERT INTO sessions (
      id, tool, status, title, latest_task, model, model_source, updated_at, last_user_message_at,
      has_pending_actions, project_path, project_name
    )
    VALUES (?, ?, 'unknown', NULL, NULL, ?, ?, ?, NULL, 0, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      updated_at = MAX(sessions.updated_at, excluded.updated_at),
      model = CASE
        WHEN excluded.model IS NOT NULL AND excluded.updated_at >= sessions.updated_at THEN excluded.model
        WHEN (sessions.model IS NULL OR sessions.model = '') AND excluded.model IS NOT NULL THEN excluded.model
        ELSE sessions.model
      END,
      model_source = CASE
        WHEN excluded.model IS NOT NULL AND excluded.updated_at >= sessions.updated_at THEN excluded.model_source
        WHEN (sessions.model IS NULL OR sessions.model = '') AND excluded.model IS NOT NULL THEN excluded.model_source
        ELSE sessions.model_source
      END,
      project_path = CASE
        WHEN sessions.project_path IS NULL THEN excluded.project_path
        ELSE sessions.project_path
      END,
      project_name = CASE
        WHEN sessions.project_name IS NULL THEN excluded.project_name
        ELSE sessions.project_name
      END
  `);
  const upsertUsageSessionSummaryStmt = db.prepare(`
    INSERT INTO sessions (
      id, tool, status, title, latest_task, updated_at, last_user_message_at,
      has_pending_actions, project_path, project_name
    )
    VALUES (?, ?, 'usage-only', ?, ?, ?, ?, 0, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      tool = CASE
        WHEN sessions.tool IS NULL OR sessions.tool = '' THEN excluded.tool
        ELSE sessions.tool
      END,
      status = CASE
        WHEN sessions.status = 'unknown' THEN excluded.status
        ELSE sessions.status
      END,
      title = CASE
        WHEN sessions.title IS NULL OR sessions.title = '' THEN excluded.title
        ELSE sessions.title
      END,
      latest_task = CASE
        WHEN sessions.latest_task IS NULL OR sessions.latest_task = '' THEN excluded.latest_task
        ELSE sessions.latest_task
      END,
      updated_at = MAX(sessions.updated_at, excluded.updated_at),
      last_user_message_at = CASE
        WHEN sessions.last_user_message_at IS NULL THEN excluded.last_user_message_at
        WHEN excluded.last_user_message_at IS NULL THEN sessions.last_user_message_at
        ELSE MAX(sessions.last_user_message_at, excluded.last_user_message_at)
      END,
      project_path = CASE
        WHEN sessions.project_path IS NULL THEN excluded.project_path
        ELSE sessions.project_path
      END,
      project_name = CASE
        WHEN sessions.project_name IS NULL THEN excluded.project_name
        ELSE sessions.project_name
      END
  `);
  const sessionProjectStmt = db.prepare(`
    SELECT project_path AS projectPath, project_name AS projectName
    FROM sessions
    WHERE id = ?
  `);
  const insertTokenUsageStmt = db.prepare(`
    INSERT INTO token_usage (
      session_id, agent, model, timestamp, input_tokens, output_tokens,
      cache_read_tokens, cache_creation_tokens, reasoning_tokens, source_kind,
      source_key, project_path, project_name
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const findTokenUsageBySourceStmt = db.prepare(`
    SELECT id FROM token_usage WHERE agent = ? AND source_key = ? LIMIT 1
  `);
  const updateTokenUsageByIdStmt = db.prepare(`
    UPDATE token_usage
    SET
      session_id = ?,
      model = ?,
      timestamp = ?,
      input_tokens = ?,
      output_tokens = ?,
      cache_read_tokens = ?,
      cache_creation_tokens = ?,
      reasoning_tokens = ?,
      source_kind = ?,
      project_path = COALESCE(?, project_path),
      project_name = COALESCE(?, project_name)
    WHERE id = ?
  `);
  const deleteLegacyDuplicateTokenUsageStmt = db.prepare(`
    DELETE FROM token_usage
    WHERE (? IS NULL OR id != ?)
      AND session_id = ?
      AND agent = ?
      AND COALESCE(model, '') = COALESCE(?, '')
      AND input_tokens = ?
      AND output_tokens = ?
      AND cache_read_tokens = ?
      AND cache_creation_tokens = ?
      AND reasoning_tokens = ?
      AND (
        source_key IS NULL
        OR source_key = ''
        OR (? = 'codex' AND source_kind = 'codex-jsonl' AND source_key NOT LIKE '%:total:%:last:%')
      )
  `);
  const deleteTokenUsageBeforeStmt = db.prepare(`DELETE FROM token_usage WHERE timestamp < ?`);
  const repairTokenUsageProjectStmt = db.prepare(`
    UPDATE token_usage
    SET
      project_path = COALESCE(
        NULLIF(project_path, ''),
        (SELECT NULLIF(sessions.project_path, '') FROM sessions WHERE sessions.id = token_usage.session_id)
      ),
      project_name = COALESCE(
        NULLIF(project_name, ''),
        (SELECT NULLIF(sessions.project_name, '') FROM sessions WHERE sessions.id = token_usage.session_id)
      )
    WHERE (
        project_path IS NULL OR project_path = ''
        OR project_name IS NULL OR project_name = ''
      )
      AND EXISTS (
        SELECT 1
        FROM sessions
        WHERE sessions.id = token_usage.session_id
          AND NULLIF(sessions.project_path, '') IS NOT NULL
      )
  `);
  const repairSessionProjectFromTokenUsageStmt = db.prepare(`
    UPDATE sessions
    SET
      project_path = COALESCE(
        NULLIF(project_path, ''),
        (
          SELECT NULLIF(token_usage.project_path, '')
          FROM token_usage
          WHERE token_usage.session_id = sessions.id
            AND NULLIF(token_usage.project_path, '') IS NOT NULL
          GROUP BY NULLIF(token_usage.project_path, ''), NULLIF(token_usage.project_name, '')
          ORDER BY
            SUM(token_usage.input_tokens + token_usage.output_tokens + token_usage.cache_read_tokens + token_usage.cache_creation_tokens) DESC,
            COUNT(*) DESC,
            NULLIF(token_usage.project_path, '') ASC
          LIMIT 1
        )
      ),
      project_name = COALESCE(
        NULLIF(project_name, ''),
        (
          SELECT COALESCE(NULLIF(token_usage.project_name, ''), NULLIF(token_usage.project_path, ''))
          FROM token_usage
          WHERE token_usage.session_id = sessions.id
            AND NULLIF(token_usage.project_path, '') IS NOT NULL
          GROUP BY NULLIF(token_usage.project_path, ''), NULLIF(token_usage.project_name, '')
          ORDER BY
            SUM(token_usage.input_tokens + token_usage.output_tokens + token_usage.cache_read_tokens + token_usage.cache_creation_tokens) DESC,
            COUNT(*) DESC,
            NULLIF(token_usage.project_path, '') ASC
          LIMIT 1
        )
      )
    WHERE (
        project_path IS NULL OR project_path = ''
        OR project_name IS NULL OR project_name = ''
      )
      AND EXISTS (
        SELECT 1
        FROM token_usage
        WHERE token_usage.session_id = sessions.id
          AND NULLIF(token_usage.project_path, '') IS NOT NULL
      )
  `);

  const dailyStatsStmt = db.prepare(`
    SELECT
      date(token_usage.timestamp / 1000, 'unixepoch', 'localtime') AS date,
      token_usage.agent AS agent,
      SUM(token_usage.input_tokens) AS inputTokens,
      SUM(token_usage.output_tokens) AS outputTokens,
      SUM(token_usage.cache_read_tokens) AS cacheReadTokens,
      SUM(token_usage.cache_creation_tokens) AS cacheCreationTokens,
      SUM(token_usage.reasoning_tokens) AS reasoningTokens,
      SUM(token_usage.input_tokens + token_usage.output_tokens + token_usage.cache_read_tokens + token_usage.cache_creation_tokens) AS totalTokens,
      COUNT(*) AS requestCount
    FROM token_usage
    LEFT JOIN sessions ON sessions.id = token_usage.session_id
    WHERE token_usage.timestamp >= $start AND token_usage.timestamp < $end
      ${TOKEN_USAGE_FILTERS_SQL}
    GROUP BY date, token_usage.agent
    ORDER BY date ASC, token_usage.agent ASC
  `);

  const modelStatsStmt = db.prepare(`
    SELECT
      COALESCE(token_usage.model, 'unknown') AS model,
      token_usage.agent AS agent,
      SUM(token_usage.input_tokens) AS inputTokens,
      SUM(token_usage.output_tokens) AS outputTokens,
      SUM(token_usage.cache_read_tokens) AS cacheReadTokens,
      SUM(token_usage.cache_creation_tokens) AS cacheCreationTokens,
      SUM(token_usage.input_tokens + token_usage.output_tokens + token_usage.cache_read_tokens + token_usage.cache_creation_tokens) AS totalTokens,
      COUNT(*) AS requestCount,
      CASE WHEN COUNT(mph.model_id) = 0 THEN NULL ELSE SUM(${HISTORICAL_ROW_COST_SQL}) END AS estimatedCost,
      SUM(CASE WHEN mph.model_id IS NOT NULL THEN token_usage.input_tokens + token_usage.output_tokens + token_usage.cache_read_tokens + token_usage.cache_creation_tokens ELSE 0 END) AS pricedTokens,
      SUM(CASE WHEN mph.model_id IS NULL THEN token_usage.input_tokens + token_usage.output_tokens + token_usage.cache_read_tokens + token_usage.cache_creation_tokens ELSE 0 END) AS unpricedTokens,
      SUM(CASE WHEN mph.model_id IS NULL THEN 1 ELSE 0 END) AS unpricedRequests,
      MAX(mph.model_id) AS pricingModelId
    FROM token_usage
    LEFT JOIN sessions ON sessions.id = token_usage.session_id
    ${HISTORICAL_PRICING_JOIN}
    WHERE token_usage.timestamp >= $start AND token_usage.timestamp < $end
      ${TOKEN_USAGE_FILTERS_SQL}
    GROUP BY COALESCE(token_usage.model, 'unknown'), token_usage.agent
    ORDER BY totalTokens DESC
  `);

  const agentStatsStmt = db.prepare(`
    SELECT
      token_usage.agent AS agent,
      SUM(token_usage.input_tokens) AS inputTokens,
      SUM(token_usage.output_tokens) AS outputTokens,
      SUM(token_usage.cache_read_tokens) AS cacheReadTokens,
      SUM(token_usage.cache_creation_tokens) AS cacheCreationTokens,
      SUM(token_usage.input_tokens + token_usage.output_tokens + token_usage.cache_read_tokens + token_usage.cache_creation_tokens) AS totalTokens,
      COUNT(*) AS requestCount,
      SUM(${HISTORICAL_ROW_COST_SQL}) AS estimatedCost,
      SUM(CASE WHEN mph.model_id IS NULL THEN token_usage.input_tokens + token_usage.output_tokens + token_usage.cache_read_tokens + token_usage.cache_creation_tokens ELSE 0 END) AS unpricedTokens,
      SUM(CASE WHEN mph.model_id IS NULL THEN 1 ELSE 0 END) AS unpricedRequests
    FROM token_usage
    LEFT JOIN sessions ON sessions.id = token_usage.session_id
    ${HISTORICAL_PRICING_JOIN}
    WHERE token_usage.timestamp >= $start AND token_usage.timestamp < $end
      ${TOKEN_USAGE_FILTERS_SQL}
    GROUP BY token_usage.agent
    ORDER BY totalTokens DESC
  `);

  const projectStatsStmt = db.prepare(`
    SELECT
      COALESCE(
        NULLIF(token_usage.project_path, ''),
        NULLIF(sessions.project_path, ''),
        '${UNKNOWN_PROJECT_PATH}'
      ) AS projectPath,
      COALESCE(
        NULLIF(token_usage.project_name, ''),
        NULLIF(sessions.project_name, ''),
        '${UNKNOWN_PROJECT_NAME}'
      ) AS projectName,
      SUM(token_usage.input_tokens) AS inputTokens,
      SUM(token_usage.output_tokens) AS outputTokens,
      SUM(token_usage.cache_read_tokens) AS cacheReadTokens,
      SUM(token_usage.cache_creation_tokens) AS cacheCreationTokens,
      SUM(token_usage.input_tokens + token_usage.output_tokens + token_usage.cache_read_tokens + token_usage.cache_creation_tokens) AS totalTokens,
      COUNT(*) AS requestCount,
      SUM(${HISTORICAL_ROW_COST_SQL}) AS estimatedCost,
      SUM(CASE WHEN mph.model_id IS NULL THEN token_usage.input_tokens + token_usage.output_tokens + token_usage.cache_read_tokens + token_usage.cache_creation_tokens ELSE 0 END) AS unpricedTokens,
      SUM(CASE WHEN mph.model_id IS NULL THEN 1 ELSE 0 END) AS unpricedRequests,
      MIN(token_usage.timestamp) AS firstSeenAt,
      MAX(token_usage.timestamp) AS lastSeenAt
    FROM token_usage
    LEFT JOIN sessions ON sessions.id = token_usage.session_id
    ${HISTORICAL_PRICING_JOIN}
    WHERE token_usage.timestamp >= $start AND token_usage.timestamp < $end
      ${TOKEN_USAGE_FILTERS_SQL}
    GROUP BY projectPath
    ORDER BY
      CASE WHEN projectPath = '${UNKNOWN_PROJECT_PATH}' THEN 1 ELSE 0 END ASC,
      totalTokens DESC,
      requestCount DESC,
      projectName ASC
  `);

  const topSessionStatsStmt = db.prepare(`
    SELECT
      token_usage.session_id AS sessionId,
      COALESCE(NULLIF(sessions.title, ''), NULLIF(sessions.latest_task, '')) AS title,
      MIN(token_usage.agent) AS agent,
      COALESCE(MAX(NULLIF(token_usage.model, '')), 'unknown') AS model,
      SUM(token_usage.input_tokens) AS inputTokens,
      SUM(token_usage.output_tokens) AS outputTokens,
      SUM(token_usage.cache_read_tokens) AS cacheReadTokens,
      SUM(token_usage.cache_creation_tokens) AS cacheCreationTokens,
      SUM(token_usage.input_tokens + token_usage.output_tokens + token_usage.cache_read_tokens + token_usage.cache_creation_tokens) AS totalTokens,
      COUNT(*) AS requestCount,
      CASE WHEN COUNT(mph.model_id) = 0 THEN NULL ELSE SUM(${HISTORICAL_ROW_COST_SQL}) END AS estimatedCost,
      MIN(token_usage.timestamp) AS firstSeenAt,
      MAX(token_usage.timestamp) AS lastSeenAt
    FROM token_usage
    LEFT JOIN sessions ON sessions.id = token_usage.session_id
    ${HISTORICAL_PRICING_JOIN}
    WHERE token_usage.timestamp >= $start AND token_usage.timestamp < $end
      ${TOKEN_USAGE_FILTERS_SQL}
    GROUP BY token_usage.session_id
    ORDER BY totalTokens DESC
    LIMIT $limit
  `);

  const rankedSessionsStmt = db.prepare(`
    WITH usage AS (
      SELECT
        token_usage.session_id AS sessionId,
        MIN(token_usage.agent) AS agent,
        COUNT(*) AS requestCount,
        SUM(token_usage.input_tokens + token_usage.output_tokens + token_usage.cache_read_tokens + token_usage.cache_creation_tokens) AS totalTokens,
        CASE WHEN COUNT(mph.model_id) = 0 THEN NULL ELSE SUM(${HISTORICAL_ROW_COST_SQL}) END AS estimatedCost,
        SUM(CASE WHEN mph.model_id IS NULL THEN 1 ELSE 0 END) AS unpricedRequests,
        MAX(NULLIF(token_usage.project_name, '${UNKNOWN_PROJECT_NAME}')) AS projectName
      FROM token_usage
      LEFT JOIN sessions ON sessions.id = token_usage.session_id
      ${HISTORICAL_PRICING_JOIN}
      WHERE token_usage.timestamp >= $start AND token_usage.timestamp < $end
        ${TOKEN_USAGE_FILTERS_SQL}
      GROUP BY token_usage.session_id
    )
    SELECT usage.*, substr(COALESCE(NULLIF(sessions.title, ''), NULLIF(sessions.latest_task, '')), 1, 240) AS title,
           COALESCE(NULLIF(sessions.project_name, '${UNKNOWN_PROJECT_NAME}'), usage.projectName) AS resolvedProject,
           COUNT(*) OVER () AS sessionCount,
           SUM(
             CASE
               WHEN $sort = 'requests' THEN requestCount
               WHEN $sort = 'cost' THEN COALESCE(estimatedCost, 0)
               ELSE totalTokens
             END
           ) OVER () AS metricTotal
    FROM usage LEFT JOIN sessions ON sessions.id = usage.sessionId
    ORDER BY
      CASE
        WHEN $sort = 'requests' THEN requestCount
        WHEN $sort = 'cost' THEN COALESCE(estimatedCost, -1)
        ELSE totalTokens
      END DESC,
      usage.totalTokens DESC,
      usage.sessionId
    LIMIT ${SESSION_RANK_PAGE_SIZE} OFFSET $offset
  `);
  const analysisEventsStmt = db.prepare(`
    SELECT item_id AS id, timestamp, kind, source, tone, tool_phase AS phase,
           COALESCE(NULLIF(tool_name, ''), title) AS name,
           CASE WHEN json_valid(meta_json) THEN
             CASE WHEN json_type(meta_json, '$.callId') = 'text' THEN json_extract(meta_json, '$.callId') END
           END AS callId,
           CASE WHEN kind IN ('tool', 'message') OR tone IN ('waiting', 'error')
             THEN substr(COALESCE(NULLIF(body, ''), title), 1, 240) ELSE '' END AS excerpt
    FROM session_activity_items WHERE session_id = ?
    ORDER BY timestamp, insert_seq
  `);
  const analysisGenerationsStmt = db.prepare(`
    SELECT token_usage.timestamp AS timestamp, token_usage.model AS model,
           token_usage.input_tokens AS inputTokens, token_usage.output_tokens AS outputTokens,
           token_usage.cache_read_tokens AS cacheReadTokens, token_usage.cache_creation_tokens AS cacheCreationTokens,
           CASE WHEN mph.model_id IS NULL THEN NULL ELSE ${HISTORICAL_ROW_COST_SQL} END AS cost
    FROM token_usage
    ${HISTORICAL_PRICING_JOIN}
    WHERE token_usage.session_id = ?
    ORDER BY token_usage.timestamp
  `);
  const analysisTitleStmt = db.prepare(`
    SELECT substr(COALESCE(NULLIF(title, ''), NULLIF(latest_task, '')), 1, 240) AS title
    FROM sessions WHERE id = ?
  `);
  const exportSessionStmt = db.prepare(`
    SELECT id, tool, status, title, latest_task AS latestTask, model,
           project_path AS projectPath, project_name AS projectName,
           last_user_message_at AS startedAt, updated_at AS updatedAt
    FROM sessions WHERE id = ?
  `);
  const exportActivityItemsStmt = db.prepare(`
    SELECT item_id AS id, kind, source, title, body, timestamp, tone,
           tool_name AS toolName, tool_phase AS toolPhase, meta_json AS metaJson
    FROM session_activity_items
    WHERE session_id = ?
    ORDER BY timestamp ASC, insert_seq ASC
    LIMIT 2000
  `);

  const sessionTokenUsageStmt = db.prepare(`
    SELECT
      token_usage.agent AS agent,
      COALESCE(token_usage.model, 'unknown') AS model,
      SUM(token_usage.input_tokens) AS inputTokens,
      SUM(token_usage.output_tokens) AS outputTokens,
      SUM(token_usage.cache_read_tokens) AS cacheReadTokens,
      SUM(token_usage.cache_creation_tokens) AS cacheCreationTokens,
      SUM(token_usage.reasoning_tokens) AS reasoningTokens,
      SUM(token_usage.input_tokens + token_usage.output_tokens + token_usage.cache_read_tokens + token_usage.cache_creation_tokens) AS totalTokens,
      COUNT(*) AS requestCount,
      CASE WHEN COUNT(mph.model_id) = COUNT(*) THEN SUM(${HISTORICAL_ROW_COST_SQL}) END AS estimatedCost,
      MIN(token_usage.timestamp) AS firstSeenAt,
      MAX(token_usage.timestamp) AS lastSeenAt
    FROM token_usage
    ${HISTORICAL_PRICING_JOIN}
    WHERE token_usage.session_id = ?
    GROUP BY token_usage.agent, token_usage.model
    ORDER BY totalTokens DESC
  `);

  const sessionStatsStmt = db.prepare(`
    SELECT
      tool AS agent,
      status,
      COUNT(*) AS count
    FROM sessions
    WHERE updated_at >= ? AND updated_at < ?
    GROUP BY tool, status
    ORDER BY count DESC
  `);

  const modelPricingStmt = db.prepare(`SELECT * FROM model_pricing ORDER BY model_id ASC`);
  const modelPricingHistoryStmt = db.prepare(`
    SELECT *
    FROM model_pricing_history
    ORDER BY model_id ASC, effective_from ASC
  `);
  const upsertModelPricingStmt = db.prepare(`
    INSERT INTO model_pricing (model_id, display_name, input_per_million, output_per_million, cache_read_per_million, cache_creation_per_million, is_current)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(model_id) DO UPDATE SET
      display_name = excluded.display_name,
      input_per_million = excluded.input_per_million,
      output_per_million = excluded.output_per_million,
      cache_read_per_million = excluded.cache_read_per_million,
      cache_creation_per_million = excluded.cache_creation_per_million,
      is_current = excluded.is_current
  `);
  const upsertModelPricingHistoryStmt = db.prepare(`
    INSERT INTO model_pricing_history (
      model_id, display_name, effective_from, input_per_million, output_per_million,
      cache_read_per_million, cache_creation_per_million, change_kind, note, is_current
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(model_id, effective_from) DO UPDATE SET
      display_name = excluded.display_name,
      input_per_million = excluded.input_per_million,
      output_per_million = excluded.output_per_million,
      cache_read_per_million = excluded.cache_read_per_million,
      cache_creation_per_million = excluded.cache_creation_per_million,
      change_kind = excluded.change_kind,
      note = excluded.note,
      is_current = excluded.is_current
  `);
  const deleteModelPricingStmt = db.prepare(`DELETE FROM model_pricing`);
  const deleteModelPricingHistoryStmt = db.prepare(`DELETE FROM model_pricing_history`);
  const latestQuotaSampleStmt = db.prepare(`
    SELECT remaining_percent AS remainingPercent, reset_at AS resetAt, sampled_at AS sampledAt
    FROM quota_samples
    WHERE provider = ? AND window_id = ?
    ORDER BY sampled_at DESC
    LIMIT 1
  `);
  const insertQuotaSampleStmt = db.prepare(`
    INSERT OR REPLACE INTO quota_samples (provider, window_id, label, remaining_percent, reset_at, sampled_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const deleteQuotaSamplesBeforeStmt = db.prepare(`DELETE FROM quota_samples WHERE sampled_at < ?`);
  const quotaSamplesStmt = db.prepare(`
    SELECT provider, window_id AS windowId, label, remaining_percent AS remainingPercent,
      reset_at AS resetAt, sampled_at AS sampledAt
    FROM quota_samples
    WHERE sampled_at >= ? AND sampled_at <= ?
    ORDER BY provider, window_id, sampled_at
  `);
  const tokenUsageSessionIdsStmt = db.prepare(`
    SELECT DISTINCT session_id AS sessionId
    FROM token_usage
    WHERE agent = ?
      AND (? = '' OR source_key IS NULL OR substr(source_key, 1, length(?)) != ?)
  `);
  const deleteTokenUsageBySourceKeyPrefixStmt = db.prepare(`
    DELETE FROM token_usage
    WHERE agent = ? AND session_id = ? AND substr(source_key, 1, length(?)) = ?
  `);
  const getCurrentModelIdsStmt = db.prepare(`
    SELECT model_id
    FROM (
      SELECT NULLIF(TRIM(model), '') AS model_id
      FROM token_usage
      UNION
      SELECT NULLIF(TRIM(model), '') AS model_id
      FROM sessions
    )
    WHERE model_id IS NOT NULL
      AND LOWER(model_id) != 'unknown'
    ORDER BY model_id ASC
  `);
  const getHistoryMetaStmt = db.prepare(`SELECT value FROM history_meta WHERE key = ?`);
  const upsertHistoryMetaStmt = db.prepare(`
    INSERT INTO history_meta (key, value)
    VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);

  function getDiagnostics(): HistoryDiagnostics {
    assertOpen();
    const counts = historyCountsStmt.get() as { sessionCount: number; activityCount: number };
    const cleanup = lastCleanupStmt.get(LAST_CLEANUP_AT_KEY) as { value: string } | undefined;
    return {
      enabled: true,
      dbPath: options.dbPath,
      dbSizeBytes: totalSqliteSize(options.dbPath),
      estimatedSessionCount: counts.sessionCount,
      estimatedActivityCount: counts.activityCount,
      lastCleanupAt: cleanup ? Number.parseInt(cleanup.value, 10) : null,
    };
  }

  function writeSessionEvent(write: PersistedSessionWrite) {
    assertOpen();
    const project = normalizedProjectFields(write.session);
    const model = normalizedSessionModel(write.session.model);
    const modelSource = normalizedSessionModelSource(write.session.modelSource, model);
    runInTransaction(() => {
      upsertSessionStmt.run(
        write.session.id,
        write.session.tool,
        write.session.status,
        write.session.title ?? null,
        write.session.latestTask ?? null,
        model,
        modelSource,
        write.session.updatedAt,
        write.session.lastUserMessageAt ?? null,
        write.session.hasPendingActions ? 1 : 0,
        project.projectPath,
        project.projectName,
      );

      for (const item of write.activityItems) {
        insertActivityStmt.run(
          item.id,
          write.session.id,
          item.timestamp,
          item.kind,
          item.source,
          item.title,
          item.body,
          item.tone ?? null,
          item.toolName ?? null,
          item.toolPhase ?? null,
          item.meta ? JSON.stringify(item.meta) : null,
        );
      }

      if (write.debugEvent) {
        insertDebugStmt.run(
          write.session.id,
          write.debugEvent.timestamp,
          write.debugEvent.tool,
          write.debugEvent.status,
          write.debugEvent.eventType ?? null,
          JSON.stringify(write.debugEvent.rawSubset),
        );
      }
    });
  }

  function getSessionHistoryPage(request: SessionHistoryPageRequest): SessionHistoryPage {
    assertOpen();
    const limit = normalizeLimit(request.limit);
    const cursor = request.cursor ? decodeCursor(request.cursor) : null;
    const rows = pageStmt.all(
      request.sessionId,
      cursor ? cursor.timestamp : null,
      cursor ? cursor.timestamp : null,
      cursor ? cursor.timestamp : null,
      cursor ? cursor.insertSeq : null,
      limit + 1,
    ) as Array<{
      insertSeq: number;
      id: string;
      timestamp: number;
      kind: ActivityItem["kind"];
      source: ActivityItem["source"];
      title: string;
      body: string;
      tone: ActivityItem["tone"];
      toolName: string | null;
      toolPhase: ActivityItem["toolPhase"];
      meta_json: string | null;
    }>;

    const hasMore = rows.length > limit;
    const pageRows = rows.slice(0, limit);
    const items: ActivityItem[] = pageRows.map((row) => ({
      id: row.id,
      timestamp: row.timestamp,
      kind: row.kind,
      source: row.source,
      title: row.title,
      body: row.body,
      ...(row.tone ? { tone: row.tone } : {}),
      ...(row.toolName ? { toolName: row.toolName } : {}),
      ...(row.toolPhase ? { toolPhase: row.toolPhase } : {}),
      ...(row.meta_json ? { meta: parseJsonObject(row.meta_json) } : {}),
    }));

    const lastRow = pageRows.at(-1);
    return {
      items,
      nextCursor:
        hasMore && lastRow
          ? encodeCursor({ timestamp: lastRow.timestamp, insertSeq: lastRow.insertSeq })
          : null,
      hasMore,
    };
  }

  function getRecentSessions(opts: GetRecentSessionsOptions): SessionSeedRecord[] {
    assertOpen();
    const cutoff =
      typeof opts.maxAgeMs === "number" && Number.isFinite(opts.maxAgeMs)
        ? now() - opts.maxAgeMs
        : 0;
    const limit = Math.max(1, Math.min(opts.limit, 500));
    const rows = recentSessionsStmt.all(cutoff, limit) as Array<{
      id: string;
      tool: string;
      status: string;
      title: string | null;
      latest_task: string | null;
      model: string | null;
      model_source: SessionModelSource | null;
      updated_at: number;
      last_user_message_at: number | null;
      project_path: string | null;
      project_name: string | null;
    }>;
    return rows.map((row) => {
      const activityItems = sessionTimingItemsStmt.all(row.id) as Array<{
        timestamp: number;
        tone: ActivityItem["tone"] | null;
      }>;
      const timing = computeSessionTiming({
        status: row.status,
        updatedAt: row.updated_at,
        lastUserMessageAt: row.last_user_message_at,
        activityItems: activityItems.map((item) => ({
          timestamp: item.timestamp,
          ...(item.tone ? { tone: item.tone } : {}),
        })),
      }, now());
      const userPrompts = sessionUserPromptsStmt.all(row.id) as UserPromptSummary[];
      return {
        id: row.id,
        tool: row.tool,
        status: row.status,
        title: row.title,
        latestTask: row.latest_task,
        model: row.model,
        modelSource: row.model_source,
        ...normalizedProjectFields({
          projectPath: row.project_path ?? undefined,
          projectName: row.project_name ?? undefined,
        }),
        updatedAt: row.updated_at,
        lastUserMessageAt: row.last_user_message_at,
        ...(timing.startedAt !== undefined ? { startedAt: timing.startedAt } : {}),
        ...(timing.sessionDurationMs !== undefined
          ? { sessionDurationMs: timing.sessionDurationMs }
          : {}),
        ...(timing.latestRunningDurationMs !== undefined
          ? { latestRunningDurationMs: timing.latestRunningDurationMs }
          : {}),
        ...(userPrompts.length > 0 ? { userPrompts } : {}),
      };
    });
  }

  function writeTokenUsage(entry: TokenUsageWrite) {
    assertOpen();
    const project = tokenUsageProjectFields(entry);
    const sourceKey =
      typeof entry.sourceKey === "string" && entry.sourceKey.trim()
        ? entry.sourceKey.trim()
        : null;
    const sourceKind =
      typeof entry.sourceKind === "string" && entry.sourceKind.trim()
        ? entry.sourceKind.trim()
        : null;
    const inputTokens = entry.inputTokens ?? 0;
    const outputTokens = entry.outputTokens ?? 0;
    const cacheReadTokens = entry.cacheReadTokens ?? 0;
    const cacheCreationTokens = entry.cacheCreationTokens ?? 0;
    const reasoningTokens = entry.reasoningTokens ?? 0;

    runInTransaction(() => {
      ensureTokenUsageSessionStmt.run(
        entry.sessionId,
        entry.agent,
        normalizedSessionModel(entry.model),
        normalizedSessionModel(entry.model) ? "token-usage" : null,
        entry.timestamp,
        project.projectPath,
        project.projectName,
      );
      const existing =
        sourceKey !== null
          ? (findTokenUsageBySourceStmt.get(entry.agent, sourceKey) as { id: number } | undefined)
          : undefined;
      if (sourceKey !== null) {
        deleteLegacyDuplicateTokenUsageStmt.run(
          existing?.id ?? null,
          existing?.id ?? null,
          entry.sessionId,
          entry.agent,
          entry.model ?? null,
          inputTokens,
          outputTokens,
          cacheReadTokens,
          cacheCreationTokens,
          reasoningTokens,
          entry.agent,
        );
      }
      if (existing) {
        updateTokenUsageByIdStmt.run(
          entry.sessionId,
          entry.model ?? null,
          entry.timestamp,
          inputTokens,
          outputTokens,
          cacheReadTokens,
          cacheCreationTokens,
          reasoningTokens,
          sourceKind,
          project.projectPath,
          project.projectName,
          existing.id,
        );
      } else {
        insertTokenUsageStmt.run(
          entry.sessionId,
          entry.agent,
          entry.model ?? null,
          entry.timestamp,
          inputTokens,
          outputTokens,
          cacheReadTokens,
          cacheCreationTokens,
          reasoningTokens,
          sourceKind,
          sourceKey,
          project.projectPath,
          project.projectName,
        );
      }
    });
  }

  function repairTokenUsageProjectAttribution(): number {
    assertOpen();
    db.exec("BEGIN");
    try {
      const sessionResult = repairSessionProjectFromTokenUsageStmt.run() as { changes?: number };
      const usageResult = repairTokenUsageProjectStmt.run() as { changes?: number };
      db.exec("COMMIT");
      return (
        (typeof sessionResult.changes === "number" ? sessionResult.changes : 0) +
        (typeof usageResult.changes === "number" ? usageResult.changes : 0)
      );
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  function writeUsageSessionSummary(summary: UsageSessionSummaryWrite) {
    assertOpen();
    const title = summary.title.trim();
    if (!title) {
      return;
    }
    const project = normalizedProjectFields(summary);
    upsertUsageSessionSummaryStmt.run(
      summary.sessionId,
      summary.agent,
      title,
      title,
      summary.timestamp,
      summary.timestamp,
      project.projectPath,
      project.projectName,
    );
  }

  function getTokenUsageDailyStats(
    startMs: number,
    endMs: number,
    agentOrFilters?: string | TokenStatsFilters,
  ): DailyTokenStats[] {
    assertOpen();
    const filterParams = normalizeTokenStatsFilters(agentOrFilters);
    const rows = dailyStatsStmt.all({
      $start: startMs,
      $end: endMs,
      ...filterParams,
    }) as Array<{
      date: string;
      agent: string;
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens: number;
      cacheCreationTokens: number;
      reasoningTokens: number;
      totalTokens: number;
      requestCount: number;
    }>;
    return rows.map((row) => ({
      date: row.date,
      agent: row.agent,
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      cacheReadTokens: row.cacheReadTokens,
      cacheCreationTokens: row.cacheCreationTokens,
      reasoningTokens: row.reasoningTokens,
      totalTokens: row.totalTokens,
      requestCount: row.requestCount,
    }));
  }

  function getTokenUsageByModel(
    startMs: number,
    endMs: number,
    agentOrFilters?: string | TokenStatsFilters,
  ): ModelTokenStats[] {
    assertOpen();
    const filterParams = normalizeTokenStatsFilters(agentOrFilters);
    const rows = modelStatsStmt.all({
      $start: startMs,
      $end: endMs,
      ...filterParams,
    }) as Array<{
      model: string;
      agent: string;
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens: number;
      cacheCreationTokens: number;
      totalTokens: number;
      requestCount: number;
      estimatedCost: number | null;
      pricedTokens: number;
      unpricedTokens: number;
      unpricedRequests: number;
      pricingModelId: string | null;
    }>;
    return rows.map((row) => ({
      model: row.model,
      agent: row.agent,
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      cacheReadTokens: row.cacheReadTokens,
      cacheCreationTokens: row.cacheCreationTokens,
      totalTokens: row.totalTokens,
      requestCount: row.requestCount,
      ...(row.estimatedCost === null ? {} : { estimatedCost: row.estimatedCost }),
      pricedTokens: row.pricedTokens,
      unpricedTokens: row.unpricedTokens,
      unpricedRequests: row.unpricedRequests,
      pricingModelId: row.pricingModelId,
    }));
  }

  function getTokenUsageByAgent(
    startMs: number,
    endMs: number,
    agentOrFilters?: string | TokenStatsFilters,
  ): AgentTokenStats[] {
    assertOpen();
    const filterParams = normalizeTokenStatsFilters(agentOrFilters);
    const rows = agentStatsStmt.all({
      $start: startMs,
      $end: endMs,
      ...filterParams,
    }) as Array<{
      agent: string;
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens: number;
      cacheCreationTokens: number;
      totalTokens: number;
      requestCount: number;
      estimatedCost: number | null;
      unpricedTokens: number;
      unpricedRequests: number;
    }>;
    return rows.map((row) => ({
      agent: row.agent,
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      cacheReadTokens: row.cacheReadTokens,
      cacheCreationTokens: row.cacheCreationTokens,
      totalTokens: row.totalTokens,
      requestCount: row.requestCount,
      estimatedCost: row.estimatedCost ?? 0,
      unpricedTokens: row.unpricedTokens,
      unpricedRequests: row.unpricedRequests,
    }));
  }

  function getTokenUsageByProject(
    startMs: number,
    endMs: number,
    agentOrFilters?: string | TokenStatsFilters,
  ): ProjectTokenStats[] {
    assertOpen();
    const filterParams = normalizeTokenStatsFilters(agentOrFilters);
    const rows = projectStatsStmt.all({
      $start: startMs,
      $end: endMs,
      ...filterParams,
    }) as Array<{
      projectPath: string;
      projectName: string;
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens: number;
      cacheCreationTokens: number;
      totalTokens: number;
      requestCount: number;
      estimatedCost: number | null;
      unpricedTokens: number;
      unpricedRequests: number;
      firstSeenAt: number;
      lastSeenAt: number;
    }>;
    return rows.map((row) => ({
      projectPath: row.projectPath,
      projectName: row.projectName,
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      cacheReadTokens: row.cacheReadTokens,
      cacheCreationTokens: row.cacheCreationTokens,
      totalTokens: row.totalTokens,
      requestCount: row.requestCount,
      estimatedCost: row.estimatedCost ?? 0,
      unpricedTokens: row.unpricedTokens,
      unpricedRequests: row.unpricedRequests,
      firstSeenAt: row.firstSeenAt,
      lastSeenAt: row.lastSeenAt,
    }));
  }

  function getTopTokenUsageSessions(
    startMs: number,
    endMs: number,
    agentOrFilters?: string | TokenStatsFilters,
    limit = 20,
  ): SessionTokenStats[] {
    assertOpen();
    const normalizedLimit = Math.max(1, Math.min(100, Math.trunc(limit)));
    const filterParams = normalizeTokenStatsFilters(agentOrFilters);
    const rows = topSessionStatsStmt.all({
      $start: startMs,
      $end: endMs,
      ...filterParams,
      $limit: normalizedLimit,
    }) as Array<{
      sessionId: string;
      title: string | null;
      agent: string;
      model: string;
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens: number;
      cacheCreationTokens: number;
      totalTokens: number;
      requestCount: number;
      estimatedCost: number | null;
      firstSeenAt: number;
      lastSeenAt: number;
    }>;
    return rows.map((row) => ({
      sessionId: row.sessionId,
      ...(row.title ? { title: row.title } : {}),
      agent: row.agent,
      model: row.model,
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      cacheReadTokens: row.cacheReadTokens,
      cacheCreationTokens: row.cacheCreationTokens,
      totalTokens: row.totalTokens,
      requestCount: row.requestCount,
      ...(row.estimatedCost === null ? {} : { estimatedCost: row.estimatedCost }),
      firstSeenAt: row.firstSeenAt,
      lastSeenAt: row.lastSeenAt,
    }));
  }

  function getRankedUsageSessions(
    startMs: number,
    endMs: number,
    order: SessionRankOrder,
    page: number,
    filters?: SessionRankFilters,
  ): SessionRankPage {
    assertOpen();
    const filterParams = normalizeTokenStatsFilters(filters);
    const rows = rankedSessionsStmt.all({
      $sort: order,
      $start: startMs,
      $end: endMs,
      ...filterParams,
      $offset: page * SESSION_RANK_PAGE_SIZE,
    }) as Array<
      RankedUsageSession & {
        sessionCount: number;
        metricTotal: number;
        resolvedProject: string | null;
      }
    >;
    return {
      count: rows[0]?.sessionCount ?? 0,
      metricTotal: rows[0]?.metricTotal ?? 0,
      rows: rows.map(
        ({ sessionId, agent, title, requestCount, totalTokens, estimatedCost, unpricedRequests, resolvedProject }) => ({
          sessionId,
          agent,
          title,
          requestCount,
          totalTokens,
          estimatedCost: estimatedCost ?? null,
          unpricedRequests: unpricedRequests ?? 0,
          projectName: resolvedProject,
        }),
      ),
    };
  }

  function getPersistedCoverageStats(): PersistedCoverageStats {
    assertOpen();
    const sessionRows = db
      .prepare(`SELECT tool AS agent, COUNT(*) AS count, MAX(updated_at) AS lastUpdatedAt FROM sessions GROUP BY tool`)
      .all() as Array<{ agent: string; count: number; lastUpdatedAt: number | null }>;
    const tokenRows = db
      .prepare(`SELECT agent, COUNT(*) AS rows, MAX(timestamp) AS lastTimestamp FROM token_usage GROUP BY agent`)
      .all() as Array<{ agent: string; rows: number; lastTimestamp: number | null }>;
    const magpie = db
      .prepare(
        `SELECT COUNT(*) AS rows, MAX(timestamp) AS lastTimestamp FROM token_usage WHERE source_kind = 'magpie-usage'`,
      )
      .get() as { rows: number; lastTimestamp: number | null } | undefined;

    const sessionsByAgent: PersistedCoverageStats["sessionsByAgent"] = {};
    for (const row of sessionRows) {
      sessionsByAgent[row.agent] = { count: row.count, lastUpdatedAt: row.lastUpdatedAt };
    }
    const tokensByAgent: PersistedCoverageStats["tokensByAgent"] = {};
    for (const row of tokenRows) {
      tokensByAgent[row.agent] = { rows: row.rows, lastTimestamp: row.lastTimestamp };
    }
    return {
      sessionsByAgent,
      tokensByAgent,
      magpieRows: magpie?.rows ?? 0,
      magpieLastTimestamp: magpie?.lastTimestamp ?? null,
    };
  }

  function getSessionActivityAnalysis(sessionId: string, liveItems?: ActivityItem[]) {
    assertOpen();
    const events = analysisEventsStmt.iterate(sessionId) as Iterable<AnalysisEvent>;
    const generations = analysisGenerationsStmt.iterate(sessionId) as Iterable<AnalysisGeneration>;
    const analysis = analyzeSessionActivity(events, liveItems, generations);
    const record = analysisTitleStmt.get(sessionId) as { title: string | null } | undefined;
    if (record?.title) analysis.title = record.title;
    return analysis;
  }

  function getSessionExportBundle(sessionId: string): {
    session: {
      id: string;
      tool: string;
      status: string;
      title: string | null;
      latestTask: string | null;
      model: string | null;
      projectPath: string | null;
      projectName: string | null;
      startedAt: number | null;
      updatedAt: number;
    };
    items: ActivityItem[];
    generations: AnalysisGeneration[];
  } | null {
    assertOpen();
    const row = exportSessionStmt.get(sessionId) as
      | {
          id: string;
          tool: string;
          status: string;
          title: string | null;
          latestTask: string | null;
          model: string | null;
          projectPath: string | null;
          projectName: string | null;
          startedAt: number | null;
          updatedAt: number;
        }
      | undefined;
    if (!row) return null;
    const rawItems = exportActivityItemsStmt.all(sessionId) as Array<{
      id: string;
      kind: ActivityItem["kind"];
      source: ActivityItem["source"];
      title: string;
      body: string;
      timestamp: number;
      tone: ActivityItem["tone"] | null;
      toolName: string | null;
      toolPhase: ActivityItem["toolPhase"] | null;
      metaJson: string | null;
    }>;
    const items: ActivityItem[] = rawItems.map((item) => {
      let meta: Record<string, unknown> | undefined;
      if (item.metaJson) {
        try {
          const parsed = JSON.parse(item.metaJson);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            meta = parsed as Record<string, unknown>;
          }
        } catch {
          // ignore malformed meta json
        }
      }
      return {
        id: item.id,
        kind: item.kind,
        source: item.source,
        title: item.title,
        body: item.body,
        timestamp: item.timestamp,
        ...(item.tone ? { tone: item.tone } : {}),
        ...(item.toolName ? { toolName: item.toolName } : {}),
        ...(item.toolPhase ? { toolPhase: item.toolPhase } : {}),
        ...(meta ? { meta } : {}),
      };
    });
    const generations = analysisGenerationsStmt.all(sessionId) as AnalysisGeneration[];
    return { session: row, items, generations };
  }

  function getGlobalToolObservability(
    startMs: number,
    endMs: number,
    filters: { agent?: string; projectPath?: string } = {},
  ): GlobalToolObservability {
    assertOpen();
    const conditions = ["a.kind = 'tool'", "a.timestamp >= ?", "a.timestamp <= ?"];
    const params: (string | number)[] = [startMs, endMs];
    if (filters.agent && filters.agent.trim()) {
      conditions.push("s.tool = ?");
      params.push(filters.agent.trim());
    }
    if (filters.projectPath && filters.projectPath.trim()) {
      conditions.push("s.project_path = ?");
      params.push(filters.projectPath.trim());
    }
    const stmt = db.prepare(`
      SELECT
        a.session_id AS sessionId,
        a.timestamp AS timestamp,
        COALESCE(NULLIF(a.tool_name, ''), NULLIF(a.title, ''), 'Tool') AS name,
        a.tool_phase AS phase,
        a.tone AS tone,
        json_extract(a.meta_json, '$.callId') AS callId
      FROM session_activity_items a
      JOIN sessions s ON s.id = a.session_id
      WHERE ${conditions.join(" AND ")}
      ORDER BY a.timestamp ASC, a.insert_seq ASC
      LIMIT 50000
    `);
    const rows = stmt.iterate(...params) as Iterable<GlobalToolEvent>;
    return aggregateGlobalToolObservability(rows);
  }

  function getSessionTokenUsage(sessionId: string): SessionTokenStats[] {
    assertOpen();
    const rows = sessionTokenUsageStmt.all(sessionId) as Array<{
      agent: string;
      model: string;
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens: number;
      cacheCreationTokens: number;
      reasoningTokens: number;
      totalTokens: number;
      requestCount: number;
      estimatedCost: number | null;
      firstSeenAt: number;
      lastSeenAt: number;
    }>;
    return rows.map((row) => ({
      sessionId,
      agent: row.agent,
      model: row.model,
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      cacheReadTokens: row.cacheReadTokens,
      cacheCreationTokens: row.cacheCreationTokens,
      totalTokens: row.totalTokens,
      requestCount: row.requestCount,
      ...(row.estimatedCost === null ? {} : { estimatedCost: row.estimatedCost }),
      firstSeenAt: row.firstSeenAt,
      lastSeenAt: row.lastSeenAt,
    }));
  }

  function getTokenUsageTrend(
    startMs: number,
    endMs: number,
    granularity: TokenTrendGranularity,
    filters: { agent?: string; model?: string; projectPath?: string } = {},
  ): TokenTrendPoint[] {
    assertOpen();
    const rows = db.prepare(`
      SELECT
        timestamp,
        token_usage.agent AS agent,
        COALESCE(token_usage.model, 'unknown') AS model,
        COALESCE(
          NULLIF(token_usage.project_path, ''),
          NULLIF(sessions.project_path, ''),
          '${UNKNOWN_PROJECT_PATH}'
        ) AS projectPath,
        COALESCE(
          NULLIF(token_usage.project_name, ''),
          NULLIF(sessions.project_name, ''),
          '${UNKNOWN_PROJECT_NAME}'
        ) AS projectName,
        token_usage.input_tokens AS inputTokens,
        token_usage.output_tokens AS outputTokens,
        token_usage.cache_read_tokens AS cacheReadTokens,
        token_usage.cache_creation_tokens AS cacheCreationTokens,
        token_usage.reasoning_tokens AS reasoningTokens
      FROM token_usage
      LEFT JOIN sessions ON sessions.id = token_usage.session_id
      WHERE token_usage.timestamp >= ? AND token_usage.timestamp < ?
        AND (? IS NULL OR token_usage.agent = ?)
        AND (? IS NULL OR COALESCE(token_usage.model, 'unknown') = ?)
        AND (
          ? IS NULL
          OR COALESCE(
            NULLIF(token_usage.project_path, ''),
            NULLIF(sessions.project_path, ''),
            '${UNKNOWN_PROJECT_PATH}'
          ) = ?
        )
      ORDER BY timestamp ASC, projectPath ASC, agent ASC, model ASC
    `).all(
      startMs,
      endMs,
      filters.agent ?? null,
      filters.agent ?? null,
      filters.model ?? null,
      filters.model ?? null,
      filters.projectPath ?? null,
      filters.projectPath ?? null,
    ) as Array<{
      timestamp: number;
      agent: string;
      model: string;
      projectPath: string;
      projectName: string;
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens: number;
      cacheCreationTokens: number;
      reasoningTokens: number;
    }>;

    const buckets = new Map<string, TokenTrendPoint>();
    const historyIndex = buildPricingHistoryIndex(getModelPricingHistory());
    const currentPricing = getModelPricing();
    for (const row of rows) {
      const bucketStart = bucketStartFor(row.timestamp, granularity);
      const key = `${bucketStart}\u0000${row.projectPath}\u0000${row.agent}\u0000${row.model}`;
      const existing = buckets.get(key) ?? {
        bucketStart,
        projectPath: row.projectPath,
        projectName: row.projectName,
        agent: row.agent,
        model: row.model,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheCreationTokens: 0,
        reasoningTokens: 0,
        totalTokens: 0,
        requestCount: 0,
        estimatedCost: 0,
      };
      existing.inputTokens += row.inputTokens;
      existing.outputTokens += row.outputTokens;
      existing.cacheReadTokens += row.cacheReadTokens;
      existing.cacheCreationTokens += row.cacheCreationTokens;
      existing.reasoningTokens += row.reasoningTokens;
      existing.totalTokens +=
        row.inputTokens +
        row.outputTokens +
        row.cacheReadTokens +
        row.cacheCreationTokens;
      existing.requestCount += 1;
      existing.estimatedCost =
        (existing.estimatedCost ?? 0) +
        estimateHistoricalTokenCost({
          modelId: resolvePricingModelKey(row.model),
          timestamp: row.timestamp,
          inputTokens: row.inputTokens,
          outputTokens: row.outputTokens,
          cacheReadTokens: row.cacheReadTokens,
          cacheCreationTokens: row.cacheCreationTokens,
          historyIndex,
          currentPricing,
        });
      buckets.set(key, existing);
    }

    return Array.from(buckets.values()).sort((a, b) => {
      if (a.bucketStart !== b.bucketStart) return a.bucketStart - b.bucketStart;
      if (a.agent !== b.agent) return a.agent.localeCompare(b.agent);
      if (a.model !== b.model) return a.model.localeCompare(b.model);
      const aProjectPath = a.projectPath ?? UNKNOWN_PROJECT_PATH;
      const bProjectPath = b.projectPath ?? UNKNOWN_PROJECT_PATH;
      const aUnknown = aProjectPath === UNKNOWN_PROJECT_PATH;
      const bUnknown = bProjectPath === UNKNOWN_PROJECT_PATH;
      if (aUnknown !== bUnknown) return aUnknown ? 1 : -1;
      const aProjectName = a.projectName ?? UNKNOWN_PROJECT_NAME;
      const bProjectName = b.projectName ?? UNKNOWN_PROJECT_NAME;
      if (aProjectName !== bProjectName) return aProjectName.localeCompare(bProjectName);
      return aProjectPath.localeCompare(bProjectPath);
    });
  }

  function getUsageImportStatus(): UsageImportStatus {
    assertOpen();
    const completedAt = lastCleanupStmt.get(USAGE_IMPORT_COMPLETED_AT_KEY) as { value: string } | undefined;
    const claudeRows = lastCleanupStmt.get(USAGE_IMPORT_CLAUDE_ROWS_KEY) as { value: string } | undefined;
    const codexRows = lastCleanupStmt.get(USAGE_IMPORT_CODEX_ROWS_KEY) as { value: string } | undefined;
    const antigravityRows = lastCleanupStmt.get(USAGE_IMPORT_ANTIGRAVITY_ROWS_KEY) as { value: string } | undefined;
    const lastError = lastCleanupStmt.get(USAGE_IMPORT_LAST_ERROR_KEY) as { value: string } | undefined;
    const parsedCompletedAt = completedAt ? Number.parseInt(completedAt.value, 10) : NaN;
    const parsedClaudeRows = claudeRows ? Number.parseInt(claudeRows.value, 10) : NaN;
    const parsedCodexRows = codexRows ? Number.parseInt(codexRows.value, 10) : NaN;
    const parsedAntigravityRows = antigravityRows ? Number.parseInt(antigravityRows.value, 10) : NaN;
    return {
      completedAt: Number.isFinite(parsedCompletedAt) ? parsedCompletedAt : null,
      claudeRowsImported: Number.isFinite(parsedClaudeRows) ? parsedClaudeRows : 0,
      codexRowsImported: Number.isFinite(parsedCodexRows) ? parsedCodexRows : 0,
      antigravityRowsImported: Number.isFinite(parsedAntigravityRows) ? parsedAntigravityRows : 0,
      lastError: lastError?.value || null,
    };
  }

  function setUsageImportStatus(status: UsageImportStatus) {
    assertOpen();
    upsertMetaStmt.run(USAGE_IMPORT_COMPLETED_AT_KEY, String(status.completedAt ?? ""));
    upsertMetaStmt.run(USAGE_IMPORT_CLAUDE_ROWS_KEY, String(status.claudeRowsImported));
    upsertMetaStmt.run(USAGE_IMPORT_CODEX_ROWS_KEY, String(status.codexRowsImported));
    upsertMetaStmt.run(USAGE_IMPORT_ANTIGRAVITY_ROWS_KEY, String(status.antigravityRowsImported ?? 0));
    upsertMetaStmt.run(USAGE_IMPORT_LAST_ERROR_KEY, status.lastError ?? "");
  }

  function getSessionStats(
    startMs: number,
    endMs: number,
  ): Array<{ agent: string; status: string; count: number }> {
    assertOpen();
    return sessionStatsStmt.all(startMs, endMs) as Array<{
      agent: string;
      status: string;
      count: number;
    }>;
  }

  function getModelPricing(): ModelPricing[] {
    assertOpen();
    const rows = modelPricingStmt.all() as Array<{
      model_id: string;
      display_name: string;
      input_per_million: string;
      output_per_million: string;
      cache_read_per_million: string;
      cache_creation_per_million: string;
      is_current: number;
    }>;
    return rows.map((row) => ({
      modelId: row.model_id,
      displayName: row.display_name,
      inputPerMillion: row.input_per_million,
      outputPerMillion: row.output_per_million,
      cacheReadPerMillion: row.cache_read_per_million,
      cacheCreationPerMillion: row.cache_creation_per_million,
      isCurrent: row.is_current !== 0,
    }));
  }

  function getModelPricingHistory(): ModelPricingHistoryEntry[] {
    assertOpen();
    const rows = modelPricingHistoryStmt.all() as Array<{
      model_id: string;
      display_name: string;
      effective_from: number;
      input_per_million: string;
      output_per_million: string;
      cache_read_per_million: string;
      cache_creation_per_million: string;
      change_kind: string | null;
      note: string | null;
      is_current: number;
    }>;
    return rows.map((row) => ({
      modelId: row.model_id,
      displayName: row.display_name,
      effectiveFrom: row.effective_from,
      inputPerMillion: row.input_per_million,
      outputPerMillion: row.output_per_million,
      cacheReadPerMillion: row.cache_read_per_million,
      cacheCreationPerMillion: row.cache_creation_per_million,
      ...(row.change_kind === "initial" ||
      row.change_kind === "new_model" ||
      row.change_kind === "price_change"
        ? { changeKind: row.change_kind }
        : {}),
      ...(row.note ? { note: row.note } : {}),
      isCurrent: row.is_current !== 0,
    }));
  }

  function getCurrentModelIds(): string[] {
    assertOpen();
    const rows = getCurrentModelIdsStmt.all() as Array<{ model_id: string }>;
    const ids: string[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
      const modelId = row.model_id?.trim();
      if (!modelId || seen.has(modelId)) {
        continue;
      }
      seen.add(modelId);
      ids.push(modelId);
    }
    return ids;
  }

  function getPricingChangeEvents(startMs: number, endMs: number): PricingChangeEvent[] {
    const currentModelIds = new Set(
      getModelPricing()
        .filter((row) => row.isCurrent !== false)
        .map((row) => row.modelId),
    );
    return listPricingChangeEvents(getModelPricingHistory(), { startMs, endMs }).filter((event) =>
      currentModelIds.has(event.modelId),
    );
  }

  function getPricingManifestHash(): string | null {
    assertOpen();
    const row = getHistoryMetaStmt.get(PRICING_MANIFEST_HASH_KEY) as { value: string } | undefined;
    return row?.value?.trim() ? row.value.trim() : null;
  }

  function setPricingManifestHash(hash: string) {
    assertOpen();
    upsertHistoryMetaStmt.run(PRICING_MANIFEST_HASH_KEY, hash);
  }

  function getPricingManifestUpdatedAt(): string | null {
    assertOpen();
    const row = getHistoryMetaStmt.get(PRICING_MANIFEST_UPDATED_AT_KEY) as { value: string } | undefined;
    return row?.value?.trim() ? row.value.trim() : null;
  }

  function setPricingManifestUpdatedAt(updatedAt: string) {
    assertOpen();
    upsertHistoryMetaStmt.run(PRICING_MANIFEST_UPDATED_AT_KEY, updatedAt);
  }

  function upsertModelPricing(pricing: ModelPricing) {
    assertOpen();
    pricingModelKey = null;
    upsertModelPricingStmt.run(
      pricing.modelId,
      pricing.displayName,
      pricing.inputPerMillion,
      pricing.outputPerMillion,
      pricing.cacheReadPerMillion,
      pricing.cacheCreationPerMillion,
      pricing.isCurrent === false ? 0 : 1,
    );
  }

  function upsertModelPricingHistory(pricing: ModelPricingHistoryEntry) {
    assertOpen();
    pricingModelKey = null;
    upsertModelPricingHistoryStmt.run(
      pricing.modelId,
      pricing.displayName,
      pricing.effectiveFrom,
      pricing.inputPerMillion,
      pricing.outputPerMillion,
      pricing.cacheReadPerMillion,
      pricing.cacheCreationPerMillion,
      pricing.changeKind ?? null,
      pricing.note ?? null,
      pricing.isCurrent ? 1 : 0,
    );
  }

  function replaceModelPricing(pricing: ModelPricing[]) {
    assertOpen();
    db.exec("BEGIN");
    try {
      deleteModelPricingStmt.run();
      for (const row of pricing) {
        upsertModelPricing(row);
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  function replaceModelPricingHistory(pricing: ModelPricingHistoryEntry[]) {
    assertOpen();
    pricingModelKey = null;
    deleteModelPricingHistoryStmt.run();
    for (const row of pricing) {
      upsertModelPricingHistory(row);
    }
  }

  /**
   * Keeps one sample per change: unchanged readings are only re-recorded after the
   * minimum interval so a flat line still shows when CodePal was watching.
   */
  function writeQuotaSamples(samples: AccountQuotaSample[]): number {
    assertOpen();
    let written = 0;
    let newest = 0;
    for (const sample of samples) {
      if (!Number.isFinite(sample.sampledAt) || !Number.isFinite(sample.remainingPercent)) continue;
      const latest = latestQuotaSampleStmt.get(sample.provider, sample.windowId) as
        | { remainingPercent: number; resetAt: number | null; sampledAt: number }
        | undefined;
      if (latest) {
        if (sample.sampledAt <= latest.sampledAt) continue;
        const unchanged =
          Math.abs(latest.remainingPercent - sample.remainingPercent) < 0.05 &&
          (latest.resetAt ?? null) === (sample.resetAt ?? null);
        if (unchanged && sample.sampledAt - latest.sampledAt < QUOTA_SAMPLE_MIN_INTERVAL_MS) continue;
      }
      insertQuotaSampleStmt.run(
        sample.provider,
        sample.windowId,
        sample.label,
        sample.remainingPercent,
        sample.resetAt ?? null,
        sample.sampledAt,
      );
      written += 1;
      newest = Math.max(newest, sample.sampledAt);
    }
    if (written > 0) deleteQuotaSamplesBeforeStmt.run(newest - QUOTA_SAMPLE_RETENTION_MS);
    return written;
  }

  function getQuotaSamples(startMs: number, endMs: number): AccountQuotaSample[] {
    assertOpen();
    return (quotaSamplesStmt.all(startMs, endMs) as Array<{
      provider: string;
      windowId: string;
      label: string;
      remainingPercent: number;
      resetAt: number | null;
      sampledAt: number;
    }>).map((row) => ({
      provider: row.provider as AccountQuotaProvider,
      windowId: row.windowId,
      label: row.label,
      remainingPercent: row.remainingPercent,
      ...(row.resetAt !== null ? { resetAt: row.resetAt } : {}),
      sampledAt: row.sampledAt,
    }));
  }

  function getHistoryMetaValue(key: string): string | null {
    assertOpen();
    const row = getHistoryMetaStmt.get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  function setHistoryMetaValue(key: string, value: string) {
    assertOpen();
    upsertHistoryMetaStmt.run(key, value);
  }

  /** Sessions that already have token usage for `agent`, ignoring rows whose source key starts with the prefix. */
  function listTokenUsageSessionIds(agent: string, options: { excludeSourceKeyPrefix?: string } = {}): string[] {
    assertOpen();
    const prefix = options.excludeSourceKeyPrefix ?? "";
    return (tokenUsageSessionIdsStmt.all(agent, prefix, prefix, prefix) as Array<{ sessionId: string }>).map(
      (row) => row.sessionId,
    );
  }

  function deleteTokenUsageBySourceKeyPrefix(agent: string, prefix: string, sessionIds: Iterable<string>): number {
    assertOpen();
    if (!prefix) return 0;
    let deleted = 0;
    db.exec("BEGIN");
    try {
      for (const sessionId of sessionIds) {
        const result = deleteTokenUsageBySourceKeyPrefixStmt.run(agent, sessionId, prefix, prefix);
        deleted += typeof result.changes === "number" ? result.changes : 0;
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    return deleted;
  }

  function clearAll(): HistoryDiagnostics {
    assertOpen();
    db.exec(`
      DELETE FROM token_usage;
      DELETE FROM quota_samples;
      DELETE FROM session_event_debug;
      DELETE FROM session_activity_items;
      DELETE FROM sessions;
      DELETE FROM history_meta;
    `);
    if (ftsEnabled) {
      try {
        db.exec(`INSERT INTO session_activity_fts(session_activity_fts) VALUES('rebuild')`);
        db.prepare(`INSERT OR REPLACE INTO history_meta (key, value) VALUES (?, ?)`).run(
          ACTIVITY_FTS_INDEXED_KEY,
          String(now()),
        );
      } catch { /* ignore */ }
    }
    checkpointWal("TRUNCATE");
    db.exec("VACUUM");
    checkpointWal("TRUNCATE");
    return getDiagnostics();
  }

  function makeSnippet(text: string, query: string): string {
    const collapsed = text.replace(/\s+/g, " ").trim();
    if (collapsed.length <= 160) return collapsed;
    const lower = collapsed.toLowerCase();
    const firstTerm = query.trim().toLowerCase().split(/\s+/)[0] ?? "";
    const idx = firstTerm ? lower.indexOf(firstTerm) : -1;
    if (idx < 0) return `${collapsed.slice(0, 159)}…`;
    const start = Math.max(0, idx - 45);
    const end = Math.min(collapsed.length, start + 155);
    return `${start > 0 ? "…" : ""}${collapsed.slice(start, end)}${end < collapsed.length ? "…" : ""}`;
  }

  function searchSessionMemory(rawQuery: string, rawLimit = 20): SessionMemorySearchHit[] {
    assertOpen();
    const trimmed = rawQuery.trim();
    if (!trimmed) return [];
    const limit = Math.min(50, Math.max(1, Math.trunc(rawLimit)));
    const terms = trimmed.split(/\s+/).filter(Boolean).slice(0, 6);
    if (terms.length === 0) return [];

    const hitsBySession = new Map<string, SessionMemorySearchHit>();

    // 1. Search session metadata (title, latest_task, project_name, project_path, model)
    const sessionConditions = terms.map(
      () =>
        `(lower(COALESCE(title,'')) LIKE ? OR lower(COALESCE(latest_task,'')) LIKE ? OR lower(COALESCE(project_name,'')) LIKE ? OR lower(COALESCE(project_path,'')) LIKE ? OR lower(COALESCE(model,'')) LIKE ?)`,
    );
    const sessionParams: (string | number)[] = [];
    for (const term of terms) {
      const pattern = `%${term.toLowerCase()}%`;
      sessionParams.push(pattern, pattern, pattern, pattern, pattern);
    }
    sessionParams.push(limit);

    const sessionRows = db
      .prepare(
        `
        SELECT id, tool, status, title, latest_task, model, project_path, project_name, updated_at
        FROM sessions
        WHERE ${sessionConditions.join(" AND ")}
        ORDER BY updated_at DESC
        LIMIT ?
        `,
      )
      .all(...sessionParams) as Array<{
      id: string;
      tool: string;
      status: string;
      title: string | null;
      latest_task: string | null;
      model: string | null;
      project_path: string | null;
      project_name: string | null;
      updated_at: number;
    }>;

    for (const row of sessionRows) {
      const displayTitle = row.title?.trim() || row.latest_task?.trim() || `${row.tool} session`;
      hitsBySession.set(row.id, {
        sessionId: row.id,
        tool: row.tool,
        status: isSessionStatus(row.status) ? row.status : "completed",
        title: displayTitle,
        ...(row.project_name ? { projectName: row.project_name } : {}),
        ...(row.project_path ? { projectPath: row.project_path } : {}),
        ...(row.model ? { model: row.model } : {}),
        matchedAt: row.updated_at,
        snippet: makeSnippet(row.latest_task || displayTitle, trimmed),
        matchSource: "session",
      });
    }

    // 2. Full-text search over activity titles, bodies, and tool names (FTS5 trigram when all terms >= 3 chars, else LIKE fallback)
    const canUseTrigram = ftsEnabled && terms.every((term) => term.length >= 3);
    let activityRows: Array<{
      session_id: string;
      timestamp: number;
      title: string;
      body: string;
      tool: string;
      status: string;
      session_title: string | null;
      latest_task: string | null;
      model: string | null;
      project_path: string | null;
      project_name: string | null;
    }> = [];

    if (canUseTrigram) {
      const ftsQuery = terms
        .map((term) => `"${term.replace(/"/g, '""')}"`)
        .join(" AND ");
      try {
        activityRows = db
          .prepare(
            `
            SELECT a.session_id, a.timestamp, a.title, a.body,
                   s.tool, s.status, s.title AS session_title, s.latest_task, s.model, s.project_path, s.project_name
            FROM session_activity_fts f
            JOIN session_activity_items a ON a.insert_seq = f.rowid
            JOIN sessions s ON s.id = a.session_id
            WHERE session_activity_fts MATCH ?
            ORDER BY a.timestamp DESC
            LIMIT ?
            `,
          )
          .all(ftsQuery, limit * 4) as typeof activityRows;
      } catch {
        activityRows = [];
      }
    } else {
      const likeConds = terms.map(
        () => `(lower(a.title) LIKE ? OR lower(a.body) LIKE ? OR lower(COALESCE(a.tool_name,'')) LIKE ?)`,
      );
      const likeParams: (string | number)[] = [];
      for (const term of terms) {
        const pattern = `%${term.toLowerCase()}%`;
        likeParams.push(pattern, pattern, pattern);
      }
      likeParams.push(limit * 4);
      activityRows = db
        .prepare(
          `
          SELECT a.session_id, a.timestamp, a.title, a.body,
                 s.tool, s.status, s.title AS session_title, s.latest_task, s.model, s.project_path, s.project_name
          FROM session_activity_items a
          JOIN sessions s ON s.id = a.session_id
          WHERE ${likeConds.join(" AND ")}
          ORDER BY a.timestamp DESC
          LIMIT ?
          `,
        )
        .all(...likeParams) as typeof activityRows;
    }

    for (const row of activityRows) {
      const existing = hitsBySession.get(row.session_id);
      const snippet = makeSnippet(row.body || row.title, trimmed);
      if (existing) {
        if (existing.matchSource === "session") {
          existing.snippet = snippet;
          existing.matchSource = "activity";
        }
        continue;
      }
      const displayTitle =
        row.session_title?.trim() || row.latest_task?.trim() || `${row.tool} session`;
      hitsBySession.set(row.session_id, {
        sessionId: row.session_id,
        tool: row.tool,
        status: isSessionStatus(row.status) ? row.status : "completed",
        title: displayTitle,
        ...(row.project_name ? { projectName: row.project_name } : {}),
        ...(row.project_path ? { projectPath: row.project_path } : {}),
        ...(row.model ? { model: row.model } : {}),
        matchedAt: row.timestamp,
        snippet,
        matchSource: "activity",
      });
    }

    return [...hitsBySession.values()]
      .sort((a, b) => b.matchedAt - a.matchedAt)
      .slice(0, limit);
  }

  function runCleanup(cleanup: CleanupOptions): HistoryDiagnostics {
    assertOpen();
    const currentTime = now();
    const detailCutoff = cutoffForRetention(currentTime, cleanup.detailRetention);
    const analyticsCutoff = cutoffForRetention(currentTime, cleanup.analyticsRetention);

    let deletedRows = 0;
    runInTransaction(() => {
      if (detailCutoff !== null) {
        deletedRows += Number((deleteActivityBeforeStmt.run(detailCutoff) as { changes?: number | bigint }).changes ?? 0);
        deletedRows += Number((deleteDebugBeforeStmt.run(detailCutoff) as { changes?: number | bigint }).changes ?? 0);
      }
      if (analyticsCutoff !== null) {
        deletedRows += Number((deleteTokenUsageBeforeStmt.run(analyticsCutoff) as { changes?: number | bigint }).changes ?? 0);
      }
      if (deletedRows > 0) {
        deleteOrphanSessions(db);
      }
      upsertMetaStmt.run(LAST_CLEANUP_AT_KEY, String(currentTime));
    });

    if (deletedRows > 0) {
      checkpointWal("TRUNCATE");
      db.exec("VACUUM");
      checkpointWal("TRUNCATE");
    }

    return getDiagnostics();
  }

  const deleteSessionByIdStmt = db.prepare(`DELETE FROM sessions WHERE id = ?`);
  const deleteActivityBySessionIdStmt = db.prepare(`DELETE FROM session_activity_items WHERE session_id = ?`);

  function deleteSession(sessionId: string): void {
    if (isClosed || !sessionId) return;
    deleteActivityBySessionIdStmt.run(sessionId);
    deleteSessionByIdStmt.run(sessionId);
  }

  function close() {
    if (isClosed) {
      return;
    }
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    db.close();
    isClosed = true;
  }

  return {
    runInTransaction,
    writeSessionEvent,
    getSessionHistoryPage,
    getRecentSessions,
    searchSessionMemory,
    getDiagnostics,
    clearAll,
    deleteSession,
    runCleanup,
    close,
    writeTokenUsage,
    repairTokenUsageProjectAttribution,
    writeUsageSessionSummary,
    getTokenUsageDailyStats,
    getTokenUsageByProject,
    getTokenUsageByModel,
    getTokenUsageByAgent,
    getTopTokenUsageSessions,
    getSessionTokenUsage,
    getRankedUsageSessions,
    getPersistedCoverageStats,
    getSessionActivityAnalysis,
    getSessionExportBundle,
    getGlobalToolObservability,
    getTokenUsageTrend,
    getSessionStats,
    getUsageImportStatus,
    setUsageImportStatus,
    getModelPricing,
    getModelPricingHistory,
    getPricingChangeEvents,
    getCurrentModelIds,
    getPricingManifestHash,
    setPricingManifestHash,
    getPricingManifestUpdatedAt,
    setPricingManifestUpdatedAt,
    upsertModelPricing,
    upsertModelPricingHistory,
    replaceModelPricing,
    replaceModelPricingHistory,
    writeQuotaSamples,
    getQuotaSamples,
    listTokenUsageSessionIds,
    deleteTokenUsageBySourceKeyPrefix,
    getHistoryMetaValue,
    setHistoryMetaValue,
  };
}
