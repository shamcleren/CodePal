import { useEffect, useMemo, useState } from "react";
import {
  activeTime, blockers, byModel, inOwnerWindow, defaults, evaluateItem, hour, investment, ranges, rangeStart, sumTokens,
  type Investment, type Limits, type OwnerItem, type OwnerRange, type OwnerSnapshot, type Signal, type SortKey,
} from "../../shared/ownerDashboard";
import { productGroups, productSummary } from "../../shared/ownerProducts";
import { ownerAdvice, uniqueAdvice, type Advice, type AdviceGroup } from "../../shared/ownerAdvice";
import { displayCurrencyForLocale, formatMoney, USD_TO_CNY_RATE } from "../../shared/currency";
import { sessionProjectKey } from "../projectGroups";
import { useI18n } from "../i18n";
import { formatUsageTokens } from "../usageFormat";
import { WorkspaceDialog } from "./WorkspaceDialog";
import "./OwnerDashboard.css";

const filters = ["all", "advanced", "oscillating", "stalled", "attention", "decision"] as const;
type Filter = typeof filters[number];
const decisions = ["continue", "reduce", "change", "pause"] as const;
type Decision = { action: typeof decisions[number]; at: number };
const limitKey = "codepal.owner.limits.v1";
const decisionKey = "codepal.owner.decisions.v1";

function load<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try { return JSON.parse(window.localStorage.getItem(key) || "null") ?? fallback; }
  catch { return fallback; }
}

function useLabels() {
  const { locale, t } = useI18n();
  const zh = locale.startsWith("zh");
  const l = (cn: string, en: string) => zh ? cn : en;
  const states: Record<string, string> = {
    planned: l("计划中", "Planned"), working: l("进行中", "In progress"), waiting: l("等待", "Waiting"),
    needs_you: l("待拍板", "Needs you"), done: l("已完成", "Done"), canceled: l("已取消", "Canceled"),
    completed: l("执行完成", "Completed"), failed: l("失败", "Failed"), stopped: l("已停止", "Stopped"),
    dispatched: l("执行中", "Running"), circuit_broken: l("熔断", "Circuit open"),
  };
  const labels: Record<Filter, string> = {
    all: l("全部事项", "All items"), advanced: l("正向推进", "Advanced"), oscillating: l("反复震荡", "Oscillating"),
    stalled: l("长期滞留", "Stalled"), attention: l("异常信号", "At risk"), decision: l("待拍板", "Needs you"),
  };
  const sortNames: Record<SortKey, string> = {
    tokens: "Token", active: l("有效运行", "Active time"), elapsed: l("派工用时", "Dispatch time"), wall: l("墙钟跨度", "Wall time"),
    dispatches: l("派工", "Dispatches"), retries: l("重试", "Retries"), failures: l("失败", "Failures"),
    heat: l("缺数热度", "Usage gap heat"), cost: l("预估费用", "Est. cost"),
  };
  const signal: Record<Signal, string> = {
    dispatches: l("累计派工", "Dispatches"), failures: l("连续失败", "Failure streak"),
    tokens: l("累计 Token", "Total tokens"), hours: l("累计执行 (h)", "Run hours"),
    spike: l("小时增幅倍数", "Hourly multiple"), stagnant: l("无推进 (h)", "No progress (h)"), cycles: l("往返次数", "Cycles"),
  };
  const alert = (key: Signal, spike: string) => {
    if (key === "spike") return (spike === "both" ? "Token + " + sortNames.active : spike === "active" ? sortNames.active : "Token") + l("飙升", " spike");
    return signal[key];
  };
  const runtime = (m: Investment) => m.timed ? duration(m.active) + (m.timed < m.executions ? "*" : "") : m.executions ? l("未采集", "Missing") : "—";
  const actions = { continue: l("继续", "Continue"), reduce: l("砍范围", "Cut scope"),
    change: l("换方案", "Change approach"), pause: l("止损暂停", "Pause") };
  const stamp = (at: number) => new Date(at).toLocaleString(locale, {
    month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
  });
  const project = (name: string) => name.split("/").at(-1) || l("未归属", "Unassigned");
  const missing = l("未采集", "Missing");
  const tokens = (n: number) => formatUsageTokens(n, locale);
  const currency = displayCurrencyForLocale(locale);
  const money = (n: number) => n > 0 ? formatMoney(n, locale) : "—";
  return { l, alert, runtime, title: t("nav.owner"), states, labels, sortNames, signal, actions, stamp, project, missing, tokens, money, currency };
}

