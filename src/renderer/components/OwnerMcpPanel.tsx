import { useEffect, useState } from "react";
import { mcpClients, type McpClient, type OrcaBot, type OwnerMcpState } from "../../shared/ownerMcp";
import { useI18n } from "../i18n";

const names = {codex:"Codex",claude:"Claude Code",cursor:"Cursor",antigravity:"Antigravity"};
const primary = "integration-panel__refresh";
const secondary = primary+" integration-panel__refresh--secondary";
const unavailable:OwnerMcpState = {status:"unavailable",file:""};
type Target = McpClient | OrcaBot;

export function OwnerMcpPanel({onChange,projects}:{onChange:()=>void;projects:string[]}) {
  const {locale} = useI18n();
  const l = (zh:string,en:string) => locale==="zh-CN" ? zh : en;
  const [notes,setNotes] = useState(false);
  const [states,setStates] = useState<Record<string,OwnerMcpState>>({});
  const [bots,setBots] = useState<OrcaBot[] | null>();
  const [revision,refresh] = useState(0);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  const [alert,setAlert] = useState("");
  const error = l("操作失败，请刷新并检查应用路径和配置权限。","Refresh and check the app path and config permissions.");
  function status(key:string,state:OwnerMcpState) {
    setStates(s=>({...s,[key]:state}));
  }

  useEffect(()=>{
    let active = true;
    async function load() {
      const clients = mcpClients.map(async client=>{
        const value = await window.codepal.ownerMcp({action:"status",client,project:"",notes:false}).catch(()=>unavailable);
        if (active) status(client,value);
      });
      await Promise.all(clients);
      if (!active) return;
      const result = await window.codepal.orcaMcp({action:"list"});
      if (!active || !("bots" in result)) return;
      setBots(result.bots);
      const queue = [...result.bots];
      async function inspect() {
        while (active && queue.length) {
          const bot = queue.shift()!;
          const value = await window.codepal.orcaMcp({action:"status",botId:bot.id,notes:false}).catch(()=>unavailable);
          if (active) status(bot.id,"status" in value ? value : unavailable);
        }
      }
      await Promise.all([inspect(),inspect(),inspect()]);
    }
    void load().catch(()=>{if (active) setBots(null);});
    return ()=>{active=false;};
  },[revision]);

  function reload() {
    setBots(undefined); setStates({}); setMessage(""); setAlert(""); refresh(n=>n+1);
  }
  async function run(operation:()=>Promise<void>) {
    setBusy(true); setMessage(""); setAlert("");
    try { await operation(); }
    catch { setAlert(error); }
    finally { setBusy(false); }
  }
  function apply(target:Target,action:"connect"|"disconnect") {
    void run(async()=>{
      const result = typeof target==="string"
        ? await window.codepal.ownerMcp({client:target,action,project:"",notes})
        : await window.codepal.orcaMcp({botId:target.id,action,notes});
      if (!("status" in result)) throw new Error();
      const client = typeof target==="string";
      status(client ? target : target.id,result);
      if (result.status==="unavailable" || result.status==="conflict" || result.problem) return;
      if (client) {
        onChange();
        // A user-level change may also change what a bot inherits.
        setBots(undefined);
        refresh(n=>n+1);
      }
      const label = client ? names[target] : target.name;
      setMessage(label+l(" 配置已更新。"," configuration updated. ")+(client
        ? l("请重新加载 MCP 或重启客户端。","Reload MCP or restart the client.")
        : l("请新开 Bot 会话，检查工具列表。","Open a new bot chat to check its tools.")));
    });
  }
  function row(target:Target) {
    const client = typeof target==="string";
    const key = client ? target : target.id;
    const state = states[key];
    const connected = state?.status==="connected";
    const update = client && connected && (state.project || state.notes!==notes);
    return <div key={key} className="owner-mcp-row" data-client={client?target:"orca"}>
      <div>
        <b>{client ? names[target] : target.name}</b>
        {!client && <small className="owner-mcp-agent">{target.agent}</small>}
        {connected && <span> · {l("已配置","Configured")}</span>}
        {!state && <small>{l("正在检查…","Checking…")}</small>}
        {state?.status==="inherited" && <small>{l("已从客户端继承，请在客户端管理。","Inherited. Manage in the client.")}</small>}
        {connected && <small>{state.project || l("全部项目","All projects")} · {state.notes ? l("含说明","With notes") : l("不含说明","No notes")}</small>}
        {!client && (connected || state?.status==="inherited") && <label className="owner-mcp-default">
          {l("默认查看","Default view")}
          <select value={state.defaultProject ?? ""} disabled={busy}
            aria-label={target.name+l(" 默认项目"," default project")}
            onChange={event=>{
              const defaultProject = event.currentTarget.value;
              void run(async()=>{
                const result=await window.codepal.orcaMcp({action:"preference",botId:target.id,notes:false,defaultProject});
                if (!("status" in result) || result.defaultProject!==defaultProject) throw new Error();
                status(key,result);
                setMessage(l("已保存默认视图。下次查询生效，仍可指定其他项目。","Default saved for the next query. You can still ask about other projects."));
              });
            }}>
            <option value="">{l("自动识别","Automatic")}</option>
            <option value="*">{l("全部项目","All projects")}</option>
            {[...new Set([...projects,...(state.defaultProject?.startsWith("/")?[state.defaultProject]:[])])].map(p=>
              <option key={p} value={p}>{p.split("/").at(-1)} · {p}</option>)}
          </select>
        </label>}
        {client && state?.file && <small title={state.file}>{state.file.replace(/^.*\/(\.cursor\/mcp\.json|\.claude\.json|\.codex\/config\.toml|\.gemini\/config\/mcp_config\.json)$/, "~/$1")}</small>}
        {state?.status==="conflict" && <small role="alert">{l("已有同名或自定义配置，已保留。","Existing or edited entry preserved.")}</small>}
        {(state?.status==="unavailable" || state?.problem) && <small role="alert">{client ? error :
          l("请在 Orca 中检查 Bot 工具和权限，再刷新。","Check bot tools and permissions in Orca, then refresh.")}</small>}
      </div>
      <div className="integration-card__actions">
        {connected && <button className={secondary} disabled={busy}
          onClick={()=>apply(target,"disconnect")}>{l("断开","Disconnect")}</button>}
        {(state?.status==="ready" || update) && <button className={primary} disabled={busy}
          onClick={()=>apply(target,"connect")}>{state.project ? l("改为全部项目","Allow all projects")
            : connected ? l("更新配置","Update") : l("一键接入","Connect")}</button>}
      </div>
    </div>;
  }

  return <section className="display-panel__subsection-block owner-mcp">
    <div className="owner-mcp-heading">
      <div className="display-panel__title">{l("让 Agent 查询 CodePal","Connect agents to CodePal")} · MCP</div>
      <button className={secondary} disabled={busy} onClick={reload}>{l("刷新","Refresh")}</button>
    </div>
    <div className="display-panel__subtitle">{l(
      "默认识别当前项目，也可指定项目或问「对比各产品近 7 天投入和进展」。所有项目均可只读查询。标题和结果可能发送给模型。",
      "Detect the current project automatically or compare products over 7 days. All projects are readable. Titles and results may reach the model.")}</div>
    <label><input type="checkbox" checked={notes} disabled={busy} onChange={e=>setNotes(e.target.checked)}/>
      {l("接入时附上交接说明摘录","Include handoff excerpts when connecting")}</label>
    <div className="owner-mcp-heading"><b>{l("通用客户端","Clients")}</b>
      <small>{l("该客户端的所有工作区可用","Available to every workspace in the client")}</small></div>
    {mcpClients.map(row)}
    <div className="owner-mcp-heading"><b>Orca Bot</b>
      <small>{l("仅添加给所选 Bot","Added only to the selected bot")}</small></div>
    {bots===undefined ? <small>{l("正在查找本机 Bot…","Looking for local bots…")}</small>
      : bots===null ? <small>{l("未能连接 Orca，请启动或更新 Orca 后刷新。","Start or update Orca, then refresh.")}</small>
      : bots.length ? bots.map(row) : <small>{l("未找到本机 Bot。","No local bots found.")}</small>}
    <div className="integration-card__actions owner-mcp-actions">
      <button className={secondary} disabled={busy} onClick={()=>void run(async()=>{
        const ok = await window.codepal.testOwnerMcp();
        if (!ok) throw new Error();
        setMessage(l("本机服务正常，已发现 5 个只读工具。请在客户端确认是否已加载。",
          "Local server ready with 5 read-only tools. Check that the client has loaded them."));
      })}>{l("测试本机服务","Test local server")}</button>
      <button className={secondary} disabled={busy} onClick={()=>void run(async()=>{
        const result=await window.codepal.ownerMcp({action:"copy",client:"codex",project:"",notes});
        if (!result.snippet) throw new Error();
        await window.codepal.writeClipboardText(result.snippet);
        setMessage(l("已复制全部项目的 stdio JSON 配置。","Copied stdio JSON for all projects."));
      })}>{l("复制其他客户端配置","Copy config for other clients")}</button>
    </div>
    {message && <small role="status">{message}</small>}
    {alert && <small role="alert">{alert}</small>}
    <details><summary>{l("接入后怎么用？","How do I use it?")}</summary>
      {l("重新加载 MCP 或新开会话。请 Agent 用 codepal_compare 对比产品，codepal_decisions 查待决事项，codepal_preflight 查重，codepal_handoff 看进展，codepal_evidence 核对证据。修改 Bot 的摘录权限需断开后重新接入。",
        "Reload MCP or open a new chat. Ask for codepal_compare to compare products, codepal_decisions to prioritize work, codepal_preflight before dispatch, codepal_handoff for progress and codepal_evidence for checks. Reconnect a bot to change note access.")}
    </details>
  </section>;
}
