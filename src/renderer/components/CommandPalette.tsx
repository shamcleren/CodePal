import { useEffect, useMemo, useRef, useState } from "react";
import type { SessionMemorySearchHit } from "../../shared/historyTypes";
import { toolDisplay } from "../agentDisplay";
import { useI18n } from "../i18n";
import type { MonitorSessionRow } from "../monitorSession";
import type { WorkspaceView } from "./WorkspaceNavigation";
import "./CommandPalette.css";

type PaletteEntry =
  | {
      id: string;
      kind: "action";
      title: string;
      subtitle?: string;
      run: () => void;
    }
  | {
      id: string;
      kind: "session";
      session: MonitorSessionRow;
      title: string;
      subtitle: string;
      run: () => void;
    }
  | {
      id: string;
      kind: "memory";
      hit: SessionMemorySearchHit;
      title: string;
      subtitle: string;
      snippet: string;
      run: () => void;
    };

export type CommandPaletteProps = {
  open: boolean;
  rows: MonitorSessionRow[];
  onClose: () => void;
  onNavigate: (view: WorkspaceView) => void;
  onOpenSettings: () => void;
  onFocusSession: (sessionId: string) => void;
  onInspectHistorySession: (hit: SessionMemorySearchHit) => void;
};

export function CommandPalette({
  open,
  rows,
  onClose,
  onNavigate,
  onOpenSettings,
  onFocusSession,
  onInspectHistorySession,
}: CommandPaletteProps) {
  const { locale, formatDateTime, t } = useI18n();
  const zh = locale.startsWith("zh");
  const [query, setQuery] = useState("");
  const [memoryHits, setMemoryHits] = useState<SessionMemorySearchHit[]>([]);
  const [searchingMemory, setSearchingMemory] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setMemoryHits([]);
    setActiveIndex(0);
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    const searchApi = window.codepal?.searchSessionMemory;
    if (!trimmed || !searchApi) {
      setMemoryHits([]);
      setSearchingMemory(false);
      return;
    }
    let active = true;
    setSearchingMemory(true);
    const timer = window.setTimeout(() => {
      void searchApi(trimmed, 12)
        .then((hits) => {
          if (active) setMemoryHits(hits);
        })
        .catch(() => {
          if (active) setMemoryHits([]);
        })
        .finally(() => {
          if (active) setSearchingMemory(false);
        });
    }, 140);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  const entries = useMemo<PaletteEntry[]>(() => {
    const q = query.trim().toLowerCase();
    const liveIds = new Set(rows.map((row) => row.id));
    const list: PaletteEntry[] = [];

    const actions: Array<{ id: string; title: string; subtitle: string; keywords: string; run: () => void }> = [
      {
        id: "nav:sessions",
        title: t("nav.sessions"),
        subtitle: zh ? "切换到实时会话控制塔" : "Switch to live Sessions",
        keywords: "sessions 会话 实时",
        run: () => onNavigate("sessions"),
      },
      {
        id: "nav:quotas",
        title: zh ? "订阅额度" : "Subscription quotas",
        subtitle: zh ? "查看各家余量、燃速预测与菜单栏固定" : "Inspect allowances, burn velocity & menu pins",
        keywords: "quotas 额度 订阅 燃速 claude codex cursor antigravity",
        run: () => onNavigate("quotas"),
      },
      {
        id: "nav:analytics",
        title: t("nav.analytics"),
        subtitle: zh ? "查看 Token 趋势、Cache 节省与会话排行" : "Inspect token trends, cache ROI & rankings",
        keywords: "analytics 分析 token cost cache 费用",
        run: () => onNavigate("analytics"),
      },
      {
        id: "nav:review",
        title: t("nav.workReview"),
        subtitle: zh ? "按日复盘工作与导出站会日报" : "Daily work review & standup export",
        keywords: "review 回顾 日报 周报 standup git",
        run: () => onNavigate("review"),
      },
      {
        id: "nav:settings",
        title: t("app.settings"),
        subtitle: zh ? "集成诊断、通知与主题设置" : "Integrations, notifications & theme preferences",
        keywords: "settings 设置 集成 通知 主题",
        run: onOpenSettings,
      },
    ];

    for (const action of actions) {
      if (!q || `${action.title} ${action.subtitle} ${action.keywords}`.toLowerCase().includes(q)) {
        list.push({
          id: action.id,
          kind: "action",
          title: action.title,
          subtitle: action.subtitle,
          run: () => {
            onClose();
            action.run();
          },
        });
      }
    }

    const matchingLive = rows
      .filter((row) => {
        if (!q) return row.status === "running" || row.status === "waiting" || row.status === "error";
        const haystack = [row.titleLabel, row.projectName, row.projectPath, row.tool, row.model, row.collapsedSummary]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return haystack.includes(q);
      })
      .slice(0, q ? 6 : 5);

    for (const session of matchingLive) {
      const meta = toolDisplay(session.tool);
      list.push({
        id: `session:${session.id}`,
        kind: "session",
        session,
        title: session.titleLabel,
        subtitle: [meta.label, session.projectName, t(`session.state.${session.status}`)].filter(Boolean).join(" · "),
        run: () => {
          onClose();
          onFocusSession(session.id);
        },
      });
    }

    for (const hit of memoryHits) {
      const meta = toolDisplay(hit.tool);
      const isLive = liveIds.has(hit.sessionId);
      list.push({
        id: `memory:${hit.sessionId}`,
        kind: "memory",
        hit,
        title: hit.title,
        subtitle: [
          meta.label,
          hit.projectName,
          formatDateTime(hit.matchedAt, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }),
        ]
          .filter(Boolean)
          .join(" · "),
        snippet: hit.snippet,
        run: () => {
          onClose();
          if (isLive) {
            onFocusSession(hit.sessionId);
          } else {
            onInspectHistorySession(hit);
          }
        },
      });
    }

    return list;
  }, [query, rows, memoryHits, zh, t, formatDateTime, onClose, onNavigate, onOpenSettings, onFocusSession, onInspectHistorySession]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, memoryHits.length]);

  if (!open) return null;

  function handleKeyDown(event: React.KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((idx) => (entries.length ? (idx + 1) % entries.length : 0));
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((idx) => (entries.length ? (idx - 1 + entries.length) % entries.length : 0));
      return;
    }
    if (event.key === "Enter" && entries[activeIndex]) {
      event.preventDefault();
      entries[activeIndex].run();
    }
  }

  return (
    <div
      className="command-palette__backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={zh ? "全局命令与记忆检索" : "Command palette and memory search"}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      onKeyDown={handleKeyDown}
    >
      <div className="command-palette">
        <div className="command-palette__input-wrap">
          <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <circle cx="8.5" cy="8.5" r="5.5" />
            <path d="m13 13 4 4" />
          </svg>
          <input
            ref={inputRef}
            type="search"
            className="command-palette__input"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={
              zh
                ? "搜索全部历史会话记忆、命令、项目或报错关键词…"
                : "Search all local session history, commands, projects, or errors…"
            }
          />
          <kbd className="command-palette__esc">ESC</kbd>
        </div>

        <div className="command-palette__list" role="listbox">
          {entries.length === 0 ? (
            <div className="command-palette__empty">
              {searchingMemory
                ? zh
                  ? "正在检索本地 SQLite 记忆…"
                  : "Searching local SQLite memory…"
                : zh
                  ? "没有找到匹配项"
                  : "No matching items"}
            </div>
          ) : (
            entries.map((entry, idx) => (
              <button
                key={entry.id}
                type="button"
                role="option"
                aria-selected={idx === activeIndex}
                className={`command-palette__item ${idx === activeIndex ? "command-palette__item--active" : ""}`}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={entry.run}
              >
                <div className="command-palette__item-head">
                  <span className={`command-palette__badge command-palette__badge--${entry.kind}`}>
                    {entry.kind === "action"
                      ? zh
                        ? "命令"
                        : "Action"
                      : entry.kind === "session"
                        ? zh
                          ? "实时"
                          : "Live"
                        : zh
                          ? "记忆"
                          : "Memory"}
                  </span>
                  <strong className="command-palette__item-title">{entry.title}</strong>
                  {entry.subtitle ? (
                    <span className="command-palette__item-sub">{entry.subtitle}</span>
                  ) : null}
                </div>
                {entry.kind === "memory" && entry.snippet ? (
                  <p className="command-palette__snippet">{entry.snippet}</p>
                ) : null}
              </button>
            ))
          )}
        </div>

        <footer className="command-palette__footer">
          <span>{zh ? "↑↓ 移动 · Enter 打开 · Esc 关闭" : "↑↓ Navigate · Enter Open · Esc Close"}</span>
          {searchingMemory ? <span>{zh ? "检索中…" : "Searching…"}</span> : null}
        </footer>
      </div>
    </div>
  );
}
