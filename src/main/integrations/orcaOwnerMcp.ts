import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { OrcaBot, OrcaMcpRequest, OrcaMcpResponse, OwnerMcpState } from "../../shared/ownerMcp";
import { readPreference, setPreference } from "../owner/ownerContext";
import { ownerEntry, type Runtime } from "./ownerMcp";

type Run = (args:string[]) => Promise<unknown>;
type Tool = { name:string };
const runFile = promisify(execFile);

export function orcaRunner(home:string, isolated:boolean):Run {
  // An alternate CodePal home must never manage the real user's bots.
  const candidates = isolated ? [] : [
    "/Applications/Orca.app/Contents/Resources/bin/orca",
    path.join(home,"Applications/Orca.app/Contents/Resources/bin/orca"),
  ];
  return async args => {
    const file = candidates.find(f=>fs.existsSync(f));
    if (!file) throw new Error("Orca unavailable");
    const {stdout} = await runFile(file,[...args,"--environment","local","--json"],{
      timeout:8000, maxBuffer:2*1024*1024, cwd:home,
    });
    const reply = JSON.parse(stdout);
    if (reply.ok !== true) throw new Error("Orca request failed");
    return reply.result;
  };
}

function toolSpec(runtime:Runtime, id:string, notes:boolean,legacy=false) {
  // Orca takes one command string. Never interpolate bot names or renderer input.
  const entry = ownerEntry(runtime,"",notes);
  if (!legacy) entry.args.splice(2,0,"--bot-id",id);
  const tokens = [entry.command,...entry.args].map(arg=>{
    if (/[\r\n\0$\x60"\\]/.test(arg)) throw new Error("Unsupported app path");
    return /^[a-zA-Z0-9_./-]+$/.test(arg) ? arg : JSON.stringify(arg);
  });
  const command = ["/usr/bin/env", ...Object.entries(entry.env).map(([k,v])=>k+"="+v),...tokens].join(" ");
  // The CLI lists names, not necessarily commands. Never adopt a generic or
  // inherited entry as our own. Scope the managed name to this bot and command.
  const key = createHash("sha256").update(JSON.stringify([id,command])).digest("hex").slice(0,12);
  return {name:"codepal-owner-"+key, command};
}

function isTool(tool:unknown):tool is Tool {
  return !!tool && typeof tool === "object" && "name" in tool && typeof tool.name==="string";
}
const unavailable:OwnerMcpState = {file:"",status:"unavailable"};

export function createOrcaMcp(run:Run) {
  const busy = new Set<string>();
  let ids = new Set<string>();

  async function list():Promise<OrcaBot[]> {
    const data = await run(["bot","list"]) as {bots:OrcaBot[]};
    if (!Array.isArray(data?.bots)) throw new Error("Invalid bot list");
    const bots = data.bots.filter(b=>b && typeof b.id==="string" && /^[a-zA-Z0-9_-]+$/.test(b.id)
      && typeof b.name==="string" && typeof b.agent==="string"
      && !("on" in b || "onClient" in b || "remote" in b && b.remote))
      .map(({id,name,agent})=>({id,name,agent}));
    ids = new Set(bots.map(b=>b.id));
    return bots;
  }

  async function inspect(runtime:Runtime,id:string):Promise<OwnerMcpState> {
    const info = await run(["bot","tools","--bot",id]) as {own:Tool[];inherited:Tool[];problems?:Record<string,unknown>};
    if (!Array.isArray(info?.own) || !Array.isArray(info.inherited)
      || !info.own.every(isTool) || !info.inherited.every(isTool)) return unavailable;
    const isCodePal = (t:Tool)=>/^codepal-owner(?:-|$)/i.test(t.name);
    const own = info.own.filter(isCodePal);
    const defaultProject = readPreference(runtime.home,id);
    if (own.length) {
      for (const notes of [false,true]) {
        // v1.10 entries rely on the bot working directory, keep managing them in place.
        const match = [false,true].map(legacy=>toolSpec(runtime,id,notes,legacy)).find(s=>s.name===own[0].name);
        if (own.length===1 && match) {
          return {file:match.name,status:"connected",notes,defaultProject,problem:!!info.problems?.[match.name]};
        }
      }
      return {file:"",status:"conflict"};
    }
    return info.inherited.some(isCodePal) ? {file:"",status:"inherited",defaultProject} : {file:"",status:"ready"};
  }

  return async (runtime:Runtime,request:OrcaMcpRequest):Promise<OrcaMcpResponse> => {
    if (request?.action==="list") return {bots:await list()};
    if (!request || !["status","connect","disconnect","preference"].includes(request.action)
      || !ids.has(request.botId) || typeof request.notes!=="boolean") return unavailable;
    const {botId,action,notes} = request;
    if (busy.has(botId)) return unavailable;
    busy.add(botId);
    try {
      const current = await inspect(runtime,botId);
      if (action==="status") return current;
      if (action==="preference") {
        if (!["connected","inherited"].includes(current.status) || typeof request.defaultProject!=="string") return unavailable;
        setPreference(runtime.home,botId,request.defaultProject);
        return {...current,defaultProject:request.defaultProject};
      }
      if (action==="connect") {
        if (current.status!=="ready") return current;
        if (!fs.existsSync(runtime.script)) return unavailable;
        const spec = toolSpec(runtime,botId,notes);
        await run(["bot","tools","add",spec.command,"--name",spec.name,"--bot",botId]);
      } else {
        if (current.status!=="connected") return current;
        await run(["bot","tools","rm",current.file,"--bot",botId]);
      }
      const after = await inspect(runtime,botId);
      if (action==="connect" ? after.status!=="connected" : after.status==="connected") return unavailable;
      return after;
    } catch {
      // A failed response may still have applied. Refresh before another mutation.
      return unavailable;
    } finally { busy.delete(botId); }
  };
}
