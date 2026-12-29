import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { estimateTokenCost, resolveModelPricing } from "../../shared/modelPricing";
import { buildPricingHistoryIndex, resolvePricingAtTimestamp } from "../../shared/pricingHistory";
import type { ModelPricingHistoryEntry } from "../../shared/pricingManifest";
import type { ModelPricing } from "../../shared/usageTypes";
import { hour, rangeStart, ranges, sumTokens, type Interval, type Execution, type OwnerItem, type OwnerSnapshot, type Usage } from "../../shared/ownerDashboard";

export type OwnerInput = {
  project?: string;
  allProjects?: boolean;
  skipUsage?: boolean;
  dir: string; history: string | null; pricing: ModelPricing[]; prices: ModelPricingHistoryEntry[];
};
type Dispatch = {
  id: string; task: string; origin: string | null; session: string; start: string; end: string | null;
  agent: string; model: string; effort: string; project: string; exit: string; retry: string | null;
  note: string | null; deps: string; title: string | null; report: string | null;
};

function read<T>(file: string, query: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(file, { readOnly: true, allowExtension: false });
  try {
    db.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; BEGIN");
    return query(db);
  } finally { db.close(); }
}

function utc(value: string) {
  return Date.parse(value.includes("T") ? value : value.replace(" ", "T") + "Z");
}

