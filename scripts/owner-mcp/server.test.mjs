import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { ListRootsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { seedOwner } from "../../src/testSupport/ownerFixture.ts";

test("stdio tool is read-only, bounded, project-specific and omits private context", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(),"owner-mcp-"));
  const client = new Client({name:"test",version:"1"});
  try {
    const now=Date.now();
    const dir=path.join(home,"Library","Application Support","Orca");
    seedOwner(dir,now);
    const orchestration=new DatabaseSync(path.join(dir,"orchestration.db"));
    orchestration.exec(`ALTER TABLE tasks ADD COLUMN result TEXT;
      UPDATE tasks SET result='{"subject":"commit 1234abcd check.sh RC=101 private message"}' WHERE id='t2';
      UPDATE dispatch_contexts SET status='completed' WHERE id='d3';`);
    orchestration.close();
    const folder=path.join(home,"Library","Application Support","CodePal");
    fs.mkdirSync(folder);
    const history=new DatabaseSync(path.join(folder,"history.sqlite"));
    history.exec(`CREATE TABLE session_activity_items(session_id,timestamp,kind,tool_phase,tone,meta_json,body);
      INSERT INTO session_activity_items VALUES ('thread',${now-2.5*3600000},'tool','result','error','{"exitCode":101}','private message');
      INSERT INTO session_activity_items VALUES ('thread',${now-1*3600000},'tool','result','error','{"exitCode":42}','private message');`);
    history.close();
    await client.connect(new StdioClientTransport({
      command:process.execPath, args:[fileURLToPath(new URL("./server.mjs",import.meta.url)),"--project","/projects/Hourwing"],
      env:{HOME:home},
    }));
    const {tools} = await client.listTools();
    assert.deepEqual(tools.map(t=>t.name).sort(),["codepal_decisions","codepal_evidence","codepal_handoff","codepal_preflight"]);
    assert.ok(tools.every(t=>t.annotations.readOnlyHint));
    const query=async(name,args)=>{
      const result=await client.callTool({name,arguments:args});
      assert.ok(!result.isError);
      assert.doesNotMatch(result.content[0].text,/private message|Waiting on|thread|Editor|Approve the version/);
      return JSON.parse(result.content[0].text);
    };
    const evidence=await query("codepal_evidence",{item:1});
    assert.equal(evidence.acceptance,"unverified");
    assert.deepEqual(evidence.runs[0].reported.checks,[{command:"check.sh",exitCode:101}]);
    assert.deepEqual(evidence.runs[0].reported.commits,["1234abcd"]);
    assert.equal(evidence.runs[0].observed.nonzero,1);
    assert.equal(evidence.runs[0].observed.checks[0].exitCode,101);
    assert.equal(evidence.runs[1].observed.coverage,"missing");
    const handoff=await query("codepal_handoff",{item:2});
    assert.equal(handoff.notesIncluded,false);
    assert.equal(handoff.lastWait.state,"waiting");
    assert.equal(handoff.dependencies[0].number,1);
    const preflight=await query("codepal_preflight",{item:3});
    assert.deepEqual(preflight.flags,["waiting","verify_mentions"]);
    assert.equal(preflight.dependencies.length,0);
    assert.equal(preflight.mentionsOnly[0].number,1);
    assert.ok((await query("codepal_preflight",{item:1})).flags.includes("reported_nonzero_exit"));
    for (const name of ["codepal_handoff","codepal_evidence","codepal_preflight"]) {
      for(const args of [{item:4},{item:1,project:"/projects/Editor"},{item:1,notes:true},{item:1,limit:1000}]) {
        assert.equal((await client.callTool({name,arguments:args})).isError,true);
      }
    }
    const call = args => client.callTool({name:"codepal_decisions",arguments:args});
    const response = await call({locale:"en",range:"all"});
    const body = response.content[0].text;
    const report = JSON.parse(body);
    assert.equal(report.matchedItems,4);
    assert.equal(report.items[0].number,1);
    assert.deepEqual(report.items[0].recommendations.map(a=>a.group),["pending","stuck","shared"]);
    assert.doesNotMatch(body,/Ready to freeze|Waiting on|thread|Editor|\/projects|Approve the version/);
    assert.equal((await call({limit:31})).isError,true);
    assert.equal((await call({project:"/projects/Editor"})).isError,true);
    assert.equal((await call({project:"*"})).isError,true);
    assert.equal(JSON.parse((await call({item:4})).content[0].text).total,0);
  } finally {
    await client.close();
    fs.rmSync(home,{recursive:true,force:true});
  }
});

