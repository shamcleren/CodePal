import { afterEach, beforeEach, expect, test } from "vitest";
import { DatabaseSync } from "node:sqlite";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { readOwner, type OwnerInput } from "./readOwner";
import { blockers, decisionQueues, defaults, evaluateItem, hour, investment, rangeStart } from "../../shared/ownerDashboard";
import { ownerAdvice, uniqueAdvice } from "../../shared/ownerAdvice";
import { seedOwner } from "../../testSupport/ownerFixture";

const now = Date.parse("2026-12-29T05:00:00Z");
let input: OwnerInput;
beforeEach(() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"owner-test-"));
  seedOwner(dir,now);
  const history = path.join(dir,"history.sqlite");
  const db = new DatabaseSync(history);
  db.exec(`CREATE TABLE token_usage(session_id,timestamp,model,input_tokens,output_tokens,cache_read_tokens,cache_creation_tokens)`);
  for (const [ago,model] of [[5,"a"],[4.5,"a"],[4,"excluded"],[3,"other"],[1,"excluded"]] as const) {
    db.prepare("INSERT INTO token_usage VALUES(?,?,?,?,?,?,?)").run("thread",now-ago*hour,model,100,20,5,1);
  }
  db.close();
  input = {dir,history,prices:[],pricing:[{modelId:"a",displayName:"a",inputPerMillion:"1",outputPerMillion:"2",
    cacheReadPerMillion:"1",cacheCreationPerMillion:"1"}]};
});
afterEach(() => fs.rmSync(input.dir, {recursive:true,force:true}));

test("joins repeated native handles once, excludes usage in gaps and marks missing prices", () => {
  const {items,warnings} = readOwner(input,now);
  expect(warnings).toEqual([]);
  const metrics = investment(items,0,now,defaults);
  expect(metrics).toMatchObject({tokens:378,unpriced:true,active:3*hour,elapsed:4*hour,wall:72*hour,dispatches:4,retries:1,
    failures:2,high:4,known:4,heat:240,covered:2,executions:4});
  expect(metrics.models[0]).toMatchObject({input:200,output:40,read:10,write:2});
  expect(metrics.cost).toBeCloseTo(0.000292,8);
  const row = evaluateItem(items.find(i=>i.number===1)!,0,now,defaults);
  expect(row.item.question).toBe("Ready to freeze?");
  expect(row).toMatchObject({advanced:true,oscillating:true,cycles:2,decision:true,streak:2,signals:["failures","cycles"]});
  const waiting = items.find(i=>i.number===3)!;
  expect(evaluateItem(waiting,now-hour,now,defaults)).toMatchObject({stalled:true,advanced:false});
  expect(waiting.project).toBe("/projects/Hourwing");
  const [group] = blockers(items,items);
  expect(group.upstream.number).toBe(1);
  expect(group.blocked.map(i=>i.number)).toEqual([2]);
  expect(group.hints.map(i=>i.number)).toEqual([3]);
});

test("clips durations and separates current risk from selected-window advancement", () => {
  const {items} = readOwner(input,now);
  const item = items.find(i=>i.number===1)!;
  const from = now-2.5*hour;
  const row = evaluateItem(item,from,now,{...defaults,dispatches:2,cycles:3});
  expect(row.metrics).toMatchObject({dispatches:0,retries:0,active:hour/4,wall:2.5*hour,failures:1});
  expect(row).toMatchObject({advanced:false,oscillating:false,signals:["dispatches","failures"]});
  expect(rangeStart("24h",now)).toBe(now-24*hour);
  expect(rangeStart("7d",now)).toBe(now-168*hour);
  expect(new Date(rangeStart("today",now)).getHours()).toBe(0);
});

test("does not double-count concurrent claims on the same session", () => {
  const db = new DatabaseSync(path.join(input.dir,"orchestration.db"));
  db.exec("UPDATE dispatch_contexts SET assignee_orca_session_id='s1' WHERE id='d3'");
  db.close();
  const {items,warnings} = readOwner(input,now);
  expect(warnings).toEqual(["ambiguous"]);
  expect(investment(items,0,now,defaults)).toMatchObject({covered:1,tokens:126});
});

test("fails open on missing sources without creating databases", () => {
  const {items,warnings} = readOwner({...input, history:null},now);
  expect(warnings).toEqual(["usage"]);
  expect(items.length).toBe(5);
  expect(readOwner({...input,dir:path.join(input.dir,"missing")},now)).toEqual({items:[],warnings:["items"],now});
});

test("merges overlapping turn intervals, alerts on real hourly increases and rejects zero baselines", () => {
  const item = readOwner(input,now).items.find(i=>i.number===1)!;
  const run = item.runs[0];
  const u = run.usage[0];
  run.start = now - 2*hour;
  run.end = now;
  run.usage = [{ ...u, at: now - 1.5*hour }, { ...u, at: now, input: 100000 }];
  run.turns = [{start:now-1.1*hour,end:now-hour/4},{start:now-hour/2,end:now}];
  item.runs = [run];
  const row = evaluateItem(item,0,now,defaults);
  expect(row.lifetime.active).toBe(66*60_000);
  expect(row.spike).toBe("both");
  run.start = now-hour;
  run.usage.shift();
  expect(evaluateItem(item,0,now,defaults).signals).not.toContain("spike");
});