function duration(ms: number) {
  return ms >= hour ? (ms / hour).toFixed(1) + "h" : ms >= 60_000 ? Math.floor(ms / 60_000) + "m" : Math.max(0, Math.floor(ms / 1000)) + "s";
}

function ProductComparison({items,from,now,limits,open}:{
  items:OwnerItem[]; from:number; now:number; limits:Limits; open:(key:string)=>void;
}) {
  const {l,tokens,runtime,money,missing,project,currency} = useLabels();
  const [sort,setSort] = useState<"tokens"|"completed"|"needsYou">("tokens");
  const [expanded,setExpanded] = useState(false);
  const groups = useMemo(()=>productGroups(items),[items]);
  const products = useMemo(()=>!expanded ? [] : groups.map(group=>({
    ...group,...productSummary(group.items,from,now,limits),
  })),[groups,expanded,from,now,limits]);
  if (!groups.length) return null;
  const value = (p:typeof products[number])=> sort==="tokens" ? p.metrics.tokens :
    sort==="completed" ? p.progress.completed : p.risk.needsYou;
  const ordered = [...products].sort((a,b)=>value(b)-value(a) || b.metrics.tokens-a.metrics.tokens);
  const excluded = items.length-groups.reduce((n,p)=>n+p.items.length,0);
  const measured = products.reduce((n,p)=>n+p.metrics.tokens,0);
  const headings = [l("产品 / 工作区","Product / workspace"),"Token / "+currency,l("运行 / 派工","Active / sent"),
    l("推进 / 完成","Advanced / done"),l("完成周期中位数","Median lead time"),l("待拍板 / 滞留","Needs you / stalled"),
    l("震荡 / 关闭后投入","Oscillating / post-close")];
  return <details className="owner-products" onToggle={event=>setExpanded(event.currentTarget.open)}>
    <summary>{l("跨产品对比","Compare products")} · {groups.length}
      <small>{l("投入、交付周期与风险","Spend, lead time and risk")}</small>
    </summary>
    <div className="owner-line">
      <span>{l("排序","Sort")}</span>
      {(["tokens","completed","needsYou"] as const).map((field,index)=>
        <button key={field} aria-pressed={sort===field} onClick={()=>setSort(field)}>
          {["Token",l("已完成","Completed"),l("待拍板","Needs you")][index]} ↓
        </button>)}
    </div>
    <div className="owner-product-table">
      <table>
        <thead><tr>{headings.map(label=><th key={label}>{label}</th>)}</tr></thead>
        <tbody>{ordered.map(({key,name,paths,metrics:m,progress,risk})=>
          <tr key={key}>
            <td data-label={headings[0]}>{paths.length===1 ? <button title={paths[0]} onClick={()=>open(paths[0])}>{name}</button>
              : <details><summary>{name} · {paths.length}</summary>{paths.map(p=>
                <button title={p} key={p} onClick={()=>open(p)}>{project(p)}</button>)}</details>}</td>
            <td data-label={headings[1]}>{m.covered ? tokens(m.tokens)+(m.covered<m.executions?"*":"") : m.executions ? missing : "—"}
              {measured>0 && m.covered>0 && <small>{l("占已采集","Measured share")} {(100*m.tokens/measured).toFixed(1)}%</small>}
              <small>{m.unpriced && !m.cost ? missing : money(m.cost)}{m.covered && (m.unpriced || m.covered<m.executions) ? "*" : ""}</small></td>
            <td data-label={headings[2]}>{runtime(m)}<small>{m.dispatches}</small></td>
            <td data-label={headings[3]}>{progress.advanced} / {progress.completed}</td>
            <td data-label={headings[4]}>{progress.medianLeadMs===null ? "—" : duration(progress.medianLeadMs)}</td>
            <td data-label={headings[5]} className={risk.needsYou ? "owner-warning" : ""}>{risk.needsYou} / {risk.stalled}</td>
            <td data-label={headings[6]}>{risk.oscillating} / {risk.afterClosure}</td>
          </tr>)}</tbody>
      </table>
    </div>
    <small>{l("同一 Orca 仓库下的工作区合并统计。完成周期按所选时段内完成的事项从创建到关闭计算。风险按事项数统计，待拍板与滞留取当前状态。* 表示数据不全。",
      "Workspaces in one Orca repository are grouped. Lead time runs from creation to closure for items completed in range. Risks count items. Decisions and stalls use current status. * Partial data.")}
      {excluded>0 && l(` 未计入 ${excluded} 项归属不明的事项。`,` ${excluded} items without a unique workspace excluded.`)}</small>
  </details>;
}

