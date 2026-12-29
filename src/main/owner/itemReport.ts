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
  const commits = run.report.match(/\b[0-9a-f]{7,40}\b/gi)?.slice(0,4) ?? [];
  return {source:"tasks.result.subject", checks, commits};
}

function observed(db: DatabaseSync | undefined, run: Execution, now: number) {
  if (!run.sessionId) return {coverage:"no_session"};
  if (run.ambiguous) return {coverage:"overlap"};
  if (!db) return {coverage:"unavailable"};
  try {
    const rows = db.prepare(`SELECT timestamp, tone,
      CASE WHEN json_valid(meta_json) THEN coalesce(json_extract(meta_json,'$.exitCode'),
        json_extract(meta_json,'$.exit_code')) END code, substr(body,1,200) excerpt
      FROM session_activity_items WHERE session_id=? AND timestamp>=? AND timestamp<?
        AND kind='tool' AND tool_phase='result' ORDER BY timestamp DESC LIMIT 101`)
      .all(run.sessionId, run.start, run.end ?? now+1);
    const checks = rows.slice(0,100).flatMap(row => {
      const marker = String(row.excerpt).match(/^(?:process exited with code|exit code|exit_code)\s*[:=]?\s*(-?\d{1,5})\b/i);
      const code = typeof row.code === "number" && Number.isInteger(row.code) ? row.code : marker ? Number(marker[1]) : undefined;
      return code === undefined ? [] : [{at:time(Number(row.timestamp)),exitCode:code,
        source:typeof row.code === "number" ? "tool_result.metadata" : "tool_result.marker"}];
    });
    return {coverage:rows.length ? "recorded" : "missing", truncated:rows.length>100 || checks.length>10,
      toolResults:Math.min(100,rows.length), errors:rows.slice(0,100).filter(row=>row.tone==="error").length,
      nonzero:checks.filter(c=>c.exitCode!==0).length, checks:checks.slice(0,10)};
  } catch { return {coverage:"unavailable"}; }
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
    let db: DatabaseSync | undefined;
    try {
      try { db = new DatabaseSync(history,{readOnly:true,allowExtension:false}); }
      catch { /* Individual dispatch records remain useful without local tool history. */ }
      return {...base, acceptance:"unverified", newestFirst:true,
        runs:recent.map(r => ({...describe(r),observed:observed(db,r,now)}))};
    } finally {db?.close();}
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
