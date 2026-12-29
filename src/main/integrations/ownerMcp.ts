import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { randomUUID } from "node:crypto";
import { parse as parseToml } from "smol-toml";
import { applyEdits, modify, parseTree, getNodeValue, type ParseError } from "jsonc-parser";
import { mcpClients, type OwnerMcpRequest, type OwnerMcpState } from "../../shared/ownerMcp";

export type Runtime = {home:string; executable:string; script:string; codexHome?:string; claudeHome?:string};
const name = "codepal-owner";
const start = "# CodePal managed MCP begin";
const end = "# CodePal managed MCP end";
export function ownerEntry(runtime:Runtime, project:string, notes:boolean) {
  return {
    command:runtime.executable,
    args:[runtime.script,...(project ? ["--project",project] : ["--all-projects"]),...(notes ? ["--include-notes"] : [])],
    env:{ELECTRON_RUN_AS_NODE:"1",NODE_NO_WARNINGS:"1"},
  };
}
function toml(value:ReturnType<typeof ownerEntry>) {
  return [start, "[mcp_servers."+name+"]", "command = "+JSON.stringify(value.command),
    "args = "+JSON.stringify(value.args), 'env = { ELECTRON_RUN_AS_NODE = "1", NODE_NO_WARNINGS = "1" }',end,""].join("\n");
}

function object(value:unknown): value is Record<string,unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function existing(raw:string,codex:boolean) {
  if (!raw.trim()) return;
  if (codex) {
    const servers = parseToml(raw).mcp_servers;
    if (servers !== undefined && !object(servers)) throw new Error("invalid table");
    // Normalize TOML objects to plain records before comparing with our exact template.
    if (servers && Object.hasOwn(servers,name)) return JSON.parse(JSON.stringify(servers[name]));
    return;
  }
  const errors:ParseError[] = [];
  const root = parseTree(raw,errors,{allowTrailingComma:true});
  if (!root || root.type!=="object" || errors.length) throw new Error("invalid config");
  const maps = root.children?.filter(n=>n.children?.[0].value==="mcpServers") ?? [];
  if (!maps.length) return;
  const map = maps[0].children?.[1];
  if (maps.length!==1 || map?.type!=="object") throw new Error("invalid mcpServers");
  const entries = map.children?.filter(n=>n.children?.[0].value===name) ?? [];
  if (entries.length>1) throw new Error("duplicate entry");
  if (entries.length) return JSON.parse(JSON.stringify(getNodeValue(entries[0].children![1])));
}

function readFile(file:string) {
  const stat = fs.lstatSync(file,{throwIfNoEntry:false});
  if (!stat) return "";
  if (!stat.isFile() || stat.size>16*1024*1024) throw new Error("unsupported file");
  return fs.readFileSync(file,"utf8");
}

function replace(file:string,previous:string,next:string) {
  const parent = path.dirname(file);
  fs.mkdirSync(parent,{recursive:true,mode:0o700});
  const temporary = path.join(parent,".codepal-"+randomUUID());
  try {
    fs.writeFileSync(temporary,next,{flag:"wx",mode:0o600});
    if (readFile(file)!==previous) throw new Error("config changed");
    fs.renameSync(temporary,file);
  } finally { fs.rmSync(temporary,{force:true}); }
}

// The renderer selects a client and project, never the config file, command or environment.
export function configureOwnerMcp(runtime:Runtime, request:OwnerMcpRequest):OwnerMcpState {
  if (!request || !mcpClients.includes(request.client) || !["status","connect","disconnect","copy"].includes(request.action)
    || typeof request.notes!=="boolean" || typeof request.project!=="string") throw new Error("Invalid MCP request");
  const {client,action,project,notes} = request;
  const codex = client==="codex";
  const file = codex ? path.join(runtime.codexHome || path.join(runtime.home,".codex"),"config.toml")
    : client==="antigravity" ? path.join(runtime.home,".gemini","config","mcp_config.json")
    : client==="cursor" ? path.join(runtime.home,".cursor","mcp.json") : path.join(runtime.claudeHome || runtime.home,".claude.json");
  const conflict:OwnerMcpState = {file,status:"conflict"};
  try {
    if (action==="connect" || action==="copy") {
      if ((project!=="" && (!path.isAbsolute(project) || project!==path.resolve(project) || project==="/")) ||
          project.length>4096 || /[\r\n\0]/.test(project) || !fs.existsSync(runtime.script)) return {file,status:"unavailable"};
    }
    const next = ownerEntry(runtime,project,notes);
    if (action==="copy") return {file,status:"ready",snippet:JSON.stringify({mcpServers:{[name]:next}},null,2)};
    const raw = readFile(file);
    const old = existing(raw,codex);
    let current:OwnerMcpState = {file,status:"ready"};
    let block = "";
    if (old!==undefined) {
      const args = old?.args;
      if (!Array.isArray(args)) return conflict;
      const bound = args[1] === "--all-projects" ? "" : args[2];
      const included = args.at(-1) === "--include-notes";
      if (typeof bound !== "string" || !isDeepStrictEqual(old,ownerEntry(runtime,bound,included))) return conflict;
      current = {file,status:"connected",project:bound,notes:included};
      if (codex) {
        block = toml(old);
        if (!raw.includes(block)) return conflict;
      }
    } else if (codex && (raw.includes(start) || raw.includes(end))) return conflict;
    if (action==="status" || (action==="disconnect" && !old) || (action==="connect" && isDeepStrictEqual(old,next))) return current;
    const value = action==="connect" ? next : undefined;
    let output:string;
    if (codex) {
      const base = block ? raw.replace(block,"") : raw;
      output = value ? base + (base && !base.endsWith("\n") ? "\n" : "") + toml(value) : base;
    } else {
      const source = raw.trim() ? raw : "{}";
      output = applyEdits(source,modify(source,["mcpServers",name],value,{
        formattingOptions:{insertSpaces:true,tabSize:2,eol:"\n"},
      }));
    }
    if (!isDeepStrictEqual(existing(output,codex),value)) return conflict;
    replace(file,raw,output);
    return value ? {file,status:"connected",project,notes} : {file,status:"ready"};
  } catch { return {file,status:"unavailable"}; }
}