test("the companion CLI works through a symlinked app path",()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"cli-link-"));
  try {
    const link=path.join(dir,"codepal.mjs");
    fs.symlinkSync(fileURLToPath(new URL("../codepal-cli.mjs",import.meta.url)),link);
    assert.match(execFileSync(process.execPath,[link,"--help"],{encoding:"utf8"}),/CodePal Companion CLI/);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

test("all-project launch groups decisions and only compares peers in the target project",async()=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),"owner-all-"));
  const dir=path.join(home,"Library","Application Support","Orca");
  const client=new Client({name:"test",version:"1"});
  const change=(file,sql)=>{
    const db=new DatabaseSync(path.join(dir,file));
    try {db.exec(sql);} finally {db.close();}
  };
  try {
    seedOwner(dir,Date.now());
    change("orchestration.db",`UPDATE dispatch_contexts SET completed_at=NULL WHERE id='d4';
      ALTER TABLE tasks ADD COLUMN result TEXT;
      UPDATE tasks SET result='{"subject":"verify.sh RC=17"}' WHERE id='t2';`);
    await client.connect(new StdioClientTransport({
      command:process.execPath, args:[fileURLToPath(new URL("./server.mjs",import.meta.url)),"--all-projects"],
      env:{HOME:home},
    }));
    const query=async(name,args,error)=>{
      const result=await client.callTool({name:"codepal_"+name,arguments:args});
      assert.equal(!!result.isError,!!error);
      const data=JSON.parse(result.content[0].text);
      if (error) assert.equal(data.error,error);
      return data;
    };
    change("bot-items.sqlite","INSERT INTO items VALUES ('unknown',99,'Unassigned','needs_you','other-chat',1,NULL,NULL)");
    const overview=await query("decisions",{range:"all"});
    assert.equal(overview.excludedWithoutUniqueProject,1);
    assert.deepEqual(overview.excluded,{noDispatch:1,unknownWorkspace:0,mixed:0});
    assert.doesNotMatch(JSON.stringify(overview),/Unassigned/);
    assert.equal(overview.matchedItems,5);
    assert.equal(overview.projectCount,2);
    assert.deepEqual(overview.projects.map(p=>p.project).sort(),["Editor","Hourwing"]);
    assert.ok(overview.items.every(i=>i.project));
    const single=await query("decisions",{project:"hourwing",range:"all"});
    assert.equal(single.matchedItems,4);
    assert.doesNotMatch(JSON.stringify(single),/Editor|\/projects/);
    assert.equal((await query("preflight",{item:1})).activeInProject,0);
    assert.equal((await query("handoff",{item:4})).project,"Editor");
    assert.equal((await query("evidence",{item:1})).runs[0].reported.checks[0].exitCode,17);
    await query("preflight",{item:4,project:"Hourwing"},"item_unavailable");
    await query("decisions",{project:"Missing"},"project_unavailable");
    change("bot-items.sqlite","UPDATE items SET number=1 WHERE uid='item4'");
    await query("handoff",{item:1},"ambiguous_item");
    await query("decisions",{item:1},"ambiguous_item");
    assert.equal((await query("handoff",{item:1,project:"Editor"})).project,"Editor");
    change("orchestration.db","UPDATE worker_dispatches SET worktree_id='repo::/other/Hourwing' WHERE dispatch_id='d4'");
    const conflict=await query("preflight",{item:1,project:"Hourwing"},"ambiguous_project");
    assert.deepEqual(conflict.projects.sort(),["/other/Hourwing","/projects/Hourwing"]);
    const resolved=await query("handoff",{item:1,project:"/other/Hourwing"});
    assert.match(resolved.item.title,/Editor/);
    assert.equal(resolved.notesIncluded,false);
  } finally {
    await client.close();
    fs.rmSync(home,{recursive:true,force:true});
  }
});

