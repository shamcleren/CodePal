import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { SessionMemorySearchHit } from "../../shared/historyTypes";
import { toolDisplay } from "../agentDisplay";
import { useI18n } from "../i18n";
import type { MonitorSessionRow } from "../monitorSession";
import { searchSessionRows } from "../sessionDashboard";
import { ToolGlyph } from "./ToolGlyph";
import { WorkspaceDialog } from "./WorkspaceDialog";
import { WorkspaceIcon, type WorkspaceAction, type WorkspaceView } from "./WorkspaceNavigation";
import "./CommandPalette.css";

type PaletteEntry = {
  id: string;
  title: string;
  subtitle: string;
  snippet?: string;
  run: () => void;
} & ({ kind: "action"; icon: WorkspaceAction } | { kind: "session" | "memory"; tool: string });

export type CommandPaletteProps = {
  rows: MonitorSessionRow[];
  onClose: () => void;
  onNavigate: (view: WorkspaceView) => void;
  onOpenSettings: () => void;
  onFocusSession: (sessionId: string) => void;
  onInspectHistorySession: (hit: SessionMemorySearchHit) => void;
};

function useMemorySearch(query: string) {
  const [result, setResult] = useState<{ query: string; hits: SessionMemorySearchHit[] }>();
  const search = window.codepal?.searchSessionMemory;
  useEffect(() => {
    if (!query || !search) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void search(query, 12).then(
        (hits) => { if (active) setResult({ query, hits }); },
        () => { if (active) setResult({ query, hits: [] }); },
      );
    }, 140);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query, search]);
  // Never offer the previous query's results while the new query is debouncing.
  const hits = result?.query === query ? result.hits : undefined;
  return { hits, searching: Boolean(query && search && !hits) };
}

