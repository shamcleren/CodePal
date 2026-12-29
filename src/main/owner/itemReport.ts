import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { closed, defaults, evaluateItem, hour, type Execution, type OwnerItem } from "../../shared/ownerDashboard";

export type ReportTool = "codepal_evidence" | "codepal_handoff" | "codepal_preflight";
const time = (date: number) => new Date(date).toISOString();
const summary = (item: OwnerItem) => ({number:item.number, title:item.title.slice(0,200), state:item.state});

// A worker report is not a test receipt. Only extract narrow, labelled facts from its subject.
function reported(run: Execution) {
  if (!run.report) return undefined;
  const checks = Array.from(run.report.matchAll(/(?:\b([\w.-]+\.sh|cargo test|npm test|pytest)\s+)?\b(?:rc|exit(?:[ _-]?code)?)\s*[:=]?\s*(-?\d{1,5})\b/gi),
    m => ({command:m[1],exitCode:Number(m[2])})).slice(0,6);
  const commits = run.report.match(/\b[0-9a-f]{7,40}\b/gi)?.filter(id=>/[a-f]/i.test(id)).slice(0,4) ?? [];
  return {source:"tasks.result.subject", checks, commits};
}

type ResultRow = {timestamp:number; tone:string; code:number|null; excerpt?:string};

function results(rows:ResultRow[], source:"codepal"|"orca_journal") {
  const sample = rows.slice(0,100);
  const checks = sample.flatMap(row => {
    const marker = row.excerpt?.match(/^(?:process exited with code|exit code|exit_code)\s*[:=]?\s*(-?\d{1,5})\b/i);
    const code = typeof row.code === "number" && Number.isInteger(row.code) ? row.code : marker ? Number(marker[1]) : undefined;
    return code === undefined ? [] : [{at:time(row.timestamp),exitCode:code,
      source:source==="orca_journal" ? "orca.tool-call.exitCode" : typeof row.code === "number" ? "tool_result.metadata" : "tool_result.marker"}];
  });
  return {coverage:"recorded",source, truncated:rows.length>100 || checks.length>10,
    toolResults:sample.length, errors:sample.filter(row=>row.tone==="error").length,
    withExitCode:checks.length, nonzero:checks.filter(c=>c.exitCode!==0).length, checks:checks.slice(0,10)};
}

function observed(db: DatabaseSync | undefined, journal:DatabaseSync | undefined, run: Execution, now: number) {
  if (run.ambiguous) return {coverage:"overlap"};
  const end = Math.min(run.end ?? now+1,now+1);
  let rows:ResultRow[] | undefined;
  if (db && run.sessionId) {
    try {
      rows = db.prepare(`SELECT timestamp, tone,
        CASE WHEN json_valid(meta_json) THEN coalesce(json_extract(meta_json,'$.exitCode'),
          json_extract(meta_json,'$.exit_code')) END code, substr(body,1,200) excerpt
        FROM session_activity_items WHERE session_id=? AND timestamp>=? AND timestamp<?
          AND kind='tool' AND tool_phase='result' ORDER BY timestamp DESC LIMIT 101`)
        .all(run.sessionId, run.start, end) as ResultRow[];
    } catch { /* Try the dispatch's exact Orca session below. */ }
  }
  const primary = rows?.length ? results(rows,"codepal") : undefined;
  if (primary?.withExitCode) return primary;
  let fallback:ResultRow[] | undefined;
  if (journal && run.orcaSessionId) {
    try {
      // A resumed chat can span many dispatches. Never read command text, output
      // or hidden entries, and never add two counts for the same tools.
      fallback = journal.prepare(`SELECT json_extract(payload_json,'$.observedAt') timestamp,
        CASE json_extract(payload_json,'$.body.state') WHEN 'failed' THEN 'error' ELSE '' END tone,
        json_extract(payload_json,'$.body.exitCode') code
        FROM journal_items WHERE session_id=? AND hidden=0 AND kind='tool-call' AND json_valid(payload_json)
        AND json_extract(payload_json,'$.body.state') IN ('completed','failed')
        AND json_type(payload_json,'$.observedAt')='integer'
        AND json_extract(payload_json,'$.observedAt')>=? AND json_extract(payload_json,'$.observedAt')<?
        ORDER BY timestamp DESC LIMIT 101`).all(run.orcaSessionId,run.start,end) as ResultRow[];
    } catch { /* Older journals may not have structured tool calls. */ }
  }
  if (fallback?.length) {
    const secondary = results(fallback,"orca_journal");
    if (!primary) return secondary;
    if (secondary.withExitCode) return {...secondary,codepalActivity:primary};
  }
  return primary ?? {coverage:!run.sessionId && !run.orcaSessionId ? "no_session" :
    rows || fallback ? "missing" : "unavailable"};
}