function ModelTable({ metrics }: { metrics: Investment }) {
  const { l, missing, money, currency } = useLabels();
  return <div className="owner-models">
    <div>{l("有用量记录的执行", "Runs with usage")} {metrics.covered} / {metrics.executions}
      {metrics.covered < metrics.executions && <> · {missing} {metrics.executions - metrics.covered} · {l("热度", "Heat")} {metrics.heat.toFixed(1)}</>}
      {metrics.unpriced && <> · {l("部分或全部模型未定价", "Some models are unpriced")}</>}
    </div>
    {metrics.models.length > 0 && <table><thead><tr>
      <th>{l("模型", "Model")}</th><th>Input</th><th>Output</th><th>{l("缓存读", "Cache read")}</th>
      <th>{l("缓存写", "Cache write")}</th><th>{l("估算", "Est.")} · {currency}</th>
    </tr></thead><tbody>{metrics.models.map(u => <tr key={u.model}><td>{u.model || missing}</td>
      {[u.input, u.output, u.read, u.write].map((n,i) => <td key={i}>{n.toLocaleString()}</td>)}<td>{money(u.cost)}{u.unpriced && "*"}</td>
    </tr>)}</tbody></table>}
  </div>;
}

function DecisionPanel({ advice, open, choices }: {
  advice: Advice[]; open: (item: OwnerItem, group?: AdviceGroup) => void; choices: Record<string, Decision>;
}) {
  const { l, actions, project } = useLabels();
  const [group, setGroup] = useState<AdviceGroup>();
  const [more, setMore] = useState(false);
  const groups: Record<AdviceGroup, string> = {
    pending:l("待拍板","Needs you"), stuck:l("复盘投入","Review effort"),
    shared:l("协调依赖","Dependencies"), continued:l("关闭后投入","After closure"),
  };
  const priority = {now:l("先处理","Act first"),check:l("建议核对","Check"),info:l("仅供参考","FYI")};
  const ordered = uniqueAdvice(advice);
  const list = group ? advice.filter(a => a.group === group) : ordered;
  const urgent = ordered.filter(a => a.priority === "now").length;
  return <section className="owner-decisions" aria-label={l("管理决策", "Decisions")}>
    <div className="owner-decisions-heading">
      <h3>{l("管理决策","Decisions")}</h3>
      {ordered.length > 0 && <span>{urgent ? l(`先处理 ${urgent} 项`,`${urgent} to address first`)
        : l("暂无紧急提醒", "No urgent alerts")}</span>}
      <small>{l("按本地记录判断 · 不会自动派工或暂停","Local rules · No automatic dispatch or pause")}</small>
    </div>
    <div className="owner-line owner-queues">
      <button aria-pressed={!group} onClick={() => {setGroup(undefined); setMore(false);}}>
        {l("按优先级","By priority")} <strong>{ordered.length}</strong>
      </button>
      {(Object.keys(groups) as AdviceGroup[]).map(key => {
        const count = advice.filter(a => a.group === key).length;
        return <button key={key} data-queue={key} disabled={!count} aria-pressed={group === key}
          onClick={() => {setGroup(group === key ? undefined : key); setMore(false);}}>
          {groups[key]} <strong>{count}</strong>
        </button>;
      })}
    </div>
    <div className="owner-decision-list" data-list={group ?? "priority"}>
      {list.slice(0,more ? undefined : 3).map(a => <div key={a.item.id}>
        <button className="owner-suggestion" onClick={() => open(a.item,a.group)}>
          <span className="owner-priority" data-priority={a.priority}>{priority[a.priority]}</span>
          <span className="owner-evidence">
            <b title={a.item.title}>#{a.item.number} {a.item.title.replace(/^(?:\[[^\]]+\]\s*)+/, "") || a.item.title}</b>
            <small>{project(a.item.project)} · {a.fact}</small>
            {a.group === "stuck" && a.item.state === "waiting" && a.item.latestNote &&
              <small className="owner-quote" title={a.item.latestNote.text}>{l("事项原文","Item update")} · {a.item.latestNote.text}</small>}
            {a.group === "pending" && a.item.question && <small className="owner-quote">{a.item.question}</small>}
          </span>
          <span className="owner-action">{a.action} ›
            {choices[a.item.id] && <small>{l("本机记录","Recorded here")} · {actions[choices[a.item.id].action]}</small>}
          </span>
        </button>
        {a.group === "shared" && <LinkedItems advice={a} open={open} />}
      </div>)}
      {!list.length && <small>{l("当前范围的可用记录没有触发提醒。","No alerts in available records for this scope.")}</small>}
    </div>
    {list.length > 3 && <button className="owner-more" aria-expanded={more} onClick={() => setMore(!more)}>
      {more ? l("收起","Show less") : l(`查看其余 ${list.length-3} 项`,`Show ${list.length-3} more`)}
    </button>}
  </section>;
}

