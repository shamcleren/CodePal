import { useEffect, useMemo, useState } from "react";
import {
  activeTime, blockers, byModel, decisionQueues, defaults, evaluateItem, hour, investment, ranges, rangeStart, sumTokens,
  type Investment, type ItemRow, type Limits, type OwnerItem, type OwnerRange, type OwnerSnapshot, type Signal, type SortKey,
} from "../../shared/ownerDashboard";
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

function DecisionPanel({ rows, all, open, choices }: {
  rows: ItemRow[]; all: OwnerItem[]; open: (item: OwnerItem) => void; choices: Record<string, Decision>;
}) {
  const { l, tokens, actions } = useLabels();
  const queues = useMemo(() => decisionQueues(rows, all), [rows, all]);
  const [expanded, setExpanded] = useState<string>();
  const groups: { key: string; title: string; entries: {
    item: OwnerItem; evidence: string; downstream?: OwnerItem[];
  }[] }[] = [
    { key: "pending", title: l("待拍板", "Needs you"), entries: queues.pending.map(r => ({
      item: r.item, evidence: r.item.question || r.item.changes.at(-1)?.note || l("等待人工答复", "Waiting for a response"),
    })) },
    { key: "continued", title: l("关闭后仍有投入", "After closure"), entries: queues.continued.map(r => ({
      item: r.item, evidence: closureLabel(r.afterClose!, l, tokens),
    })) },
    { key: "stuck", title: l("高投入无推进", "High spend, stalled"), entries: queues.stuck.map(r => ({
      item: r.item, evidence: [r.lifetime.tokens ? tokens(r.lifetime.tokens) + " Token" : l("用量未采集", "Usage missing"),
        r.lifetime.dispatches + l(" 次派工", " dispatches"), r.oscillating ? r.cycles + l(" 次往返", " cycles") : l("长期无推进", "No progress")].join(" · "),
    })) },
    { key: "shared", title: l("共同阻塞与线索", "Shared blockers & hints"), entries: queues.shared.map(g => ({
      item: g.upstream, evidence: [g.blocked.length && (g.blocked.length + l(" 项确认依赖", " confirmed")),
        g.hints.length && (g.hints.length + l(" 项提及，待核实", " unverified mentions"))].filter(Boolean).join(" · "),
      downstream: [...g.blocked, ...g.hints],
    })) },
  ];
  const active = groups.find(g => g.key === expanded);
  return <section className="owner-decisions" aria-label={l("管理决策", "Decisions")}>
    <div className="owner-decisions-heading"><h3>{l("管理决策", "Decisions")}</h3>
      <small>{l("按项目与时段筛选 · 点击查看依据", "Project & period · Select to inspect")}</small></div>
    <div className="owner-decision-grid">
      {groups.map(({key, title, entries}) => {
        const top = entries[0];
        return <button type="button" key={key} data-queue={key} disabled={!top} aria-expanded={expanded === key}
          onClick={() => setExpanded(expanded === key ? undefined : key)}>
          <span>{title}<strong>{entries.length}</strong></span>
          <small>{top ? "#" + top.item.number + " · " + top.evidence : l("暂无", "None")}</small>
        </button>;
      })}
    </div>
    {active && active.entries.length > 0 && <div className="owner-decision-list" data-list={active.key}>
      {active.entries.map(entry => <div key={entry.item.id}>
        <button type="button" onClick={() => open(entry.item)}>
          <b>#{entry.item.number} {entry.item.title}</b>
          <small>{entry.evidence}{choices[entry.item.id] && " · " + actions[choices[entry.item.id].action]}</small>
        </button>
        {entry.downstream?.map(i =>
          <button type="button" key={i.id} title={i.title} onClick={() => open(i)}>#{i.number}</button>)}
      </div>)}
    </div>}
  </section>;
}

function closureLabel(m: Investment, l: ReturnType<typeof useLabels>["l"], tokens: (n: number) => string) {
  return [m.dispatches > 0 && m.dispatches + l(" 次新派工", " new dispatches"),
    m.active > 0 && duration(m.active), m.tokens > 0 && tokens(m.tokens) + " Token"].filter(Boolean).join(" · ");
}

type InspectItem = (item: OwnerItem, view: "sessions" | "review") => void;

function ItemDetails({ item, snapshot, limits, decision, decide, open, dismiss, inspect }: {
  inspect: InspectItem;
  item: OwnerItem; snapshot: OwnerSnapshot; limits: Limits; decision?: Decision;
  decide: (action?: Decision["action"]) => void; open: (item: OwnerItem) => void; dismiss: () => void;
}) {
  const { l, project, stamp, states, actions, missing, tokens, money, alert, runtime } = useLabels();
  const { now } = snapshot;
  const { lifetime: m, signals, streak, cycles, spike, continued, afterClose } = evaluateItem(item, 0, now, limits);
  const [view, setView] = useState<"changes" | "runs">("changes");
  const upstream = blockers([item], snapshot.items);
  return <WorkspaceDialog label={item.title} className="owner owner-detail" onDismiss={dismiss}>
    <header><span>#{item.number} · {project(item.project)} · {states[item.state]}</span>
      <button onClick={dismiss}>{l("关闭", "Close")} ×</button></header>
    <h2>{item.title}</h2>
    {item.runs.some(run => run.sessionId) && <div className="owner-line owner-links">
      <button type="button" onClick={() => inspect(item,"sessions")}>{l("关联会话", "Linked sessions")} ↗</button>
      <button type="button" onClick={() => inspect(item,"review")}>{l("会话回顾", "Session review")} ↗</button>
    </div>}
    {continued && afterClose && <p className="owner-warning">
      {stamp(item.closed!)} {l("关闭后", "after closure")} · {closureLabel(afterClose,l,tokens)}
    </p>}
    <p>{l("全周期", "Lifetime")} · {l("有效运行", "Active")} {runtime(m)} · {l("派工用时", "Dispatch time")} {duration(m.elapsed)} · {l("跨度", "Span")} {duration(m.wall)}
      {" · "}{m.covered ? tokens(m.tokens) + " Token" : missing} · {money(m.cost)} · {l("重试", "Retries")} {m.retries}
      {" · "}{l("失败", "Failures")} {m.failures} · {l("连续失败", "Streak")} {streak} · {l("往返", "Cycles")} {cycles}</p>
    {signals.length > 0 && <p className="owner-warning">{signals.map(k => alert(k,spike) + " ≥ " + limits[k]).join(" · ")}</p>}
    {upstream.map(g => <button key={g.upstream.id} onClick={() => open(g.upstream)}>
      {g.hints.length ? l("可能依赖", "Possible dependency") : l("依赖", "Depends on")} #{g.upstream.number} · {g.upstream.title}</button>)}
    <ModelTable metrics={m} />
    {item.question && <p className="owner-question">{item.question}</p>}
    <section className="owner-choice">
      <strong>{l("记录决策", "Record decision")}</strong> · {l("仅保存在本机，不会通知或控制 Agent", "Local only. Does not notify or control agents.")}
      <div className="owner-line">{decisions.map(a => <button key={a} aria-pressed={decision?.action === a} onClick={() => decide(a)}>{actions[a]}</button>)}
        {decision && <><span>{stamp(decision.at)}</span><button onClick={() => decide()}>{l("撤销", "Clear")}</button></>}</div>
    </section>
    <div className="owner-line">
      <button aria-pressed={view === "changes"} onClick={() => setView("changes")}>{l("状态时间轴", "Timeline")} · {item.changes.length}</button>
      <button aria-pressed={view === "runs"} onClick={() => setView("runs")}>{l("执行记录", "Executions")} · {item.runs.length}</button>
    </div>
    {view === "changes" ? <ol>{item.changes.map((c,i) => <li key={i}>
      <strong>{states[c.state] || c.state}</strong> · {stamp(c.at)} · {duration((item.changes[i+1]?.at ?? item.closed ?? now) - c.at)}
      {c.note && <p>{c.note}</p>}
    </li>)}</ol> : <ol>{item.runs.map(run => {
      const models = byModel(run.usage);
      return <li key={run.id}>
        <strong>{run.agent} · {run.model || models[0]?.model || missing} {run.effort}</strong> · {states[run.exit] || run.exit}
        {item.closed !== null && run.start >= item.closed && <span className="owner-warning"> · {l("关闭后派工", "Dispatched after closure")}</span>}
        {run.retry && <> · {l("重试", "Retry")}</>} · {run.id}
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
  const [failed, setFailed] = useState(false);
  const [sequence, setSequence] = useState(0);
  const [range, setRange] = useState<OwnerRange>("24h");
  const [filter, setFilter] = useState<Filter>("all");
  const [grouped, setGrouped] = useState(false);
  const [sort, setSort] = useState<SortKey>("tokens");
  const [selected, setSelected] = useState<OwnerItem>();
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
    && (i.closed === null || i.closed >= from || i.runs.some(r => (r.end ?? now) >= from) || i.changes.some(c => c.at >= from)))
    .map(item => evaluateItem(item, from, now, limits)), [items, scope, linkedId, from, now, limits]);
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
      <DecisionPanel rows={rows} all={items} open={setSelected} choices={choices} />
      <div className="owner-stats">{filters.map(f => <button key={f} data-filter={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
        {labels[f]}<strong>{rows.filter(r => matches(r,f)).length}</strong>
      </button>)}</div>
      {chains.length > 0 && <details className="owner-chain"><summary>{l("上游阻塞与线索", "Upstream blockers & hints")} · {chains.length}
        <span> #{chains[0].upstream.number} → {chains[0].blocked.length + chains[0].hints.length} {l("项", "items")}</span></summary>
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
      {selected && <ItemDetails key={selected.id} item={selected} snapshot={snapshot} limits={limits} open={setSelected}
        inspect={(item,view) => { setSelected(undefined); setSearch(""); setFilter("all"); inspect(item, view); }} dismiss={() => setSelected(undefined)}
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
