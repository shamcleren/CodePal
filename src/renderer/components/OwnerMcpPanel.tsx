import { useEffect, useState } from "react";
import { mcpClients, type McpClient, type OwnerMcpState } from "../../shared/ownerMcp";
import { useI18n } from "../i18n";

const names = {codex:"Codex",claude:"Claude Code",cursor:"Cursor"};
export function OwnerMcpPanel({projects,selected,onChange}:{
  projects:Map<string,string>; selected:string; onChange:()=>void;
}) {
  const {locale} = useI18n();
  const l = (zh:string,en:string) => locale==="zh-CN" ? zh : en;
  const [project,setProject] = useState(selected && projects.has(selected) ? selected : "");
  const [notes,setNotes] = useState(false);
  const [states,setStates] = useState<Partial<Record<McpClient,OwnerMcpState>>>({});
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  useEffect(()=>{
    let active = true;
    for (const client of mcpClients) {
      void window.codepal.ownerMcp({action:"status",client,project:"",notes:false})
        .then(value=>{if (active) setStates(s=>({...s,[client]:value}));})
        .catch(()=>{if (active) setStates(s=>({...s,[client]:{status:"unavailable",file:""}}));});
    }
    return ()=>{active=false;};
  },[]);
  const error = l("请检查配置文件、权限及应用路径。","Check the config, permissions and app path.");
  async function apply(client:McpClient,action:"connect"|"disconnect"|"copy") {
    setBusy(true); setMessage("");
    try {
      const result = await window.codepal.ownerMcp({client,action,project,notes});
      if (action==="copy") {
        if (!result.snippet) throw new Error();
        await window.codepal.writeClipboardText(result.snippet);
        setMessage(l("已复制 stdio JSON 配置，请在客户端中添加。","Copied stdio JSON for manual setup."));
        return;
      }
      setStates(s=>({...s,[client]:result}));
      if (result.status==="connected" || result.status==="ready") {
        onChange();
        setMessage(names[client]+l(" 配置已更新。请重启客户端或重新加载 MCP，已运行的服务需重启后才会应用更改。",
          " config updated. Restart the client or reload MCP to apply changes to running servers."));
      }
    } catch { setMessage(error); }
    finally { setBusy(false); }
  }
  const options = [...projects].filter(([key])=>key.startsWith("/") && key!=="/");
  return <section className="display-panel__subsection-block owner-mcp">
    <div className="display-panel__title">{l("让 Agent 查询 CodePal","Connect agents to CodePal")} · MCP</div>
    <div className="display-panel__subtitle">{l("只读查询管理建议、派工前检查、事项交接和验收证据。不会替你派工或审批。",
      "Read-only decisions, preflight checks, handoffs and evidence. No dispatch or approvals.")}</div>
    <select aria-label={l("授权项目","Project to share")} disabled={busy} value={project}
      onChange={e=>{setProject(e.target.value);setMessage("");setNotes(false);}}>
      <option value="">{options.length ? l("选择一个项目","Choose one project") : l("暂无项目，请先刷新驾驶舱","No projects. Refresh Dashboard first.")}</option>
      {options.map(([key,label])=><option key={key} value={key}>{label} · {key}</option>)}
    </select>
    <label><input type="checkbox" checked={notes} disabled={busy} onChange={e=>{setNotes(e.target.checked);setMessage("");}}/>
      {l("交接时附上最近事项更新和等待说明摘录","Include recent item and wait note excerpts in handoffs")}</label>
    <div className="display-panel__subtitle">{l("写入客户端用户配置。该客户端所有工作区都能查询上面选定项目的 Orca 事项，标题与结果可能传给模型。每个客户端只绑定一个项目。",
      "User-level config. All workspaces in that client can query the selected project’s Orca items. Titles and results may reach a model. One project per client.")}</div>
    {mcpClients.map(client=>{
      const state = states[client];
      const connected = state?.status==="connected";
      const same = connected && state.project===project && state.notes===notes;
      const blocked = state?.status==="unavailable" || state?.status==="conflict";
      return <div key={client} className="owner-mcp-row" data-client={client}>
        <div><b>{names[client]}</b>
          {connected && <span> · {l("已配置","Configured")}</span>}
          <small title={state?.file}>{state?.file.replace(/^.*\/(\.cursor\/mcp\.json|\.claude\.json|\.codex\/config\.toml)$/, "~/$1")}</small>
          {connected && <small>{state.project} · {state.notes ? l("含说明","With notes") : l("不含说明","No notes")}</small>}
          {blocked && <small role="alert">{state.status==="conflict" ? l("已有同名或修改过的配置，已保留。","Existing or edited entry preserved.") : error}</small>}
        </div>
        <div className="integration-card__actions">
          {connected && <button className="integration-panel__refresh integration-panel__refresh--secondary" disabled={busy}
            onClick={()=>void apply(client,"disconnect")}>{l("断开","Disconnect")}</button>}
          {!same && !blocked && <button className="integration-panel__refresh" disabled={!project || !state || busy}
            onClick={()=>void apply(client,"connect")}>{connected ? l("更新绑定","Update") : l("一键接入","Connect")}</button>}
        </div>
      </div>;
    })}
    <div className="integration-card__actions">
      <button className="integration-panel__refresh integration-panel__refresh--secondary" disabled={!project || busy}
        onClick={()=>void apply("codex","copy")}>{l("复制其他客户端配置","Copy config for other clients")}</button>
    </div>
    {message && <small role="status">{message}</small>}
    <details><summary>{l("接入后怎么用？","How do I use it?")}</summary>
      {l("可以问 Agent「用 codepal_decisions 找出优先事项，派工前用 codepal_preflight 查重，接手时用 codepal_handoff 查上轮进展，再用 codepal_evidence 核对退出码。没证据就标为未知。」",
        "Ask your agent to prioritize with codepal_decisions, check for duplicates with codepal_preflight, resume work with codepal_handoff and inspect exit codes with codepal_evidence. Mark missing evidence as unknown.")}
    </details>
  </section>;
}
