import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { productGroups } from "../../shared/ownerProducts";
import type { OwnerItem } from "../../shared/ownerDashboard";

function preferenceFile(home:string,id:string) {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) throw new Error("Invalid bot id");
  return path.join(home,"Library","Application Support","CodePal","mcp-defaults",id+".json");
}

export function readPreference(home:string,id:string):string {
  const file = preferenceFile(home,id);
  const stat = fs.lstatSync(file,{throwIfNoEntry:false});
  if (!stat) return "";
  if (!stat.isFile() || stat.size>32768) throw new Error("Unsupported preference");
  const {project} = JSON.parse(fs.readFileSync(file,"utf8"));
  if (typeof project!=="string") throw new Error("Invalid project preference");
  return project;
}

export function setPreference(home:string,id:string,project:string) {
  if (typeof project!=="string" || project.length>4096 || /[\0\r\n]/.test(project)
    || (project && project!=="*" && (!path.isAbsolute(project) || path.resolve(project)!==project || project==="/"))) {
    throw new Error("Invalid preference");
  }
  const file = preferenceFile(home,id);
  readPreference(home,id);
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  const temp = file+"."+randomUUID();
  try {
    fs.writeFileSync(temp,JSON.stringify({project}),{flag:"wx",mode:0o600});
    fs.renameSync(temp,file);
  } finally { fs.rmSync(temp,{force:true}); }
}

// Existing v1.10 bot services launch in the local bot directory. Never read a
// bot.json from an arbitrary project, or interpret a directory name as a bot ID.
export function localBot(home:string,cwd:string) {
  const root = path.join(home,".orca","bots");
  if (path.dirname(cwd)!==root) return;
  try {
    const file = path.join(cwd,"bot.json");
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size>1024*1024 || fs.realpathSync(path.dirname(cwd))!==path.dirname(fs.realpathSync(cwd))) return;
    const {id,name} = JSON.parse(fs.readFileSync(file,"utf8"));
    if (typeof id==="string" && /^[a-zA-Z0-9_-]{1,100}$/.test(id)) return {id,name:typeof name==="string"?name:""};
  } catch { /* No reliable local identity. */ }
}

export function resolveContext(items:OwnerItem[],home:string,cwd:string,roots:string[],botId?:string) {
  const local = localBot(home,cwd);
  const id = botId || local?.id;
  if (id) {
    const preference = readPreference(home,id);
    if (preference) return {source:"bot_preference",paths:preference==="*" ? undefined : [preference]};
  }
  const projects = [...new Set(items.map(i=>i.project))].sort((a,b)=>b.length-a.length);
  const matches = (dir:string) => projects.find(p=>dir===p || dir.startsWith(p+"/"));
  const rootMatches = new Set(roots.map(matches).filter((p):p is string=>!!p));
  if (rootMatches.size===1) return {source:"workspace_root",paths:[...rootMatches]};
  const current = matches(cwd);
  if (current) return {source:"working_directory",paths:[current]};
  if (id) {
    const products = productGroups(items);
    const history = products.filter(p=>p.items.some(i=>i.ownerBotId===id && i.runs.length));
    if (history.length===1) return {source:"bot_dispatches",paths:history[0].paths};
    if (local?.id===id) {
      const name = local.name.toLowerCase();
      const candidates = (history.length ? history : products).filter(p=>{
        const label = p.name.toLowerCase();
        return name===label || name.startsWith(label+" ") || name.startsWith(label+"·");
      });
      if (candidates.length===1) return {source:"bot_name",paths:candidates[0].paths};
    }
  }
  return {source:"all",paths:undefined};
}
