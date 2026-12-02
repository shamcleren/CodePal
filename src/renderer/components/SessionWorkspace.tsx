import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ComponentProps, ReactNode } from "react";
import type { MonitorSessionRow } from "../monitorSession";
import type { UsageOverview } from "../../shared/usageTypes";
import { buildSessionDashboard, searchSessionRows, type SessionFilter } from "../sessionDashboard";
import { useI18n } from "../i18n";
import { SessionList } from "./SessionList";
import { SessionOverview } from "./SessionOverview";

export function SessionWorkspace({
  rows, loadState, historyVersion, usageOverview, onRespond, initialFocusId, onOpenIntegrations, quotaStrip,
}: {
  rows: MonitorSessionRow[];
  loadState: "loading" | "ready" | "error";
  historyVersion: number;
  usageOverview: UsageOverview | null;
  onRespond: ComponentProps<typeof SessionList>["onRespond"];
  initialFocusId?: string;
  onOpenIntegrations: () => void;
  quotaStrip?: ReactNode;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<SessionFilter>("all");
  const [requestedFocus, setRequestedFocus] = useState(initialFocusId);
  const focusHandled = useCallback(() => setRequestedFocus(undefined), []);
  const searchRef = useRef<HTMLInputElement>(null);
  const findKeys = typeof navigator !== "undefined" && /Mac/.test(navigator.platform) ? "⌘ F" : "Ctrl F";
  useEffect(() => {
    function find(event: KeyboardEvent) {
      const input = searchRef.current;
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== "f"
        || !input || document.querySelector("dialog:modal") || input.closest("[inert]") || event.defaultPrevented) return;
      event.preventDefault();
      input.focus();
      input.select();
    }
    window.addEventListener("keydown", find);
    return () => window.removeEventListener("keydown", find);
  }, []);
  const [clock, tick] = useState(0);
  const hasRunning = rows.some((row) => row.status === "running");
  useEffect(() => {
    if (!hasRunning) return;
    const timer = window.setInterval(() => tick((value) => value + 1), 60_000);
    return () => window.clearInterval(timer);
  }, [hasRunning]);
  const dashboard = useMemo(() => buildSessionDashboard(rows, Date.now()), [rows, clock]);
  const filtered = useMemo(() => searchSessionRows(dashboard[filter], query), [dashboard, filter, query]);
  const searching = Boolean(query.trim());
  const listTitle = t(searching ? "dashboard.results" : filter === "attention" ? "dashboard.queue"
    : filter === "running" ? "dashboard.runningList" : "sessionList.title");
  const flat = filter === "attention" || searching;

  function clearSearch() {
    setQuery("");
    searchRef.current?.focus();
  }

  let emptyTitle: string;
  if (!rows.length) {
    emptyTitle = t(loadState === "loading" ? "dashboard.loading"
      : loadState === "error" ? "dashboard.loadError" : "dashboard.noSessions");
  } else {
    emptyTitle = t(searching ? "dashboard.noMatches" : filter === "attention"
      ? "dashboard.noAttention" : "dashboard.noRunning");
  }

  return (
    <>
      <header className="workspace-page-heading session-heading">
        <h2>{t("dashboard.title")}</h2>
        {rows.length > 0 && <div className="session-search">
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <circle cx="8.5" cy="8.5" r="5.5" /><path d="m13 13 4 4" />
          </svg>
          <input ref={searchRef} type="search" value={query} onChange={(event) => setQuery(event.target.value)}
            aria-keyshortcuts="Meta+F Control+F"
            onKeyDown={(event) => {
              if (event.key !== "Escape" || !query || event.nativeEvent.isComposing) return;
              event.preventDefault();
              event.stopPropagation();
              clearSearch();
            }}
            aria-label={t("dashboard.search")} placeholder={t("dashboard.searchHint")} />
          {query ? <button type="button" className="session-search__clear" aria-label={t("dashboard.clearSearch")}
            onClick={clearSearch}><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m5 5 6 6m0-6-6 6" /></svg></button>
            : <kbd aria-hidden="true">{findKeys}</kbd>}
        </div>}
      </header>
      {rows.length > 0 && <SessionOverview dashboard={dashboard} filter={filter} onFilter={setFilter} />}
      {quotaStrip}
      {rows.length > 0 && <div className="session-results-heading">
        <h3>{listTitle}{(flat || filter !== "all") && <span>{filtered.length}</span>}</h3>
        {filter === "attention" && filtered.length > 0 && <span>{t("dashboard.byPriority")}</span>}
      </div>}
      {!filtered.length ? (
        <div className="workspace-empty" role="status">
          <strong>{emptyTitle}</strong>
          {!rows.length && loadState !== "loading" && <>
            {loadState === "ready" && <p>{t("dashboard.firstSession")}</p>}
            <button type="button" className="workspace-empty__action" onClick={onOpenIntegrations}>{t("dashboard.integrations")}</button>
          </>}
          {rows.length > 0 && (searching ? <>
            <p>{t("dashboard.noMatchesHint")}</p>
            <button type="button" className="workspace-empty__action" onClick={clearSearch}>{t("dashboard.resetQuery")}</button>
          </> : <button type="button" className="workspace-empty__action" onClick={() => setFilter("all")}>{t("dashboard.showAll")}</button>)}
        </div>
      ) : (
        <SessionList sessions={filtered} label={listTitle} flat={flat} historyVersion={historyVersion}
          usageOverview={usageOverview} attentionById={filter === "attention" ? dashboard.attentionById : undefined}
          onRespond={onRespond} initiallyExpandedSessionId={requestedFocus} onFocusHandled={focusHandled} />
      )}
    </>
  );
}
