import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ComponentProps, ReactNode } from "react";
import type { MonitorSessionRow } from "../monitorSession";
import type { EnvironmentAuditReport } from "../../shared/environmentAuditTypes";
import type { ProjectGitStatus } from "../../shared/gitContextTypes";
import { isUnknownProjectPath } from "../../shared/projectAttribution";
import { buildAgentFilterFacets } from "../../shared/sessionObservation";
import type { UsageOverview } from "../../shared/usageTypes";
import { toolDisplay } from "../agentDisplay";
import { buildSessionDashboard, searchSessionRows, type SessionFilter } from "../sessionDashboard";
import { useI18n } from "../i18n";
import { SessionBoard } from "./SessionBoard";
import { SessionList } from "./SessionList";
import { SessionOverview } from "./SessionOverview";

const WORKSPACE_VIEW_MODE_KEY = "codepal.sessions.viewMode";

function readInitialViewMode(): "list" | "board" {
  try {
    return window.localStorage.getItem(WORKSPACE_VIEW_MODE_KEY) === "board" ? "board" : "list";
  } catch {
    return "list";
  }
}

export function SessionWorkspace({
  rows, loadState, historyVersion, usageOverview, onRespond, focusRequest, onOpenIntegrations, quotaStrip,
}: {
  rows: MonitorSessionRow[];
  loadState: "loading" | "ready" | "error";
  historyVersion: number;
  usageOverview: UsageOverview | null;
  onRespond: ComponentProps<typeof SessionList>["onRespond"];
  focusRequest: { id?: string; sequence: number };
  onOpenIntegrations: () => void;
  quotaStrip?: ReactNode;
}) {
  const { t, locale } = useI18n();
  const zh = locale.startsWith("zh");
  const [query, setQuery] = useState("");
  const [selectedTool, setSelectedTool] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState(readInitialViewMode);
  const [onboardingAudit, setOnboardingAudit] = useState<EnvironmentAuditReport | null>(null);
  const [filter, setFilter] = useState<SessionFilter>("all");
  const [requestedFocus, setRequestedFocus] = useState<string>();
  const focusHandled = useCallback(() => setRequestedFocus(undefined), []);
  const lastFocusSequence = useRef(0);
  useLayoutEffect(() => {
    if (!focusRequest.id || focusRequest.sequence === lastFocusSequence.current) return;
    lastFocusSequence.current = focusRequest.sequence;
    setQuery("");
    setSelectedTool(null);
    setFilter("all");
    setViewMode("list");
    setRequestedFocus(focusRequest.id);
  }, [focusRequest.id, focusRequest.sequence]);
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
  const [gitStatusByProject, setGitStatusByProject] = useState<Record<string, ProjectGitStatus>>({});
  const hasRunning = rows.some((row) => row.status === "running");
  useEffect(() => {
    if (!hasRunning) return;
    const timer = window.setInterval(() => tick((value) => value + 1), 60_000);
    return () => window.clearInterval(timer);
  }, [hasRunning]);
  const projectPathKey = useMemo(() => {
    const paths = [
      ...new Set(
        rows
          .map((row) => row.projectPath?.trim().replace(/\/+$/, ""))
          .filter((p): p is string => Boolean(p && !isUnknownProjectPath(p))),
      ),
    ].sort();
    return paths.join("\n");
  }, [rows]);
  useEffect(() => {
    const fetcher = window.codepal?.getProjectGitStatuses;
    if (!fetcher || !projectPathKey) return;
    let active = true;
    const paths = projectPathKey.split("\n");
    const refresh = () => {
      void fetcher(paths)
        .then((statuses) => {
          if (active) setGitStatusByProject(statuses);
        })
        .catch(() => { /* fail-open: never disturb session monitoring */ });
    };
    refresh();
    const timer = hasRunning ? window.setInterval(refresh, 30_000) : undefined;
    return () => {
      active = false;
      if (timer !== undefined) window.clearInterval(timer);
    };
  }, [projectPathKey, hasRunning]);
  useEffect(() => {
    if (rows.length > 0 || loadState !== "ready") return;
    const api = typeof window !== "undefined" ? window.codepal?.getEnvironmentAudit : undefined;
    if (!api) return;
    let active = true;
    void api()
      .then((report) => {
        if (active) setOnboardingAudit(report);
      })
      .catch(() => { /* fail-open */ });
    return () => {
      active = false;
    };
  }, [rows.length, loadState]);

  const dashboard = useMemo(
    () => buildSessionDashboard(rows, Date.now(), usageOverview),
    [rows, clock, usageOverview],
  );
  const agentFacets = useMemo(
    () => buildAgentFilterFacets(rows, new Set(dashboard.attention.map((row) => row.id))),
    [rows, dashboard.attention],
  );
  const activeSelectedTool =
    selectedTool && agentFacets.some((facet) => facet.tool === selectedTool) ? selectedTool : null;
  const toolScopedRows = useMemo(
    () =>
      activeSelectedTool
        ? dashboard[filter].filter((row) => row.tool.trim().toLowerCase() === activeSelectedTool)
        : dashboard[filter],
    [dashboard, filter, activeSelectedTool],
  );
  const filtered = useMemo(() => searchSessionRows(toolScopedRows, query), [toolScopedRows, query]);
  const boardAllRows = useMemo(() => {
    const base = activeSelectedTool
      ? rows.filter((row) => row.tool.trim().toLowerCase() === activeSelectedTool)
      : rows;
    return searchSessionRows(base, query);
  }, [rows, activeSelectedTool, query]);
  const boardAttentionRows = useMemo(() => {
    const base = activeSelectedTool
      ? dashboard.attention.filter((row) => row.tool.trim().toLowerCase() === activeSelectedTool)
      : dashboard.attention;
    return searchSessionRows(base, query);
  }, [dashboard.attention, activeSelectedTool, query]);
  const boardRunningRows = useMemo(() => {
    const base = activeSelectedTool
      ? dashboard.running.filter((row) => row.tool.trim().toLowerCase() === activeSelectedTool)
      : dashboard.running;
    return searchSessionRows(base, query);
  }, [dashboard.running, activeSelectedTool, query]);
  const searching = Boolean(query.trim());
  const listTitle = t(searching ? "dashboard.results" : filter === "attention" ? "dashboard.queue"
    : filter === "running" ? "dashboard.runningList" : "sessionList.title");
  const flat = filter === "attention" || searching || Boolean(activeSelectedTool);

  function changeViewMode(next: "list" | "board") {
    setViewMode(next);
    try {
      window.localStorage.setItem(WORKSPACE_VIEW_MODE_KEY, next);
    } catch {
      // ignore storage quota/sandbox issues
    }
  }

  function inspectSessionFromBoard(sessionId: string) {
    changeViewMode("list");
    setFilter("all");
    setRequestedFocus(sessionId);
  }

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
      {agentFacets.length >= 2 ? (
        <div className="agent-filter-bar" role="group" aria-label={t("session.observe.allAgents")}>
          <button
            type="button"
            className={`agent-filter-chip${activeSelectedTool === null ? " agent-filter-chip--active" : ""}`}
            aria-pressed={activeSelectedTool === null}
            onClick={() => setSelectedTool(null)}
          >
            <span>{t("session.observe.allAgents")}</span>
            <span className="agent-filter-chip__count">{rows.length}</span>
          </button>
          {agentFacets.map((facet) => {
            const meta = toolDisplay(facet.tool);
            const active = activeSelectedTool === facet.tool;
            return (
              <button
                key={facet.tool}
                type="button"
                className={`agent-filter-chip${active ? " agent-filter-chip--active" : ""}`}
                aria-pressed={active}
                onClick={() => setSelectedTool(active ? null : facet.tool)}
              >
                {facet.running > 0 ? <span className="agent-filter-chip__dot" aria-hidden="true" /> : null}
                <span>{meta.label}</span>
                <span className="agent-filter-chip__count">{facet.total}</span>
              </button>
            );
          })}
        </div>
      ) : null}
      {rows.length > 0 && <div className="session-results-heading">
        <h3>{listTitle}{(flat || filter !== "all") && <span>{filtered.length}</span>}</h3>
        {filter === "attention" && filtered.length > 0 && viewMode === "list" && <span>{t("dashboard.byPriority")}</span>}
        <div className="session-view-toggle" role="group" aria-label={t("session.observe.viewBoard")}>
          <button
            type="button"
            className={`session-view-toggle__btn${viewMode === "list" ? " session-view-toggle__btn--active" : ""}`}
            aria-pressed={viewMode === "list"}
            onClick={() => changeViewMode("list")}
          >
            {t("session.observe.viewList")}
          </button>
          <button
            type="button"
            className={`session-view-toggle__btn${viewMode === "board" ? " session-view-toggle__btn--active" : ""}`}
            aria-pressed={viewMode === "board"}
            onClick={() => changeViewMode("board")}
          >
            {t("session.observe.viewBoard")}
          </button>
        </div>
      </div>}
      {viewMode === "board" && rows.length > 0 ? (
        <SessionBoard
          rows={boardAllRows}
          attentionRows={boardAttentionRows}
          runningRows={boardRunningRows}
          attentionById={dashboard.attentionById}
          gitStatusByProject={gitStatusByProject}
          usageOverview={usageOverview}
          onInspectSession={inspectSessionFromBoard}
        />
      ) : !filtered.length ? (
        <div className="workspace-empty" role="status">
          <strong>{emptyTitle}</strong>
          {!rows.length && loadState !== "loading" && <>
            {loadState === "ready" && <p>{t("dashboard.firstSession")}</p>}
            {loadState === "ready" && onboardingAudit ? (() => {
              const detected = onboardingAudit.agents.filter((a) => a.installed);
              if (detected.length === 0) return null;
              return (
                <div className="workspace-onboarding" aria-label={zh ? "已自动发现的本地 Agent" : "Detected local agents"}>
                  <div className="workspace-onboarding__label">
                    {zh
                      ? `已在本机自动发现 ${detected.length} 个 AI 编程工具：`
                      : `Auto-discovered ${detected.length} agent(s) on this Mac:`}
                  </div>
                  <div className="workspace-onboarding__chips">
                    {detected.map((agent) => (
                      <span key={agent.agentId} className="workspace-onboarding__chip">
                        <span>{agent.label}</span>
                        <span className="workspace-onboarding__chip-state">
                          {agent.hooksConfigured === true
                            ? (zh ? "Hook 就绪" : "Hooks ready")
                            : agent.hooksConfigured === false
                              ? (zh ? "待配置 Hook" : "Setup hooks")
                              : (zh ? "自动监听" : "Auto-watched")}
                        </span>
                      </span>
                    ))}
                  </div>
                </div>
              );
            })() : null}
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
          diagnosticsById={dashboard.diagnosticsById}
          gitStatusByProject={gitStatusByProject}
          onRespond={onRespond} initiallyExpandedSessionId={requestedFocus} onFocusHandled={focusHandled} />
      )}
    </>
  );
}
