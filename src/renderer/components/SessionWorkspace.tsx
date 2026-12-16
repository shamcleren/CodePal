import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ComponentProps, ReactNode } from "react";
import type { MonitorSessionRow } from "../monitorSession";
import type { EnvironmentAuditReport } from "../../shared/environmentAuditTypes";
import type { ProjectGitStatus } from "../../shared/gitContextTypes";
import { isUnknownProjectPath } from "../../shared/projectAttribution";
import { SessionProjects, type ProjectFilter } from "./SessionProjects";
import type { UsageOverview } from "../../shared/usageTypes";
import { toolDisplay } from "../agentDisplay";
import { buildSessionDashboard, reuseSignals, selectSessionResults, type SessionFilter } from "../sessionDashboard";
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
  rows, projectFilter, loadState, historyVersion, usageOverview, onRespond, focusRequest, onOpenIntegrations, quotaStrip,
}: {
  rows: MonitorSessionRow[];
  projectFilter: ProjectFilter;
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
    if (!hasRunning && viewMode !== "board") return;
    const onTick = () => {
      if (document.visibilityState === "hidden") return;
      tick((value) => value + 1);
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        tick((value) => value + 1);
      }
    };
    const timer = window.setInterval(onTick, 60_000);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [hasRunning, viewMode]);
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
    const timer = hasRunning
      ? window.setInterval(() => {
          if (document.visibilityState === "hidden") return;
          refresh();
        }, 30_000)
      : undefined;
    const onVisibility = () => {
      if (document.visibilityState === "visible" && hasRunning) {
        refresh();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      active = false;
      if (timer !== undefined) window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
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

  const lastDashboard = useRef<ReturnType<typeof buildSessionDashboard>>(undefined);
  const dashboard = useMemo(() => {
    const next = buildSessionDashboard(rows, Date.now(), usageOverview);
    reuseSignals(next.attentionById, lastDashboard.current?.attentionById);
    reuseSignals(next.diagnosticsById, lastDashboard.current?.diagnosticsById);
    return next;
  }, [rows, clock, usageOverview]);
  useLayoutEffect(() => {
    lastDashboard.current = dashboard;
  }, [dashboard]);
  const results = useMemo(
    () => selectSessionResults(dashboard, filter, query, selectedTool),
    [dashboard, filter, query, selectedTool],
  );
  const { rows: filtered, selectedTool: activeTool, tools } = results;
  useEffect(() => {
    if (selectedTool && !activeTool) setSelectedTool(null);
  }, [selectedTool, activeTool]);
  const searching = Boolean(query.trim());
  const listTitle = t(searching ? "dashboard.results" : filter === "attention" ? "dashboard.queue"
    : filter === "running" ? "dashboard.runningList" : "sessionList.title");
  const flat = filter === "attention" || searching || Boolean(activeTool || projectFilter.selected);

  function changeViewMode(next: "list" | "board") {
    setViewMode(next);
    try {
      window.localStorage.setItem(WORKSPACE_VIEW_MODE_KEY, next);
    } catch {
      // ignore storage quota/sandbox issues
    }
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
    emptyTitle = t(searching || activeTool ? "dashboard.noMatches" : filter === "attention"
      ? "dashboard.noAttention" : "dashboard.noRunning");
  }

  return (
    <>
      <header className="workspace-page-heading session-heading">
        <h2>{t("dashboard.title")}</h2>
        {projectFilter.selected && (
          <button type="button" className="session-heading__project" title={t("tokenStats.filterAllProjects")}
            onClick={() => projectFilter.onChange("")}>
            <span>{projectFilter.selected.name}</span> ×
          </button>
        )}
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
          {searching && <span className="session-search__count" role="status" aria-label={t("dashboard.resultCount", { count: filtered.length })}>{filtered.length}</span>}
          {query ? <button type="button" className="session-search__clear" aria-label={t("dashboard.clearSearch")}
            onClick={clearSearch}><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m5 5 6 6m0-6-6 6" /></svg></button>
            : <kbd aria-hidden="true">{findKeys}</kbd>}
        </div>}
      </header>
      {rows.length > 0 && <SessionOverview dashboard={dashboard} filter={filter} onFilter={setFilter} />}
      {quotaStrip}
      {rows.length > 0 && (
        <div className="session-toolbar">
          <SessionProjects filter={projectFilter} compact />
          {tools.length > 1 || activeTool ? (
            <>
              <div className="agent-filter-bar" role="group" aria-label={t("session.observe.allAgents")} data-many={tools.length > 5}>
                <button type="button" className="agent-filter-chip" aria-pressed={!activeTool} onClick={() => setSelectedTool(null)}>
                  {t("session.observe.allAgents")} <span>{results.total}</span>
                </button>
                {tools.map(({ tool, total }) => (
                  <button type="button" className="agent-filter-chip" key={tool} aria-pressed={activeTool === tool}
                    onClick={() => setSelectedTool(activeTool === tool ? null : tool)}>
                    {toolDisplay(tool).label} <span>{total}</span>
                  </button>
                ))}
              </div>
              <select className="agent-filter-select" aria-label={t("tokenStats.agent")} value={activeTool ?? ""}
                onChange={(event) => setSelectedTool(event.target.value || null)}>
                <option value="">{t("session.observe.allAgents")} ({results.total})</option>
                {tools.map(({ tool, total }) => <option key={tool} value={tool}>{toolDisplay(tool).label} ({total})</option>)}
              </select>
            </>
          ) : (
            <span className="session-toolbar__label">{filter === "attention" ? t("dashboard.byPriority") : tools.length ? toolDisplay(tools[0].tool).label : t("session.observe.allAgents")}</span>
          )}
          <div className="session-view-toggle" role="group" aria-label={t("session.observe.view")}>
            {(["list", "board"] as const).map((mode) => {
              const label = t(mode === "list" ? "session.observe.viewList" : "session.observe.viewBoard");
              return (
                <button key={mode} type="button" className="session-view-toggle__btn" aria-pressed={viewMode === mode}
                  title={label} aria-label={label} onClick={() => changeViewMode(mode)}>
                  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5" aria-hidden="true">
                    {mode === "list" ? <path d="M2 3h.25M2 8h.25M2 13h.25M5.5 3H14M5.5 8H14M5.5 13H14" />
                      : <path strokeLinejoin="round" d="M2 2.5h12v11H2zM6 3v10m4-10v10" />}
                  </svg>
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
      {!filtered.length ? (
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
          </> : <button type="button" className="workspace-empty__action" onClick={() => {
            setFilter("all");
            setSelectedTool(null);
          }}>{t("dashboard.clearFilters")}</button>)}
        </div>
      ) : viewMode === "board" ? (
        <SessionBoard rows={filtered} dashboard={dashboard} filter={filter} searching={searching}
          gitStatusByProject={gitStatusByProject} usageOverview={usageOverview}
          historyVersion={historyVersion} onRespond={onRespond} />
      ) : (
        <SessionList sessions={filtered} label={listTitle} flat={flat} scoped={Boolean(projectFilter.selected)} historyVersion={historyVersion}
          usageOverview={usageOverview} attentionById={dashboard.attentionById}
          diagnosticsById={dashboard.diagnosticsById}
          gitStatusByProject={gitStatusByProject}
          onRespond={onRespond} initiallyExpandedSessionId={requestedFocus} onFocusHandled={focusHandled} />
      )}
    </>
  );
}
