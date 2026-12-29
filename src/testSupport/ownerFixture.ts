import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { hour } from "../shared/ownerDashboard";

export function seedOwner(dir: string, now: number) {
  fs.mkdirSync(dir, { recursive: true });
  const items = new DatabaseSync(path.join(dir, "bot-items.sqlite"));
  items.exec(`
    CREATE TABLE items(uid, number, title, status, chat_id, created_at, closed_at, question_event);
    CREATE TABLE item_events(id INTEGER PRIMARY KEY, item_uid, created_at, kind, data);
    CREATE TABLE item_links(item_uid, ref, kind);
  `);
  function add(n: number, title: string, states: string[], note = "", base = now - 6 * hour) {
    const id = "item" + n;
    items.prepare("INSERT INTO items VALUES(?,?,?,?,?,?,?,NULL)").run(id,n,title,states.at(-1)!,n===4?"other":"main",base,
      states.at(-1)==="done" ? base + (states.length-1)*hour : null);
    states.forEach((to,i) => {
      items.prepare("INSERT INTO item_events VALUES(NULL,?,?,?,?)").run(id,base+i*hour,i?"status":"made",
        JSON.stringify(i ? { to, note: i===states.length-1 ? note : "" } : {status: to}));
    });
  }
  add(1,"Hourwing · Freeze preview candidate",["planned","working","waiting","working","waiting","working","needs_you"],"Approve the version before validation.");
  add(2,"Cluster recovery validation",["planned","working","waiting"],"Waiting on #1");
  add(3,"Compare two builds",["planned","waiting"],"Waiting on #1",now-42*hour);
  add(4,"Editor · Ship workspace filters",["planned","working","done"]);
  add(5,"Document upgrade path",["planned","working","done"],"",now-72*hour);
  items.exec(`INSERT INTO item_events VALUES(100,'item1',${now},'commented','{"ask":{"questions":[{"prompt":"Ready to freeze?"}]}}');
    UPDATE items SET question_event=100 WHERE number=1;`);
  items.close();
  const db = new DatabaseSync(path.join(dir, "orchestration.db"));
  db.exec(`
    CREATE TABLE dispatch_contexts(id, task_id, origin_ref, assignee_orca_session_id, dispatched_at, completed_at, retry_of_dispatch_id, last_failure, status);
    CREATE TABLE worker_dispatches(dispatch_id, state, worktree_id, start_options);
    CREATE TABLE worker_dock_facts(dispatch_id, model);
    CREATE TABLE tasks(id, deps);
  `);
  function run(id: number, item: number, ago: number, status = "completed", retry?: number) {
    db.prepare("INSERT INTO dispatch_contexts VALUES(?,?,?,?,?,?,?,?,?)").run("d"+id,"t"+id,"bot-item:item"+item,"s"+item,
      new Date(now-ago*hour).toISOString(),new Date(now-(ago-1)*hour).toISOString(),retry ? "d"+retry : null,null,status);
    db.prepare("INSERT INTO worker_dispatches VALUES(?,?,?,?)").run("d"+id,status,"repo::/projects/"+(item===4?"Editor":"Hourwing"),
      JSON.stringify({ launch: { effective: {agent:"codex",model:"gpt-astra",effort:"high"} } }));
    db.prepare("INSERT INTO tasks VALUES(?,?)").run("t"+id,item===2?'["t1"]':"[]");
  }
  run(1,1,5,"failed");
  run(2,1,3,"failed",1);
  run(3,2,5);
  run(4,4,5);
  db.close();
  const sessions = new DatabaseSync(path.join(dir,"agent-session-domain.db"));
  sessions.exec("CREATE TABLE agent_session_records(session_id,record_json)");
  const handle = {handle: {provider:"codex",threadId:"thread"}};
  sessions.prepare("INSERT INTO agent_session_records VALUES(?,?)").run("s1",JSON.stringify({provider:"codex",providerHandleChain:[handle,handle]}));
  sessions.exec("CREATE TABLE journal_items(session_id,hidden,turn_marker,unverified_end,payload_json,turn_completed_at,lifecycle_state)");
  for (const [id,ago] of [[1,5],[1,3],[2,5],[4,5]]) {
    sessions.prepare("INSERT INTO journal_items VALUES(?,0,1,0,?,?,'completed')").run("s"+id,
      JSON.stringify({body:{startedAt:now-ago*hour}}),now-(ago-.75)*hour);
  }
  sessions.close();
}