function openHistory(file:string) {
  try { return new DatabaseSync(file,{readOnly:true,allowExtension:false}); }
  catch { return undefined; }
}

export function itemReport(tool: ReportTool, item: OwnerItem, scoped: OwnerItem[], now: number, history: string,
    limit: number, notes: boolean) {
  const recent = item.runs.slice(-limit).reverse();
  const base = {item:summary(item), totalRuns:item.runs.length, activeRuns:item.runs.filter(r=>r.end===null).length};
  const describe = (run:Execution) => ({
    start:time(run.start),end:run.end===null ? null : time(run.end), status:run.exit,
    task:run.taskTitle?.slice(0,180), retry:run.retry, reported:reported(run),
  });
  if (tool === "codepal_evidence") {
    const db = openHistory(history);
    const journal = openHistory(path.resolve(path.dirname(history),"../Orca/agent-session-domain.db"));
    try {
      const runs = recent.map(r=>({...describe(r),observed:observed(db,journal,r,now)}));
      return {...base, acceptance:"unverified", newestFirst:true,
        interpretation:"Tool exits are observations, not proof of test coverage, a commit or release acceptance. Missing evidence is unknown.",
        sample:{runs:runs.length,recorded:runs.filter(r=>r.observed.coverage==="recorded").length,
          missing:runs.filter(r=>r.observed.coverage==="missing").length,
          withExitCode:runs.filter(r=>"withExitCode" in r.observed && r.observed.withExitCode).length},
        runs};
    } finally {db?.close();journal?.close();}
  }

  const confirmed = scoped.filter(i=>item.dependencies.includes(i.number));
  const mentioned = scoped.filter(i=>item.references.includes(i.number) && !confirmed.includes(i));
  const links = {
    dependencies:confirmed.slice(0,20).map(summary), mentionsOnly:mentioned.slice(0,20).map(summary),
    linksTruncated:confirmed.length>20 || mentioned.length>20,
  };
  if (tool === "codepal_handoff") {
    const lastWait = [...item.changes].reverse().find(c=>["waiting","needs_you","failed"].includes(c.state) && c.note);
    return {...base,...links, notesIncluded:notes,
      latestUpdate:notes && item.latestNote ? {at:time(item.latestNote.at),text:item.latestNote.text.slice(0,360)} : undefined,
      lastWait:lastWait && {at:time(lastWait.at),state:lastWait.state,text:notes ? lastWait.note?.slice(0,360) : undefined},
      changes:item.changes.slice(-limit).map(c=>({at:time(c.at),state:c.state})),
      recentRuns:recent.map(describe), acceptance:"unverified"};
  }

  const row = evaluateItem(item,now-24*hour,now,defaults);
  const flags = [];
  if (closed(item.state)) flags.push("already_closed");
  if (base.activeRuns) flags.push("dispatch_in_progress");
  if (row.decision) flags.push("needs_human");
  if (item.state==="waiting") flags.push("waiting");
  if (confirmed.some(i=>i.state!=="done")) flags.push("dependency_not_done");
  if (mentioned.length) flags.push("verify_mentions");
  if (row.oscillating) flags.push("repeated_resumptions");
  if (row.streak) flags.push("recent_failure");
  const latest = item.runs.filter(r=>r.end!==null).sort((a,b)=>b.end!-a.end!)[0];
  if (latest && reported(latest)?.checks.some(c=>c.exitCode!==0)) flags.push("reported_nonzero_exit");
  if (item.dependencies.some(n=>!confirmed.some(d=>d.number===n))) flags.push("dependency_unavailable");
  const peers = scoped.filter(i=>i!==item && i.runs.some(r=>r.end===null));
  if (peers.length) flags.push("concurrent_project_work");
  return {...base,...links, flags, assessment:flags.length ? "review_before_dispatch" : "no_known_blocker",
    latestFinished:latest && describe(latest), activeInProject:peers.length,
    concurrentItems:peers.slice(0,limit).map(summary), cycles24h:row.cycles, consecutiveFailures:row.streak};
}