function loadItems(db: DatabaseSync, forMcp: boolean) {
  const items = new Map<string, OwnerItem>();
  const links = new Map<string, string>();
  const chats = new Map<string, string>();
  const hasBot = forMcp && db.prepare("SELECT 1 FROM pragma_table_info('items') WHERE name='owner_bot_id'").get();
  for (const row of db.prepare(`SELECT uid, number, title, status, chat_id, created_at, closed_at,
    ${hasBot ? "owner_bot_id" : "NULL"} bot
    FROM items ORDER BY number DESC`).iterate()) {
    const id = String(row.uid);
    items.set(id, { id, ...(row.bot ? {ownerBotId:String(row.bot)} : {}), number: Number(row.number), title: String(row.title), state: String(row.status),
      project: "", created: Number(row.created_at), closed: row.closed_at ? Number(row.closed_at) : null,
      changes: [], runs: [], dependencies: [], references: [] });
    if (row.chat_id) chats.set(id, String(row.chat_id));
  }
  for (const row of db.prepare(`SELECT item_uid, kind, created_at, coalesce(json_extract(data,'$.to'),
      json_extract(data,'$.status')) state, substr(CASE kind WHEN 'commented' THEN json_extract(data,'$.text')
        ELSE json_extract(data,'$.note') END,1,2048) note
      FROM item_events WHERE kind IN ('made','status','commented') AND json_valid(data) ORDER BY created_at,id`).iterate()) {
    const item = items.get(String(row.item_uid));
    if (!item) continue;
    // Quotes are display-only. Comments never create transitions or blocker links.
    if (row.kind === "commented" || (row.state && item.changes.at(-1)?.state !== row.state) || row.note) {
      const text = typeof row.note === "string" ? row.note.trim().slice(0,600) : "";
      if (text || row.kind !== "commented") item.latestNote = text ? { at:Number(row.created_at), text } : undefined;
    }
    if (row.kind === "commented" || !row.state) continue;
    const last = item.changes.at(-1);
    const note = row.note ? String(row.note) : undefined;
    if (last?.state === row.state) {
      if (note) last.note = note;
    } else item.changes.push({ at: Number(row.created_at), state: String(row.state), note });
  }
  for (const item of items.values()) {
    const last = item.changes.at(-1);
    if (item.state === "waiting" && last?.note) {
      item.references = [...last.note.matchAll(/#(\d+)\b/g)].map(m => Number(m[1]));
    }
  }
  for (const row of db.prepare("SELECT ref,item_uid FROM item_links WHERE kind='dispatch'").iterate()) {
    links.set(String(row.ref), String(row.item_uid));
  }
  if ([...items.values()].some(item => item.state === "needs_you")) {
    for (const row of db.prepare(`SELECT i.uid, substr(coalesce(json_extract(e.data,'$.ask.context'),
        json_extract(e.data,'$.text')),1,1000) context, substr(json_extract(q.value,'$.prompt'),1,500) prompt
        FROM items i JOIN item_events e ON e.id=i.question_event AND e.item_uid=i.uid
        LEFT JOIN json_each(e.data,'$.ask.questions') q WHERE i.status='needs_you' AND json_valid(e.data)`).iterate()) {
      const item = items.get(String(row.uid));
      if (item) item.question = [item.question || row.context, row.prompt].filter(Boolean).join("\n");
    }
  }
  return { items, links, chats };
}

function loadDispatches(db: DatabaseSync, reports: boolean) {
  const hasReport = reports && db.prepare("SELECT 1 FROM pragma_table_info('tasks') WHERE name='result'").get();
  const hasTitle = db.prepare("SELECT 1 FROM pragma_table_info('tasks') WHERE name='task_title'").get();
  return db.prepare(`SELECT c.id, c.task_id task, c.origin_ref origin, c.assignee_orca_session_id session,
      c.dispatched_at start, c.completed_at end, c.retry_of_dispatch_id retry, substr(c.last_failure,1,300) note,
      CASE WHEN w.state='stopped' THEN 'stopped' ELSE c.status END AS exit, w.worktree_id project,
      coalesce(json_extract(w.start_options,'$.launch.effective.agent'),json_extract(w.start_options,'$.agent')) agent,
      coalesce(json_extract(w.start_options,'$.launch.effective.model'),d.model) model,
      json_extract(w.start_options,'$.launch.effective.effort') effort, t.deps,
      ${hasReport ? "CASE WHEN json_valid(t.result) THEN substr(json_extract(t.result,'$.subject'),1,512) END" : "NULL"} report,
      ${hasTitle ? "substr(t.task_title,1,240)" : "NULL"} title
    FROM dispatch_contexts c LEFT JOIN worker_dispatches w ON w.dispatch_id=c.id
    LEFT JOIN worker_dock_facts d ON d.dispatch_id=c.id LEFT JOIN tasks t ON t.id=c.task_id
    WHERE c.dispatched_at IS NOT NULL ORDER BY c.dispatched_at,c.id`).all() as Dispatch[];
}

function nativeSessions(db: DatabaseSync, ids: Set<string>, now: number) {
  const turns = new Map<string, Interval[]>();
  const hasTurns = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='journal_items'").get();
  const indexed = db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='journal_items_turn_marker'").get();
  const turnQuery = hasTurns && db.prepare(`SELECT json_extract(payload_json,'$.body.startedAt') start,
      turn_completed_at end, lifecycle_state state FROM journal_items ${indexed ? "INDEXED BY journal_items_turn_marker" : ""} WHERE session_id=?
      AND hidden=0 AND turn_marker=1 AND unverified_end=0 AND json_valid(payload_json) ORDER BY start`);
  const query = db.prepare(`SELECT DISTINCT coalesce(json_extract(h.value,'$.handle.threadId'),
      json_extract(h.value,'$.handle.sessionId'),json_extract(h.value,'$.handle.nativeId')) native,
      coalesce(json_extract(h.value,'$.handle.agent'),json_extract(h.value,'$.handle.provider'),
        json_extract(record_json,'$.provider')) agent
    FROM agent_session_records, json_each(record_json,'$.providerHandleChain') h
    WHERE session_id=? AND json_valid(record_json)`);
  const result = new Map<string, string>();
  for (const id of ids) {
    const intervals: Interval[] = [];
    if (turnQuery) {
      for (const row of turnQuery.iterate(id)) {
        const start = Number(row.start);
        const end = Number(row.end ?? (row.state === "running" ? now : 0));
        if (start > 0 && end >= start) intervals.push({ start, end });
      }
    }
    turns.set(id, intervals);
    // Repeated resumes may refer to one thread. A switch to a different thread is ambiguous.
    const handles = query.all(id);
    const row = handles[0];
    if (handles.length === 1 && row.native) {
      result.set(id, row.agent === "antigravity" ? "antigravity:" + row.native : String(row.native));
    }
  }
  return { sessions: result, turns };
}

type UsageRecord = { at: number; model: string; input: number; output: number; read: number; write: number };

function attributeUsage(db: DatabaseSync, runs: Map<string, Execution[]>, input: OwnerInput, now: number, closures: Map<string, number>) {
  const query = db.prepare(`SELECT timestamp AS at, coalesce(model,'') model, input_tokens input,
      output_tokens output, cache_read_tokens AS read, cache_creation_tokens AS write
      FROM token_usage WHERE session_id=? AND timestamp>=? AND timestamp<?`);
  // Standalone MCP uses the same local price history as the desktop dashboard.
  if ((input.allProjects || input.project) && !input.pricing.length && !input.prices.length) {
    const columns = `model_id modelId, display_name displayName, input_per_million inputPerMillion,
      output_per_million outputPerMillion, cache_read_per_million cacheReadPerMillion,
      cache_creation_per_million cacheCreationPerMillion`;
    const price = (row:Record<string,unknown>):ModelPricing => ({
      modelId:String(row.modelId), displayName:String(row.displayName),
      inputPerMillion:String(row.inputPerMillion), outputPerMillion:String(row.outputPerMillion),
      cacheReadPerMillion:String(row.cacheReadPerMillion), cacheCreationPerMillion:String(row.cacheCreationPerMillion),
    });
    try { input = {...input, pricing:db.prepare(`SELECT ${columns} FROM model_pricing`).all().map(price)}; }
    catch { /* Missing prices must not erase measured tokens. */ }
    try {
      const prices = db.prepare(`SELECT ${columns}, effective_from effectiveFrom FROM model_pricing_history`).all()
        .map(row=>({...price(row),effectiveFrom:Number(row.effectiveFrom)}));
      input = {...input,prices};
    }
    catch { /* Older stores can still have current prices. */ }
  }
  const index = buildPricingHistoryIndex(input.prices);
  const ids = new Map<string, string>();
  const boundaries = [...ranges.map(range => rangeStart(range, now)), now - hour, now - 2*hour].sort((a,b) => b-a);
  let ambiguous = false;
  for (const [session, attempts] of runs) {
    const buckets = new Map<Execution, Map<string, Usage>>();
    const start = Math.min(...attempts.map(r => r.start));
    const end = Math.max(...attempts.map(r => r.end ?? now + 1));
    for (const entry of query.iterate(session, start, end)) {
      const row = entry as UsageRecord;
      if (sumTokens(row) <= 0) continue;
      const matches = attempts.filter(r => r.start <= row.at && (r.end === null || row.at < r.end));
      if (matches.length !== 1) {
        for (const r of matches) r.ambiguous = ambiguous = true;
        continue;
      }
      const [run] = matches;
      if (!ids.has(row.model)) {
        ids.set(row.model, resolveModelPricing({model: row.model}, input.pricing, {allowModelFallback: false})?.pricing.modelId ?? row.model);
      }
      const price = resolvePricingAtTimestamp(ids.get(row.model), row.at, index, input.pricing);
      const cost = price && estimateTokenCost({model: price.modelId, inputTokens: row.input,
        outputTokens: row.output, cacheReadTokens: row.read, cacheCreationTokens: row.write}, [price], {allowModelFallback: false});
      // Only aggregate window buckets cross IPC, never the request stream or raw session data.
      // Never aggregate across a closure, even if one execution straddles it.
      const postClose = row.at >= (closures.get(run.id) ?? Infinity);
      const key = boundaries.findIndex(start => row.at >= start) + "/" + Number(postClose) + "/" + row.model;
      const bucket = buckets.get(run) ?? new Map<string, Usage>();
      buckets.set(run, bucket);
      const acc = bucket.get(key);
      if (!acc) bucket.set(key, { ...row, cost: cost ?? 0, unpriced: cost === undefined });
      else {
        acc.input += row.input;
        acc.output += row.output;
        acc.read += row.read;
        acc.write += row.write;
        acc.cost += cost ?? 0;
        acc.unpriced ||= cost === undefined;
      }
    }
    for (const [run, bucket] of buckets) run.usage = [...bucket.values()];
  }
  return ambiguous;
}

function markOverlap(runs:Execution[],now:number) {
  let longest:Execution | undefined;
  for (const run of runs) {
    if (longest && (longest.end ?? now) > run.start) longest.ambiguous = run.ambiguous = true;
    if (!longest || (longest.end ?? now) < (run.end ?? now)) longest = run;
  }
}

export function readOwner(input: OwnerInput, now = Date.now()): OwnerSnapshot {
  const warnings: OwnerSnapshot["warnings"] = [];
  const forMcp = !!input.project || input.allProjects === true;
  let data: ReturnType<typeof loadItems>;
  try { data = read(path.join(input.dir, "bot-items.sqlite"), db=>loadItems(db,forMcp)); }
  catch { return { now, items: [], warnings: ["items"] }; }
  const { items, links, chats } = data;
  let dispatches: Dispatch[];
  try { dispatches = read(path.join(input.dir, "orchestration.db"), db => loadDispatches(db,forMcp)); }
  catch { return { now, items: forMcp ? [] : [...items.values()], warnings: ["dispatch"] }; }

  let sessions = new Map<string, string>();
  let turns = new Map<string, Interval[]>();
  try {
    ({ sessions, turns } = read(path.join(input.dir, "agent-session-domain.db"),
      db => nativeSessions(db, new Set(dispatches.map(d => d.session).filter(Boolean)), now)));
  } catch { warnings.push("sessions"); }

  const lastTaskRun = new Map<string,string>();
  if (forMcp) for (const d of dispatches) lastTaskRun.set(d.task,d.id);
  const mixed = new Set<string>();
  const projects = new Map<string, Set<string>>();
  const repositories = new Map<string, Set<string>>();
  const orcaAttempts = new Map<string, Execution[]>();
  const owners = new Map<string, OwnerItem>();
  const attempts = new Map<string, Execution[]>();
  const closures = new Map<string, number>();
  for (const d of dispatches) {
    const start = utc(d.start);
    const end = d.end ? utc(d.end) : null;
    if (!Number.isFinite(start) || start > now || (end !== null && (!Number.isFinite(end) || end < start))) continue;
    const active = (turns.get(d.session) ?? []).filter(t => t.end > start && t.start < (end ?? now));
    const run: Execution = { turns: active, id: d.id, start, end, model: d.model || "", effort: d.effort || "",
      agent: d.agent || "", exit: d.exit, taskTitle: d.title || undefined, retry: Boolean(d.retry), note: d.note || undefined, usage: [] };
    if (forMcp && d.session) {
      run.orcaSessionId = d.session;
      const list = orcaAttempts.get(d.session) ?? [];
      list.push(run);
      orcaAttempts.set(d.session,list);
    }
    const session = sessions.get(d.session);
    if (session) {
      run.sessionId = session;
      const list = attempts.get(session) ?? [];
      list.push(run);
      attempts.set(session, list);
    }
    const uid = d.origin?.startsWith("bot-item:") ? d.origin.slice(9) : links.get(d.id);
    const item = uid && items.get(uid);
    if (!item) continue;
    owners.set(d.task, item);
    item.runs.push(run);
    if (forMcp && end !== null && lastTaskRun.get(d.task) === run.id && typeof d.report === "string") run.report = d.report;
    if (item.closed !== null) closures.set(run.id, item.closed);
    const project = d.project?.split("::").at(-1);
    const repo = d.project?.split("::")[0];
    if (project?.startsWith("/") && repo && /^[a-f0-9-]{36}$/i.test(repo)) {
      const keys = repositories.get(path.resolve(project)) ?? new Set<string>();
      keys.add(repo);
      repositories.set(path.resolve(project),keys);
    }
    if (project?.startsWith("/")) {
      if (item.project && path.resolve(item.project) !== path.resolve(project)) mixed.add(item.id);
      item.project ||= project;
      const chat = chats.get(item.id);
      if (!chat) continue;
      const set = projects.get(chat) ?? new Set<string>();
      set.add(project);
      projects.set(chat, set);
    }
  }
  for (const item of items.values()) {
    const chat = chats.get(item.id);
    const options = chat ? projects.get(chat) : undefined;
    if (!item.project && options?.size === 1) item.project = [...options][0];
    if (mixed.has(item.id)) item.mixedProject = true;
    const keys = item.project && repositories.get(path.resolve(item.project));
    if (keys && keys.size === 1) item.productKey = [...keys][0];
  }
  for (const d of dispatches) {
    const owner = owners.get(d.task);
    if (!owner || !d.deps) continue;
    try {
      for (const task of JSON.parse(d.deps)) {
        const upstream = owners.get(task);
        if (upstream && upstream !== owner && !owner.dependencies.includes(upstream.number)) {
          owner.dependencies.push(upstream.number);
        }
      }
    } catch { /* An unsupported dependency must not hide the dispatch. */ }
  }
  const originalSize = items.size;
  const excluded = {noDispatch:0,unknownWorkspace:0,mixed:0};
  if (forMcp) {
    // Do not expose mixed-project items. Keep all attempts for overlap detection.
    for (const item of items.values()) {
      if (!item.project || mixed.has(item.id) || (input.project && path.resolve(item.project) !== input.project)) {
        if (mixed.has(item.id)) excluded.mixed++;
        else if (item.runs.length) excluded.unknownWorkspace++;
        else excluded.noDispatch++;
        items.delete(item.id);
      } else item.project = path.resolve(item.project);
    }
    const inScope = new Set([...items.values()].flatMap(item => item.runs));
    for (const runs of orcaAttempts.values()) markOverlap(runs,now);
    for (const [session,runs] of attempts) {
      if (!runs.some(run => inScope.has(run))) {
        attempts.delete(session);
        continue;
      }
      // Dispatch rows are ordered by start time. Keep overlapping cross-scope claims
      // for disambiguation, but never return their results or task metadata.
      markOverlap(runs,now);
    }
    if (input.skipUsage) return {now,warnings,items:[...items.values()]};
  }
  if (!input.history) warnings.push("usage");
  else {
    try {
      if (read(input.history, db => attributeUsage(db, attempts, input, now, closures))) warnings.push("ambiguous");
    } catch { warnings.push("usage"); }
  }
  return { now, warnings, items: [...items.values()],
    ...(input.allProjects && !input.project ? {excludedWithoutUniqueProject:originalSize-items.size,excluded} : {}),
  };
}
