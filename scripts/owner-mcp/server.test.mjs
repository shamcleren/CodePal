import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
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