export function CommandPalette({
  rows, onClose, onNavigate, onOpenSettings, onFocusSession, onInspectHistorySession,
}: CommandPaletteProps) {
  const { locale, formatDateTime, t } = useI18n();
  const zh = locale.startsWith("zh");
  const [query, setQuery] = useState("");
  const q = query.trim();
  const { hits, searching } = useMemorySearch(q);
  const [selectedId, setSelectedId] = useState<string>();
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const heading = zh ? "搜索会话、历史记录和命令" : "Search sessions, history and commands";
  const groups = {
    action: zh ? "快捷操作" : "Quick actions",
    session: zh ? "当前会话" : "Sessions",
    memory: zh ? "历史记录" : "History",
  };

  const entries = useMemo(() => {
    const actions: [WorkspaceAction, string, string, string][] = [
      ["sessions", t("nav.sessions"), zh ? "查看运行中和待关注的会话" : "Check running sessions and alerts", "sessions 会话 实时"],
      ["quotas", zh ? "订阅额度" : "Quotas", zh ? "查看余量和重置时间" : "Check allowances and reset times", "quotas 额度 订阅 燃速 claude codex cursor antigravity"],
      ["analytics", t("nav.analytics"), zh ? "查看用量、费用和缓存节省" : "Explore usage, cost and cache savings", "analytics 分析 token cost cache 费用"],
      ["owner", t("nav.owner"), zh ? "查看事项投入、推进和阻塞" : "Inspect spend, progress and blockers", "workbench owner dashboard 工作台 管理 驾驶舱 事项"],
      ["review", t("nav.workReview"), zh ? "回顾工作，导出日报" : "Review work and export a standup", "review 回顾 日报 周报 standup git"],
      ["settings", t("app.settings"), zh ? "管理接入、通知和外观" : "Manage integrations, alerts and appearance", "settings 设置 集成 通知 主题"],
    ];
    const commands: PaletteEntry[] = [];
    const terms = q.toLocaleLowerCase().split(/\s+/);
    for (const [icon, title, subtitle, keywords] of actions) {
      const text = [title, subtitle, keywords].join(" ").toLocaleLowerCase();
      if (!terms.every((term) => text.includes(term))) continue;
      commands.push({
        id: `nav:${icon}`, kind: "action", icon, title, subtitle,
        run: () => icon === "settings" ? onOpenSettings() : onNavigate(icon),
      });
    }

    const list: PaletteEntry[] = q ? [] : [...commands];
    const live = q ? searchSessionRows(rows, q).slice(0, 6)
      : rows.filter((row) => ["running", "waiting", "error"].includes(row.status)).slice(0, 5);
    const history = new Map(hits?.map((hit) => [hit.sessionId, hit]));
    for (const session of live) {
      const { id, tool, projectName, titleLabel, status } = session;
      list.push({
        id: `session:${id}`, kind: "session", tool, title: titleLabel,
        subtitle: [toolDisplay(tool).label, projectName, t(`session.state.${status}`)].filter(Boolean).join(" · "),
        snippet: history.get(id)?.snippet,
        run: () => onFocusSession(id),
      });
      history.delete(id);
    }
    if (q) list.push(...commands);
    for (const hit of history.values()) {
      const { sessionId, tool, title, snippet, projectName, matchedAt } = hit;
      const time = formatDateTime(matchedAt, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
      list.push({
        id: `memory:${sessionId}`, kind: "memory", tool, title, snippet,
        subtitle: [toolDisplay(tool).label, projectName, time].filter(Boolean).join(" · "),
        run: () => rows.some((row) => row.id === sessionId) ? onFocusSession(sessionId) : onInspectHistorySession(hit),
      });
    }
    return list;
  }, [q, rows, hits, zh, t, formatDateTime, onNavigate, onOpenSettings, onFocusSession, onInspectHistorySession]);

  // Asynchronous history hits must not reset a keyboard selection.
  const index = Math.max(0, entries.findIndex((entry) => entry.id === selectedId));
  const current = entries[index];
  useLayoutEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [current?.id, index, hits, q]);

  function openEntry(entry: PaletteEntry) {
    onClose();
    entry.run();
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!entries.length) return;
      const delta = event.key === "ArrowDown" ? 1 : -1;
      setSelectedId(entries[(index + delta + entries.length) % entries.length].id);
    } else if (event.key === "Enter" && current) {
      event.preventDefault();
      openEntry(current);
    }
  }

  return (
    <WorkspaceDialog className="command-palette" label={heading} onDismiss={onClose}>
      <div className="command-palette__input-wrap">
        <svg viewBox="0 0 20 20" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <circle cx="8.5" cy="8.5" r="5.5" />
          <path d="m13 13 4 4" />
        </svg>
        <input type="search" role="combobox" aria-label={heading} aria-expanded="true" aria-controls={listId}
          aria-autocomplete="list" aria-activedescendant={current && `${listId}-${index}`}
          className="command-palette__input" placeholder={heading} value={query}
          onKeyDown={handleKeyDown}
          onChange={(event) => {
            setSelectedId(undefined);
            setQuery(event.target.value);
            if (listRef.current) listRef.current.scrollTop = 0;
          }} />
        <button type="button" className="command-palette__esc" aria-label={t("app.settings.close")} onClick={onClose}>Esc</button>
      </div>
      <div className="command-palette__list" id={listId} role="listbox" ref={listRef} aria-label={heading}>
        {entries.map((entry, idx) => (
          <div key={entry.id}>
            {entry.kind !== entries[idx - 1]?.kind && <div className="command-palette__group">{groups[entry.kind]}</div>}
            <button type="button" role="option" id={`${listId}-${idx}`} tabIndex={-1}
              aria-selected={idx === index} className="command-palette__item"
              onMouseMove={() => setSelectedId(entry.id)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => openEntry(entry)}>
              <span className="command-palette__icon">
                {entry.kind === "action" ? <WorkspaceIcon id={entry.icon} /> : <ToolGlyph tool={entry.tool} />}
              </span>
              <span className="command-palette__item-title" title={entry.title}>{entry.title}</span>
              <span className="command-palette__item-sub">{entry.subtitle}</span>
              {entry.snippet && <span className="command-palette__snippet">{entry.snippet}</span>}
              {idx === index && <span className="command-palette__enter" aria-hidden="true">↵</span>}
            </button>
          </div>
        ))}
      </div>
      {!current && <div className="command-palette__empty" role="status">
        {searching ? (zh ? "正在搜索本机历史记录…" : "Searching local history…") : (zh ? "没有找到匹配项" : "No matching items")}
      </div>}
      <footer className="command-palette__footer">
        <span>{zh ? "↑ ↓ 选择　 ↵ 打开" : "↑ ↓ Select　 ↵ Open"}</span>
        <span>{searching ? (zh ? "搜索中…" : "Searching…") : (zh ? "仅搜索本机" : "Local results")}</span>
      </footer>
    </WorkspaceDialog>
  );
}
