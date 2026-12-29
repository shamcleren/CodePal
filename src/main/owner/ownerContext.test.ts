import { afterEach, beforeEach, expect, test } from "vitest";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { seedOwner } from "../../testSupport/ownerFixture";
import { readOwner } from "./readOwner";
import { readPreference, resolveContext, setPreference } from "./ownerContext";
import { productGroups, productSummary } from "../../shared/ownerProducts";
import { defaults, hour, type OwnerItem } from "../../shared/ownerDashboard";
import { itemReport } from "./itemReport";

const now=Date.parse("2026-12-29T11:51:36Z");
let home:string, dir:string, history:string, items:OwnerItem[];
function query() {
  return readOwner({dir,history,pricing:[],prices:[],allProjects:true,skipUsage:true},now).items;
}
function change(file:string,sql:string) {
  const db=new DatabaseSync(path.join(dir,file));
  try {db.exec(sql);} finally {db.close();}
}
beforeEach(()=>{
  home=fs.mkdtempSync(path.join(os.tmpdir(),"cp-scope-"));
  dir=path.join(home,"Library","Application Support","Orca");
  history=path.join(dir,"../CodePal/history.sqlite");
  seedOwner(dir,now);
  change("bot-items.sqlite","ALTER TABLE items ADD COLUMN owner_bot_id; UPDATE items SET owner_bot_id='pm' WHERE number!=4");
  items=query();
});
afterEach(()=>fs.rmSync(home,{force:true,recursive:true}));

test("a legacy bot directory, a configured bot, workspace roots and cwd select deterministic scopes",()=>{
  const bot=path.join(home,".orca/bots/pm");
  fs.mkdirSync(bot,{recursive:true});
  fs.writeFileSync(path.join(bot,"bot.json"),JSON.stringify({id:"pm",name:"Hourwing PM"}));
  const inferred={source:"bot_dispatches",paths:["/projects/Hourwing"]};
  expect(resolveContext(items,home,bot,[])).toEqual(inferred);
  expect(resolveContext(items,home,"/",[],"pm")).toEqual(inferred);
  expect(resolveContext(items,home,bot,["/projects/Editor/src"])).toEqual({source:"workspace_root",paths:["/projects/Editor"]});
  expect(resolveContext(items,home,"/projects/Hourwing2",[]).source).toBe("all");
  expect(resolveContext(items,home,"/projects/Hourwing/a",[]).source).toBe("working_directory");
  expect(resolveContext(items,home,"/",["/projects/Editor","/projects/Hourwing"]).source).toBe("all");
  setPreference(home,"pm","/projects/Editor");
  expect(resolveContext(items,home,bot,["/projects/Hourwing"])).toEqual({source:"bot_preference",paths:["/projects/Editor"]});
  setPreference(home,"pm","*");
  expect(resolveContext(items,home,bot,[]).paths).toBeUndefined();
  setPreference(home,"pm","");
  expect(resolveContext(items,home,bot,[])).toEqual(inferred);
  expect(()=>readPreference(home,"../outside")).toThrow();
  expect(()=>setPreference(home,"bot","../../outside")).toThrow();
});

test("repository identity merges worktrees but not similarly named products",()=>{
  const repo="a98497da-c098-4baf-beb1-990ccc58de00";
  change("orchestration.db",`UPDATE worker_dispatches SET worktree_id=replace(worktree_id,'repo::','${repo}::');
    UPDATE worker_dispatches SET worktree_id='${repo}::/Users/test/orca/workspaces/Hourwing/feature' WHERE dispatch_id='d4';`);
  const merged=query();
  const products=productGroups(merged);
  expect(products).toHaveLength(1);
  expect(products[0].paths).toHaveLength(2);
  expect(products[0].name).toBe("Hourwing");
  const summary=productSummary(products[0].items,now-24*hour,now,defaults);
  expect(summary).toMatchObject({matchedItems:4,progress:{completed:1,medianLeadMs:2*hour},risk:{needsYou:1},
    metrics:{dispatches:4,covered:0,active:3*hour}});
  const separate=productGroups([...merged,{...merged[0],productKey:"different",project:"/other/Hourwing"}]);
  expect(separate).toHaveLength(2);
  expect(new Set(separate.map(p=>p.name)).size).toBe(2);
});

test("evidence uses only visible, completed tool results in the exact dispatch interval",()=>{
  const run=items.find(i=>i.number===1)!.runs[1];
  const rows=[
    [run.start,0,"s1","completed",0],[run.start+40,0,"s1","failed",101],
    [run.end,0,"s1","completed",12],[run.start+50,1,"s1","completed",13],
    [run.start+70,0,"s2","completed",14],[run.start+80,0,"s1","running",15],
  ];
  const db=new DatabaseSync(path.join(dir,"agent-session-domain.db"));
  try {
    db.exec("ALTER TABLE journal_items ADD COLUMN kind");
    for(const [observedAt,hidden,session,state,exitCode] of rows) {
      db.prepare("INSERT INTO journal_items VALUES(?,?,0,0,?,NULL,NULL,'tool-call')").run(session,hidden,
        JSON.stringify({observedAt,body:{state,exitCode,input:{command:"do not leak"},output:{head:"do not leak"}}}));
    }
  } finally {db.close();}
  change("orchestration.db",`ALTER TABLE tasks ADD COLUMN result;
    UPDATE tasks SET result='{"subject":"20261228 0cbc2473d09a"}' WHERE id='t2'`);
  function report(){
    const snapshot=query();
    const item=snapshot.find(i=>i.number===1)!;
    return JSON.parse(JSON.stringify(itemReport("codepal_evidence",item,snapshot,now,history,10,false)));
  }
  const result=report();
  expect(result.sample).toMatchObject({runs:2,recorded:1,missing:1,withExitCode:1});
  expect(result.runs[0].observed).toMatchObject({source:"orca_journal",toolResults:2,nonzero:1,errors:1});
  expect(result.runs[0].reported.commits).toEqual(["0cbc2473d09a"]);
  expect(result.acceptance).toBe("unverified");
  expect(JSON.stringify(result)).not.toContain("do not leak");
  change("orchestration.db","UPDATE dispatch_contexts SET assignee_orca_session_id='s1', dispatched_at=(SELECT dispatched_at FROM dispatch_contexts WHERE id='d2'), completed_at=NULL WHERE id='d3'");
  expect(report().runs[0].observed.coverage).toBe("overlap");
});
