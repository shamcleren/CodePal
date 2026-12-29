import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { afterEach,beforeEach,expect,test } from "vitest";
import { parse } from "smol-toml";
import { mcpClients } from "../../shared/ownerMcp";
import { configureOwnerMcp } from "./ownerMcp";

let home:string;
beforeEach(()=>{ home=fs.mkdtempSync(path.join(os.tmpdir(),"CodePal MCP ")); });
afterEach(()=>fs.rmSync(home,{recursive:true,force:true}));
const runtime=()=>({home,script:path.join(home,"owner-mcp.cjs"),executable:"/Applications/CodePal.app/Contents/MacOS/CodePal"});
const defaults={project:"/projects/中文 Repo",notes:false} as const;

test.each(mcpClients)("connect, update and disconnect preserve unrelated %s entries",client=>{
  const ctx=runtime();
  fs.writeFileSync(ctx.script,"");
  const request={...defaults,client};
  const {file}=configureOwnerMcp(ctx,{...request,action:"status"});
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const source=client==="codex" ? '# preserved\n[mcp_servers.other]\ncommand = "other"\n'
    : '{"unrelated":{"number":2},"mcpServers":{"other":{"command":"other"}}}';
  fs.writeFileSync(file,source);
  const add={...request,action:"connect" as const};
  expect(configureOwnerMcp(ctx,add)).toMatchObject({status:"connected",project:defaults.project});
  const once=fs.readFileSync(file,"utf8");
  expect(configureOwnerMcp(ctx,add).status).toBe("connected");
  expect(fs.readFileSync(file,"utf8")).toBe(once);
  const update={...add,project:"/different",notes:true};
  expect(configureOwnerMcp(ctx,update).status).toBe("connected");
  expect(configureOwnerMcp(ctx,{...request,action:"status"})).toMatchObject({project:"/different",notes:true});
  expect(fs.readFileSync(file,"utf8")).toContain("--include-notes");
  expect(configureOwnerMcp(ctx,{...request,action:"disconnect"}).status).toBe("ready");
  const restored=fs.readFileSync(file,"utf8");
  if (client==="codex") {
    expect(parse(restored)).toEqual(parse(source));
    expect(restored).toBe(source);
  } else expect(JSON.parse(restored)).toEqual(JSON.parse(source));
});

test("refuses collisions, broken configs, symlinks and arbitrary write targets",()=>{
  const ctx=runtime();
  fs.writeFileSync(ctx.script,"");
  const request={...defaults,client:"cursor" as const,action:"connect" as const};
  const file=path.join(home,".cursor","mcp.json");
  fs.mkdirSync(path.dirname(file));
  for(const raw of ['{"mcpServers":{"codepal-owner":{"command":"other"}}}','{bad','{"mcpServers":[]}']) {
    fs.writeFileSync(file,raw);
    expect(configureOwnerMcp(ctx,request).status).not.toBe("connected");
    expect(fs.readFileSync(file,"utf8")).toBe(raw);
  }
  fs.unlinkSync(file);
  fs.symlinkSync(ctx.script,file);
  expect(configureOwnerMcp(ctx,request).status).toBe("unavailable");
  expect(()=>configureOwnerMcp(ctx,{...request,client:"unknown" as never})).toThrow();
  expect(configureOwnerMcp(ctx,{...request,project:"/"}).status).toBe("unavailable");
});

test.each(mcpClients)("legacy %s entries only expand on explicit update",client=>{
  const ctx=runtime();
  fs.writeFileSync(ctx.script,"");
  const {file}=configureOwnerMcp(ctx,{...defaults,client,action:"connect"});
  const status={client,action:"status" as const,project:"",notes:false};
  expect(configureOwnerMcp(ctx,status).project).toBe(defaults.project);
  expect(fs.readFileSync(file,"utf8")).not.toContain("--all-projects");
  expect(configureOwnerMcp(ctx,{...status,action:"connect"}).project).toBe("");
  expect(configureOwnerMcp(ctx,status)).toMatchObject({status:"connected",project:"",notes:false});
  expect(fs.readFileSync(file,"utf8")).toContain("--all-projects");
  if(client==="antigravity") expect(file).toBe(path.join(home,".gemini","config","mcp_config.json"));
  const snippet=configureOwnerMcp(ctx,{...status,action:"copy",notes:true}).snippet!;
  expect(JSON.parse(snippet).mcpServers["codepal-owner"].args).toEqual([ctx.script,"--all-projects","--include-notes"]);
});