function LinkedItems({advice,open}:{advice:Advice;open:(item:OwnerItem)=>void}) {
  const { l } = useLabels();
  return <>{([advice.blocked,advice.hints]).map((items,i) => items?.length ? <div className="owner-line owner-dependents" key={i}>
    <small>{i ? l("仅提及","Mentions") : l("确认依赖","Confirmed")}</small>
    {items.map(item => <button key={item.id} title={item.title} onClick={() => open(item)}>#{item.number}</button>)}
  </div> : null)}</>;
}

function AdviceDetails({advice, item, open}:{advice:Advice[];item:OwnerItem;open:(item:OwnerItem)=>void}) {
  const { l, stamp } = useLabels();
  if (!advice.length) return null;
  return <section className="owner-guidance">
    {advice.map(a => <div key={a.group}>
      <strong>{a.action}</strong>
      <small>{a.fact}</small>
      <div>{a.guide}</div>
      <LinkedItems advice={a} open={open}/>
    </div>)}
    {item.latestNote && <div className="owner-note">
      <small>{l("事项原文","Item update")} · {stamp(item.latestNote.at)}</small>
      {item.latestNote.text}
    </div>}
  </section>;
}

function closureLabel(m: Investment, l: ReturnType<typeof useLabels>["l"], tokens: (n: number) => string) {
  return [m.dispatches > 0 && m.dispatches + l(" 次新派工", " new dispatches"),
    m.active > 0 && duration(m.active), m.tokens > 0 && tokens(m.tokens) + " Token"].filter(Boolean).join(" · ");
}

type InspectItem = (item: OwnerItem, view: "sessions" | "review") => void;

function ItemDetails({ advice, item, snapshot, limits, decision, decide, open, dismiss, inspect }: {
  advice: Advice[];
  inspect: InspectItem;
  item: OwnerItem; snapshot: OwnerSnapshot; limits: Limits; decision?: Decision;
  decide: (action?: Decision["action"]) => void; open: (item: OwnerItem) => void; dismiss: () => void;
}) {
  const { l, project, stamp, states, actions, missing, tokens, money, alert, runtime } = useLabels();
  const { now } = snapshot;
  const { lifetime: m, signals, streak, cycles, spike, continued, afterClose } = evaluateItem(item, 0, now, limits);
  const [view, setView] = useState<"changes" | "runs">(continued || signals.includes("failures") ? "runs" : "changes");
  const upstream = blockers([item], snapshot.items);
  const followUps = item.closed === null ? [] : item.runs.filter(r => r.start >= item.closed! && r.taskTitle);
  return <WorkspaceDialog label={item.title} className="owner owner-detail" onDismiss={dismiss}>
    <header><span>#{item.number} · {project(item.project)} · {states[item.state]}</span>
      <button onClick={dismiss}>{l("关闭", "Close")} ×</button></header>
    <h2>{item.title}</h2>
    {item.question && <div className="owner-question">{item.question}</div>}
    <AdviceDetails advice={advice} item={item} open={open}/>
    {item.runs.some(run => run.sessionId) && <div className="owner-line owner-links">
      <button type="button" onClick={() => inspect(item,"sessions")}>{l("关联会话", "Linked sessions")} ↗</button>
      <button type="button" onClick={() => inspect(item,"review")}>{l("会话回顾", "Session review")} ↗</button>
    </div>}
    {continued && afterClose && <p className="owner-warning">
      {stamp(item.closed!)} {l("关闭后", "after closure")} · {closureLabel(afterClose,l,tokens)}
    </p>}
    {continued && followUps.length > 0 && <details className="owner-chain owner-followups" open>
      <summary>{l("关闭后派工 · 全周期","Dispatched after closure · Lifetime")}</summary>
      {followUps.map(run => <div key={run.id}><small>{stamp(run.start)}</small> · {run.taskTitle}</div>)}
    </details>}
    <p>{l("全周期", "Lifetime")} · {l("有效运行", "Active")} {runtime(m)} · {l("派工用时", "Dispatch time")} {duration(m.elapsed)} · {l("跨度", "Span")} {duration(m.wall)}
      {" · "}{m.covered ? tokens(m.tokens) + " Token" : missing} · {money(m.cost)} · {l("重试", "Retries")} {m.retries}
      {" · "}{l("失败", "Failures")} {m.failures} · {l("连续失败", "Streak")} {streak} · {l("往返", "Cycles")} {cycles}</p>
    {signals.length > 0 && <p className="owner-warning">{signals.map(k => alert(k,spike) + " ≥ " + limits[k]).join(" · ")}</p>}
    {upstream.map(g => <button key={g.upstream.id} onClick={() => open(g.upstream)}>
      {g.hints.length ? l("可能依赖", "Possible dependency") : l("依赖", "Depends on")} #{g.upstream.number} · {g.upstream.title}</button>)}
    <ModelTable metrics={m} />
    <section className="owner-choice">
      <strong>{l("记录决策", "Record decision")}</strong> · {l("仅保存在本机，不会通知或控制 Agent", "Local only. Does not notify or control agents.")}
      <div className="owner-line">{decisions.map(a => <button key={a} aria-pressed={decision?.action === a} onClick={() => decide(a)}>{actions[a]}</button>)}
        {decision && <><span>{stamp(decision.at)}</span><button onClick={() => decide()}>{l("撤销", "Clear")}</button></>}</div>
    </section>
    <div className="owner-line">
      <button aria-pressed={view === "changes"} onClick={() => setView("changes")}>{l("状态时间轴", "Timeline")} · {item.changes.length}</button>
      <button aria-pressed={view === "runs"} onClick={() => setView("runs")}>{l("执行记录", "Executions")} · {item.runs.length}</button>
    </div>
    {view === "runs" && <small>{l("执行完成只表示进程结束，验收结果请查看会话回顾。","Run completion does not verify acceptance. Check the session review.")}</small>}
    {view === "changes" ? <ol>{item.changes.map((c,i) => <li key={i}>
      <strong>{states[c.state] || c.state}</strong> · {stamp(c.at)} · {duration((item.changes[i+1]?.at ?? item.closed ?? now) - c.at)}
      {c.note && <p>{c.note}</p>}
    </li>)}</ol> : <ol>{item.runs.map(run => {
      const models = byModel(run.usage);
      return <li key={run.id}>
        <strong>{run.agent} · {run.model || models[0]?.model || missing} {run.effort}</strong> · {states[run.exit] || run.exit}
        {item.closed !== null && run.start >= item.closed && <span className="owner-warning"> · {l("关闭后派工", "Dispatched after closure")}</span>}
        {run.retry && <> · {l("重试", "Retry")}</>} · {run.id}
        {run.taskTitle && <div>{run.taskTitle}</div>}
        <p>{stamp(run.start)} → {run.end ? stamp(run.end) : l("至今", "Now")} · {duration((run.end ?? now)-run.start)}
          {" · "}{l("有效运行", "Active")} {run.turns.length ? duration(activeTime(run,0,now)) : missing}</p>
        {models.length ? models.map(u => <p key={u.model}>{u.model} · {sumTokens(u).toLocaleString()} Token · {money(u.cost)}</p>) : missing}
        {run.ambiguous && <p>{l("重叠时段用量已剔除", "Overlapping usage excluded")}</p>}
        {run.note && <p>{run.note}</p>}
      </li>;
    })}</ol>}
    {!(view === "changes" ? item.changes : item.runs).length && <p>{l("暂无记录", "No records")}</p>}
  </WorkspaceDialog>;
}

export function OwnerDashboard({ snapshot, setSnapshot, scope, changeProject, linkedId, inspect, navigate }: {
  snapshot?: OwnerSnapshot;
  setSnapshot: (data?: OwnerSnapshot) => void;
  scope: string;
  changeProject: (key: string) => void;
  linkedId?: string;
  inspect: InspectItem;
  navigate: (view: "sessions" | "review") => void;
}) {
  const { l, runtime, alert, title, labels, stamp, sortNames, signal, project, states, missing, tokens, money, currency, actions } = useLabels();
  const { locale } = useI18n();
  const [failed, setFailed] = useState(false);
  const [sequence, setSequence] = useState(0);
  const [range, setRange] = useState<OwnerRange>("24h");
  const [filter, setFilter] = useState<Filter>("all");
  const [grouped, setGrouped] = useState(false);
  const [sort, setSort] = useState<SortKey>("tokens");
  const [selected, setSelected] = useState<OwnerItem>();
  const [focusGroup, setFocusGroup] = useState<AdviceGroup>();
  const [limits, setLimits] = useState<Limits>(() => ({ ...defaults, ...load(limitKey, {}) }));
  const [choices, setChoices] = useState<Record<string, Decision>>(() => load(decisionKey, {}));
  const [search, setSearch] = useState("");
  const [count, setCount] = useState(30);
  const [settings, setSettings] = useState(false);
  useEffect(() => {
    let active = true;
    window.codepal.getOwnerDashboard().then(s => { if (active) { setSnapshot(s); setFailed(false); } },
      () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [sequence, setSnapshot]);

  const { now, items } = snapshot ?? { now: 0, items: [] };
  const from = rangeStart(range, now);
  const rows = useMemo(() => items.filter(i => (!scope || sessionProjectKey(i.project) === scope) && (!linkedId || i.id === linkedId)
    && inOwnerWindow(i,from,now))
    .map(item => evaluateItem(item, from, now, limits)), [items, scope, linkedId, from, now, limits]);
  const advice = useMemo(() => ownerAdvice(rows,items,now,locale), [rows,items,now,locale]);
  const selectedAdvice = advice.filter(a => a.item.id === selected?.id)
    .sort((a,b) => Number(b.group === focusGroup) - Number(a.group === focusGroup));
  const matches = (r: typeof rows[number], f: Filter) => f === "all" || (f === "attention" ? r.continued || r.signals.length > 0 : r[f]);
  const visible = rows.filter(r => matches(r, filter) && ("#" + r.item.number + " " + r.item.title).toLowerCase().includes(search.trim().toLowerCase()));
  const filtered = visible.map(r => r.item);
  const total = investment(filtered, from, now, limits);
  const chains = blockers(filtered, items);
  const ranking = grouped ? [...new Set(filtered.map(i => i.project))].map(key => {
    const group = filtered.filter(i => i.project === key);
    return { key, name: project(key), metrics: investment(group, from, now, limits), size: group.length, row: null };
  }) : visible.map(row => ({ key: row.item.id, name: row.item.title, metrics: row.metrics, size: 1, row }));
  ranking.sort((a,b) => b.metrics[sort] - a.metrics[sort]);
  const warnings = {
    items: l("未能读取本机 Orca 事项库。请检查是否已安装 Orca、文件权限和版本。", "Local Orca items unavailable. Check installation, access and version."),
    dispatch: l("派工库不可用，执行统计缺失", "Dispatch database unavailable. Execution metrics missing."),
    sessions: l("会话映射不可用", "Session mapping unavailable"),
    usage: l("CodePal 用量库不可用", "CodePal usage unavailable"),
    ambiguous: l("已排除归属不明的重叠用量", "Ambiguous overlapping usage excluded"),
  };
  const rangeNames = { today: l("今日", "Today"), "24h": "24h", "7d": "7d", all: l("全周期", "All time") };
  const switchScope = (key: string) => { changeProject(sessionProjectKey(key)); setGrouped(false); setCount(30); };
  const spend = (m: Investment) => m.covered ? tokens(m.tokens) + (m.covered < m.executions ? "*" : "") : m.executions ? missing : "—";
  return <section className="owner owner-page">
    <header className="workspace-page-heading">
      <div><h2>{title}</h2><small>Orca · {snapshot ? stamp(now) : failed ? l("读取失败", "Read failed") : l("正在读取…", "Loading…")}</small></div>
      <div className="owner-line">
        {snapshot && items.length > 0 && <div className="owner-line owner-ranges">
          {ranges.map(k => <button key={k} aria-pressed={range === k} onClick={() => setRange(k)}>{rangeNames[k]}</button>)}
        </div>}
        <button onClick={() => setSettings(!settings)} aria-pressed={settings}>{l("阈值与口径", "Rules & limits")}</button>
        <button disabled={!snapshot && !failed} onClick={() => { setFailed(false); setSnapshot(undefined); setSequence(sequence + 1); }}>{l("刷新", "Refresh")}</button>
      </div>
    </header>
    {settings && <form className="owner-settings" onSubmit={e => {
      e.preventDefault();
      const data = new FormData(e.currentTarget);
      const next = { ...limits, premium: String(data.get("premium")) };
      for (const key of Object.keys(signal) as Signal[]) next[key] = Number(data.get(key));
      localStorage.setItem(limitKey, JSON.stringify(next));
      setLimits(next);
      setSettings(false);
    }}>
      <div className="owner-line">{(Object.keys(signal) as Signal[]).map(key => <label key={key}>{signal[key]}
        <input required type="number" min={key === "spike" ? 2 : 1} name={key} defaultValue={limits[key]} /></label>)}
        <label>{l("高配模型关键词", "Premium model keywords")}<input name="premium" defaultValue={limits.premium} /></label>
        <button>{l("保存", "Save")}</button>
      </div>
      <p>{l("推进仅计首次从计划转执行或完成。震荡计执行→等待或失败→恢复。滞留按当前状态停留，异常按未关闭事项累计值，往返按所选时段。", "Advancement counts first planned start or completion. Cycles count returns from waiting or failure. Stalls use current dwell. Risk uses lifetime totals for open items, cycles use the selected range.")}</p>
      <p>{l("有效运行为派工内的 Agent 轮次时长（单次派工内去重，并行派工累加），派工用时含轮间等待，跨度从创建到关闭或当前，均裁剪到窗口。派工与重试按开始，失败按退出。高配占已知模型派工，按逗号分隔关键词匹配。", "Active time merges turns per dispatch and sums parallel runs. Dispatch time includes gaps. Span covers creation to closure or now. Both are clipped. Starts count dispatches and explicit retries, exits count failures. Premium share uses known models matching comma-separated keywords.")}</p>
      <p>{l("关闭后投入按窗口内关闭后的派工、有效运行或用量判定。高投入指未关闭事项的累计派工、时长或 Token 达到阈值，且无推进超时或反复震荡。共同阻塞需至少两项确认依赖或在等待说明中提及，提及仅作线索。",
        "After closure counts new dispatches, active time or usage following closure in the window. High spend requires a lifetime dispatch, time or token limit plus stagnation or repeated cycles. Shared blockers include at least two dependents or unverified mentions.")}</p>
      <p>{l("飙升比较最近一小时与前一小时，基数须大于零，本小时至少达到对应累计阈值的 1/24。", "Spikes compare the last hour to the prior hour, with a positive baseline and at least 1/24 of the corresponding total limit.")}</p>
      <p>{l(`仅统计本地 Orca 事项关联的执行。费用按历史价估算，以固定汇率 1 美元兑 ${USD_TO_CNY_RATE} 元人民币显示。* 表示用量、时长或价格不全。缺数热度 = 缺用量且有模型的派工次数 × 平均加权分钟（高配 ×2，其他 ×1），不计为 Token。`, "Only linked Orca work is included. USD estimates use historical pricing. * marks partial usage, time or pricing. Heat = missing-usage runs with known models × average weighted minutes (premium ×2, others ×1). It is separate from tokens.")}</p>
    </form>}
    {snapshot?.warnings.map(w => <p key={w} className="owner-warning">{warnings[w]}</p>)}
    {snapshot && items.length > 0 && <>
      {!scope && !linkedId && <ProductComparison items={items} from={from} now={now} limits={limits}
        open={key=>{setFilter("all");setSearch("");switchScope(key);}} />}
      <DecisionPanel key={JSON.stringify([scope,linkedId,range,limits])} advice={advice} open={(item,group) => {setFocusGroup(group); setSelected(item);}} choices={choices} />
      <div className="owner-stats">{filters.map(f => <button key={f} data-filter={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
        {labels[f]}<strong>{rows.filter(r => matches(r,f)).length}</strong>
      </button>)}</div>
      {chains.length > 0 && <details className="owner-chain"><summary>{l("上游阻塞与线索", "Upstream blockers & hints")} · {chains.length}
        <span> #{chains[0].upstream.number} · {l("确认依赖","Confirmed")} {chains[0].blocked.length} · {l("仅提及","Mentions")} {chains[0].hints.length}</span></summary>
        {chains.map(g => <div className="owner-line" key={g.upstream.id}>
          <button onClick={() => setSelected(g.upstream)}>#{g.upstream.number} {g.upstream.title}</button> →
          {g.blocked.map(i => <button key={i.id} onClick={() => setSelected(i)}>#{i.number}</button>)}
          {!!g.hints.length && l("等待说明提及，待核实", "Mentioned in wait note, unverified")}
          {g.hints.map(i => <button key={i.id} onClick={() => setSelected(i)}>#{i.number}</button>)}
        </div>)}
      </details>}
      <div className="owner-line owner-toolbar">
        <button aria-pressed={!grouped} onClick={() => setGrouped(false)}>{l("事项", "Items")}</button>
        <button aria-pressed={grouped} onClick={() => setGrouped(true)}>{l("项目", "Projects")}</button>
        <input placeholder={l("搜索标题或 #编号", "Title or #ID")} aria-label={l("搜索事项", "Find item")} value={search} onChange={e => setSearch(e.target.value)} />
        <select aria-label={l("排序", "Sort")} value={sort} onChange={e => setSort(e.target.value as SortKey)}>
          {Object.entries(sortNames).map(([k,v]) => <option key={k} value={k}>{v} ↓</option>)}
        </select>
      </div>
      <details className="owner-overview"><summary>{filtered.length} {l("项", "items")} · {spend(total)} Token · {money(total.cost)} · {runtime(total)} · {l("模型明细", "Model breakdown")}</summary>
        <ModelTable metrics={total} /></details>
      <div className="owner-grid owner-head"><span>{grouped ? l("项目", "Project") : l("事项 / 当前状态", "Item / status")}</span>
        <span>Token / {currency}</span><span>{sort === "elapsed" ? l("派工用时 / 跨度", "Elapsed / span") : l("运行 / 跨度", "Active / span")}</span><span>{l("派工 / 重试 / 失败", "Sent / retry / fail")}</span>
        <span>{l("高配 / 热度", "High / heat")}</span></div>
      {ranking.slice(0,count).map(({key, name, metrics: m, row, size}) => {
        const item = row?.item;
        const choice = item && choices[item.id];
        return <button key={key} className="owner-grid owner-row" onClick={() => item ? setSelected(item) : switchScope(key)}>
          <span><b title={item ? name : key}>{item && "#" + item.number + " "}{name}</b>
            <small>{item && row ? <>{project(item.project)} · <em data-state={item.state}>{states[item.state]}</em>
              {" · "}{item.closed ? stamp(item.closed) : duration(now-row.since)}
              {row.continued && <span className="owner-warning"> · {l("关闭后仍有投入","After closure")}</span>}
              {row.signals.length > 0 && <span className="owner-warning"> · {row.signals.map(s => alert(s,row.spike)).join(" / ")}</span>}
              {choice && <> · {actions[choice.action]}</>}</> : size + l(" 项", " items")}</small>
            <i style={{width: (100 * m[sort] / (ranking[0].metrics[sort] || 1)) + "%"}} />
          </span>
          <span title={m.tokens.toLocaleString()}>{spend(m)}<small>{money(m.cost)}{m.unpriced && "*"}</small></span>
          <span title={sortNames.elapsed + " " + duration(m.elapsed)}>{sort === "elapsed" ? duration(m.elapsed) : runtime(m)}<small>{duration(m.wall)}</small></span>
          <span>{m.dispatches} / {m.retries} / {m.failures}<small>{l("有用量", "Usage")} {m.covered}/{m.executions}</small></span>
          <span>{m.known ? Math.round(m.high / m.known * 100) + "%" : "—"}<small>{m.heat ? m.heat.toFixed(1) : "—"}</small></span>
        </button>;
      })}
      {!ranking.length && <p>{l("当前筛选没有匹配事项", "No matching items")}</p>}
      {ranking.length > count && <button onClick={() => setCount(count + 50)}>{l("显示更多", "Show more")} · {ranking.length - count}</button>}
      {selected && <ItemDetails advice={selectedAdvice} key={selected.id} item={selected} snapshot={snapshot} limits={limits} open={setSelected}
        inspect={(item,view) => { setFocusGroup(undefined); setSelected(undefined); setSearch(""); setFilter("all"); inspect(item, view); }} dismiss={() => {setSelected(undefined); setFocusGroup(undefined);}}
        decision={choices[selected.id]} decide={action => {
          const next = {...choices};
          if (action) next[selected.id] = {action, at: Date.now()};
          else delete next[selected.id];
          localStorage.setItem(decisionKey, JSON.stringify(next));
          setChoices(next);
        }} />}
    </>}
    {((snapshot && !items.length) || failed) && <div className="workspace-empty">
      <strong>{l("暂无可展示的 Orca 事项", "No Orca items available")}</strong>
      <p>{l("原生 Agent 的会话和工作回顾仍可查看。", "Your native sessions and work review are still available.")}</p>
      <div className="owner-line">
        <button onClick={() => navigate("sessions")}>{l("查看会话", "View sessions")}</button>
        <button onClick={() => navigate("review")}>{l("查看回顾", "View review")}</button>
      </div>
    </div>}
  </section>;
}
