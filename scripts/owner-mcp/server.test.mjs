import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { seedOwner } from "../../src/testSupport/ownerFixture.ts";

test("stdio tool is read-only, bounded, project-specific and omits private context", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(),"owner-mcp-"));
  const client = new Client({name:"test",version:"1"});
  try {
    seedOwner(path.join(home,"Library","Application Support","Orca"),Date.now());
    await client.connect(new StdioClientTransport({
      command:process.execPath, args:[fileURLToPath(new URL("./server.mjs",import.meta.url)),"--project","/projects/Hourwing"],
      env:{HOME:home},
    }));
    const {tools} = await client.listTools();
    assert.equal(tools.length,1);
    assert.equal(tools[0].annotations.readOnlyHint,true);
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
