import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test, vi } from "vitest";
import { createOrcaMcp, orcaRunner } from "./orcaOwnerMcp";

const bot = {id:"bot-42",name:"Release PM",agent:"codex"};
const runtime = {home:"/tmp",script:import.meta.filename,executable:"/Applications/CodePal.app/Contents/MacOS/CodePal"};
const request = {botId:bot.id,notes:false,action:"connect"} as const;

function fixture() {
  const state = {own:[] as {name:string}[],inherited:[] as {name:string}[],problems:{}};
  const run = vi.fn(async(args:string[])=>{
    if(args[1]==="list") return {bots:[{...bot,chats:["not returned"]},{...bot,id:"remote",on:"server"}]};
    if(args[2]==="add") state.own.push({name:args[5]});
    else if(args[2]==="rm") state.own=state.own.filter(t=>t.name!==args[3]);
    return structuredClone(state);
  });
  return {state,run,invoke:createOrcaMcp(run)};
}

test("local discovery, add, recheck, repeated connect and selective removal",async()=>{
  const {state,run,invoke}=fixture();
  expect(await invoke(runtime,{action:"list"})).toEqual({bots:[bot]});
  state.own.push({name:"untouched"});
  const [first,second]=await Promise.all([invoke(runtime,request),invoke(runtime,request)]);
  expect(first).toMatchObject({status:"connected",notes:false});
  expect(second).toMatchObject({status:"unavailable"});
  expect(await invoke(runtime,request)).toEqual(first);
  const adds=run.mock.calls.map(([args])=>args).filter(a=>a[2]==="add");
  expect(adds).toEqual([["bot","tools","add",expect.stringMatching(/^\/usr\/bin\/env ELECTRON_RUN_AS_NODE=1 NODE_NO_WARNINGS=1 .* --all-projects --bot-id bot-42$/),
    "--name",expect.stringMatching(/^codepal-owner-[a-f0-9]+$/),"--bot",bot.id]]);
  expect(await invoke(runtime,{...request,action:"disconnect"})).toMatchObject({status:"ready"});
  expect(state.own).toEqual([{name:"untouched"}]);
  expect(await invoke(runtime,{...request,notes:true})).toMatchObject({status:"connected",notes:true});
  expect(run.mock.calls.at(-2)![0][3]).toContain("--include-notes");
});

test("inherited, unrecognized and unavailable entries cannot be overwritten or removed",async()=>{
  const {state,run,invoke}=fixture();
  await invoke(runtime,{action:"list"});
  expect(await invoke(runtime,{...request,botId:"--other"})).toMatchObject({status:"unavailable"});
  state.inherited=[{name:"codepal-owner"}];
  expect(await invoke(runtime,request)).toMatchObject({status:"inherited"});
  state.own=[{name:"codepal-owner-custom"}];
  expect(await invoke(runtime,{...request,action:"disconnect"})).toMatchObject({status:"conflict"});
  run.mockRejectedValueOnce(new Error("CLI timeout"));
  expect(await invoke(runtime,request)).toMatchObject({status:"unavailable"});
  expect(run.mock.calls.every(([args])=>!["add","rm"].includes(args[2]))).toBe(true);
  await expect(orcaRunner("/tmp",true)(["bot","list"])).rejects.toThrow("Orca unavailable");
});

test("v1.10 bot tools keep their existing command when a local default is changed",async()=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),"cp-managed-"));
  const app={...runtime,home};
  const {state,run,invoke}=fixture();
  try {
    await invoke(app,{action:"list"});
    await invoke(app,request);
    const command=run.mock.calls.find(([args])=>args[2]==="add")![0][3].replace(" --bot-id bot-42","");
    const key=createHash("sha256").update(JSON.stringify([bot.id,command])).digest("hex").slice(0,12);
    state.own=[{name:"codepal-owner-"+key}];
    run.mockClear();
    const result=await invoke(app,{...request,action:"preference",defaultProject:"/projects/Hourwing"});
    expect(result).toMatchObject({status:"connected",defaultProject:"/projects/Hourwing"});
    expect(await invoke(app,{...request,action:"status"})).toEqual(result);
    expect(run.mock.calls.every(([args])=>args[2]==="--bot")).toBe(true);
  } finally {fs.rmSync(home,{recursive:true,force:true});}
});