test("only charges activity after closure, including part of a turn and later dispatches", () => {
  const db = new DatabaseSync(path.join(input.dir,"bot-items.sqlite"));
  db.prepare("UPDATE items SET status='done', closed_at=? WHERE number=1").run(now-4.75*hour);
  db.close();
  const {items} = readOwner(input,now);
  const item = items.find(i => i.number === 1)!;
  expect(item.runs.map(r=>r.sessionId)).toEqual(["thread","thread"]);
  const row = evaluateItem(item,0,now,defaults);
  expect(row.continued).toBe(true);
  expect(row.afterClose).toMatchObject({dispatches:1, tokens:252, active:1.25*hour});
  expect(evaluateItem(item,now-hour,now,defaults).continued).toBe(false);
  expect(evaluateItem({...item,state:"working"},0,now,defaults).continued).toBe(false);
  expect(decisionQueues([row],items).continued).toEqual([row]);
});

test("requires both high investment and a lack of progress or repeated cycles", () => {
  const {items} = readOwner(input,now);
  const rows = items.map(i => evaluateItem(i,0,now,{...defaults,dispatches:2}));
  const queues = decisionQueues(rows,items);
  expect(queues.pending.map(r=>r.item.number)).toEqual([1]);
  expect(queues.stuck.map(r=>r.item.number)).toEqual([1]);
  expect(queues.shared.map(g=>g.upstream.number)).toEqual([1]);
  expect(decisionQueues(rows.filter(r=>r.item.number!==3),items).shared).toHaveLength(0);
  expect(evaluateItem(queues.pending[0].item,0,now,defaults).stuck).toBe(false);
});

test("prioritizes pending questions and consecutive failures without calling mentions confirmed", () => {
  const {items} = readOwner(input,now);
  const rows = items.map(i => evaluateItem(i,0,now,defaults));
  const all = ownerAdvice(rows,items,now,"zh-CN");
  expect(all.map(a => a.group)).toEqual(["pending","stuck","shared"]);
  expect(uniqueAdvice(all).map(a => a.group)).toEqual(["pending"]);
  expect(all[1].fact).toContain("连续失败");
  expect(all[2].priority).toBe("check");
  expect(all[2].fact).toBe("1 项确认依赖 · 1 项仅提及，未确认");
  items.forEach(i => { i.dependencies = []; });
  const hints = ownerAdvice(rows,items,now,"en").find(a => a.group === "shared")!;
  expect(hints.priority).toBe("info");
  expect(hints.blocked).toHaveLength(0);
  expect(hints.fact).toBe("2 unverified mentions");
});

test("distinguishes a run crossing closure from a new dispatch and shows optional task names", () => {
  const db = new DatabaseSync(path.join(input.dir,"orchestration.db"));
  db.exec("ALTER TABLE tasks ADD COLUMN task_title TEXT; UPDATE tasks SET task_title='Publish follow-up' WHERE id='t2'");
  db.close();
  const {items} = readOwner(input,now);
  const item = {...items.find(i => i.number===1)!,state:"done",closed:now-4.5*hour};
  expect(item.runs[1].taskTitle).toBe("Publish follow-up");
  const advice = () => ownerAdvice([evaluateItem(item,0,now,defaults)],items,now,"en")[0];
  expect(advice().action).toContain("follow-up");
  item.runs.pop();
  expect(advice().priority).toBe("info");
  expect(advice().fact).not.toContain("dispatches");
});

test("shows item comments as quotes only, and keeps wait reasons separate from confirmed dependencies", () => {
  const db = new DatabaseSync(path.join(input.dir,"bot-items.sqlite"));
  db.prepare("INSERT INTO item_events VALUES(NULL,'item2',?,'commented',?)")
    .run(now,JSON.stringify({text:"Paused. Do not run #9.",to:"done"}));
  db.close();
  const {items} = readOwner(input,now);
  const item = items.find(i => i.number===2)!;
  expect(item.changes.at(-1)?.state).toBe("waiting");
  expect(item.latestNote?.text).toContain("Do not run #9");
  expect(item.references).toEqual([1]);
  const row = evaluateItem(item,0,now,{...defaults,stagnant:1,dispatches:1});
  const advice = ownerAdvice([row],items,now,"zh-CN")[0];
  expect(advice.action).toContain("先核实是否在等 #1");
  expect(advice.fact).not.toContain("#9");
});

test("an MCP project scope excludes mixed items, unrelated sessions and unreadable dispatch metadata", () => {
  const scoped = {...input,project:"/projects/Hourwing",skipUsage:true};
  const db = new DatabaseSync(path.join(input.dir,"orchestration.db"));
  db.exec("UPDATE worker_dispatches SET worktree_id='repo::/projects/Editor' WHERE dispatch_id='d2'");
  const snapshot = readOwner(scoped,now);
  expect(snapshot.items.map(i=>i.number)).not.toContain(1);
  expect(snapshot.items.every(i=>i.project===scoped.project)).toBe(true);
  db.exec("DROP TABLE dispatch_contexts");
  db.close();
  expect(readOwner(scoped,now)).toMatchObject({items:[], warnings:["dispatch"]});
});
