import { useMemo, useState } from "react";
import type { MonitorSessionRow } from "../monitorSession";
import type { UsageOverview } from "../../shared/usageTypes";
import type { UsageDisplaySettings } from "../usageDisplaySettings";
import { attentionCount, deriveWorkItems } from "../../shared/workItems";
import { useI18n } from "../i18n";
import { AttentionBanner } from "./AttentionBanner";
import { SessionList } from "./SessionList";
import { PinnedQuotaStrip } from "./PinnedQuotaStrip";
import { StatusBar } from "./StatusBar";
import { UsageStatusStrip } from "./UsageStatusStrip";
import type { ComponentProps } from "react";

type Filter = "all" | "running" | "attention";
const needsAttention = (row: MonitorSessionRow) => row.status === "waiting" || row.status === "error" || row.pendingCount > 0;

export function SessionWorkspace({
  rows, historyVersion, usageOverview, settings, onRespond, jumpToSessionId, onJump, onOpenQuotas,
}: {
  rows: MonitorSessionRow[];
  historyVersion: number;
  usageOverview: UsageOverview | null;
  settings: UsageDisplaySettings;
  onRespond: ComponentProps<typeof SessionList>["onRespond"];
  jumpToSessionId?: string;
  onJump: (id: string) => void;
  onOpenQuotas: () => void;
}) {
  const i18n = useI18n();
  const zh = i18n.locale.startsWith("zh");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const work = useMemo(() => deriveWorkItems(rows), [rows]);
  const counts = useMemo(() => ({
    all: rows.length,
    running: rows.filter((row) => row.status === "running").length,
    attention: rows.filter(needsAttention).length,
  }), [rows]);
  const filtered = useMemo(() => {
    const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter((row) => {
      if (filter === "running" && row.status !== "running") return false;
      if (filter === "attention" && !needsAttention(row)) return false;
      const searchable = [row.titleLabel, row.projectName, row.tool, row.model, row.shortId]
        .filter(Boolean).join(" ").toLocaleLowerCase();
      return terms.every((term) => searchable.includes(term));
    });
  }, [rows, filter, query]);
  const filters: Array<[Filter, string]> = [
    ["all", zh ? "全部" : "All"],
    ["running", zh ? "运行中" : "Running"],
    ["attention", zh ? "待关注" : "Needs attention"],
  ];

  function jump(id: string) {
    setQuery("");
    setFilter("all");
    onJump(id);
  }

  return (
    <>
      <header className="workspace-page-heading workspace-session-heading">
        <div><p className="workspace-kicker">{zh ? "实时活动" : "Live activity"}</p>
        <h2>{i18n.t("nav.sessions")}</h2>
        <p>{zh ? "查看项目进展，找到需要你的会话。" : "See what is running and what needs you."}</p></div>
        <PinnedQuotaStrip onOpenQuotas={onOpenQuotas} />
      </header>
      <div className="workspace-session-tools">
        <div className="workspace-segmented" role="group" aria-label={zh ? "按状态筛选" : "Filter by status"}>
          {filters.map(([key, label]) => (
            <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}>
              {label} <span>{counts[key]}</span>
            </button>
          ))}
        </div>
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)}
          aria-label={zh ? "搜索会话" : "Search sessions"} placeholder={zh ? "查找会话、项目、模型…" : "Find session, project, model…"} />
      </div>
      <StatusBar usage={<UsageStatusStrip overview={usageOverview} settings={settings} />} />
      {attentionCount(work) > 0 && filter === "all" && !query.trim()
        ? <AttentionBanner workItemList={work} onJumpToSession={jump} /> : null}
      {filtered.length === 0 ? (
        <div className="workspace-empty" role="status">
          <strong>{rows.length ? (zh ? "没有匹配的会话" : "No matching sessions")
            : (zh ? "暂时没有会话" : "No sessions yet")}</strong>
          <p>{rows.length ? (zh ? "试试清除筛选或换个搜索词。" : "Clear the filter or try a different search.")
            : i18n.t("app.waitingForSessions")}</p>
          {rows.length ? <button className="app-settings-trigger" type="button" onClick={() => { setQuery(""); setFilter("all"); }}>{zh ? "清除筛选" : "Clear filters"}</button> : null}
        </div>
      ) : null}
      <SessionList sessions={filtered} historyVersion={historyVersion} usageOverview={usageOverview}
        onRespond={onRespond} initiallyExpandedSessionId={jumpToSessionId} />
    </>
  );
}