test("bot defaults, explicit overrides and product comparison are independent",async()=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),"owner-context-"));
  const support=path.join(home,"Library","Application Support");
  const client=new Client({name:"test",version:"1"},{capabilities:{roots:{}}});
  let roots=[];
  client.setRequestHandler(ListRootsRequestSchema,()=>({roots}));
  try {
    const now=Date.now();
    const dir=path.join(support,"Orca");
    seedOwner(dir,now);
    const db=new DatabaseSync(path.join(dir,"bot-items.sqlite"));
    db.exec("ALTER TABLE items ADD COLUMN owner_bot_id; UPDATE items SET owner_bot_id='pm' WHERE number<>4");
    db.close();
    const pref=path.join(support,"CodePal","mcp-defaults");
    fs.mkdirSync(pref,{recursive:true});
    const history=new DatabaseSync(path.join(support,"CodePal","history.sqlite"));
    history.exec(`CREATE TABLE token_usage(session_id,timestamp,model,input_tokens,output_tokens,cache_read_tokens,cache_creation_tokens);
      INSERT INTO token_usage VALUES ('thread',${now-2.5*3600000},'demo',1000000,0,0,0);
      CREATE TABLE model_pricing_history(model_id,display_name,input_per_million,output_per_million,
        cache_read_per_million,cache_creation_per_million,effective_from);
      INSERT INTO model_pricing_history VALUES('demo','Demo','2','4','1','2',0),('demo','Demo','20','40','10','20',${now});`);
    history.close();
    await client.connect(new StdioClientTransport({command:process.execPath,cwd:home,env:{HOME:home},
      args:[fileURLToPath(new URL("./server.mjs",import.meta.url)),"--all-projects","--bot-id","pm"]}));
    const query=async(name,args={})=>{
      const reply=await client.callTool({name:"codepal_"+name,arguments:args});
      assert.ok(!reply.isError);
      return JSON.parse(reply.content[0].text);
    };
    const auto=await query("decisions");
    assert.deepEqual(auto.scope,{source:"bot_dispatches",projects:["Hourwing"],projectCount:1});
    assert.equal(auto.items[0].window.tokens,1000000);
    assert.equal(auto.items[0].window.estimatedCost,14.4);
    assert.equal((await query("decisions",{project:"*"})).projectCount,2);
    assert.equal((await query("handoff",{project:"Editor",item:4})).project,"Editor");
    const global=await query("compare",{locale:"en"});
    assert.equal(global.productCount,2);
    assert.equal(global.products[0].investment.currency,"USD");
    assert.equal(global.products[0].investment.estimatedCost,2);
    assert.equal(global.products[0].measuredTokenShare,1);
    assert.equal(global.products[1].investment.tokens,null);
    assert.equal(global.products[1].investment.estimatedCost,null);
    assert.equal(global.products[1].progress.completed,1);
    const selected=await query("compare",{products:["Editor","Nonexistent"]});
    assert.equal(selected.productCount,1);
    assert.deepEqual(selected.unavailable,["Nonexistent"]);
    roots=[{uri:"file:///projects/Editor/src"}];
    assert.equal((await query("handoff",{item:4})).scope.source,"workspace_root");
    roots=[{uri:"file:///projects/Hourwing/"}];
    fs.writeFileSync(path.join(pref,"pm.json"),JSON.stringify({project:"/projects/Editor"}));
    assert.equal((await query("handoff",{item:4})).scope.source,"bot_preference");
    assert.equal((await query("decisions",{project:"Hourwing"})).scope.source,"explicit");
    assert.equal((await client.callTool({name:"codepal_preflight",arguments:{item:1}})).isError,true);
  } finally {await client.close();fs.rmSync(home,{recursive:true,force:true});}
});
