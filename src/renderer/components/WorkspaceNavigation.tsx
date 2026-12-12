import type { ReactNode } from "react";
import { useI18n } from "../i18n";

export type WorkspaceView = "sessions" | "quotas" | "analytics" | "review";

export type WorkspaceAction = WorkspaceView | "settings";
const icons: Record<WorkspaceAction, ReactNode> = {
  settings: <><path d="m10 3-.6 2.1-1.5.9-2.1-.6-2 3.4 1.5 1.6v1.9l-1.5 1.6 2 3.5 2.1-.6 1.5.9.6 2.1h4l.6-2.1 1.5-.9 2.1.6 2-3.5-1.5-1.6v-1.9l1.5-1.6-2-3.4-2.1.6-1.5-.9L14 3z" /><circle cx="12" cy="11.5" r="3" /></>,
  sessions: <><rect x="3" y="4" width="18" height="14" rx="3" /><path d="m7 9 2.5 2L7 13m6 0h3M9 21h6" /></>,
  quotas: <><path d="M3 18a9 9 0 1 1 18 0M12 17l4-6" /><circle cx="12" cy="18" r="1" /></>,
  analytics: <><path d="M4 4v16h16M8 15l4-5 3 2 5-6" /></>,
  review: <><rect x="5" y="4" width="14" height="16" rx="2" /><path d="M9 8h6m-6 4h6m-6 4h4" /></>,
};

export function WorkspaceIcon({ id }: { id: WorkspaceAction }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {icons[id]}
    </svg>
  );
}

export function WorkspaceNavigation({ view, onNavigate, onOpenCommandPalette, children }: {
  children?: ReactNode;
  view: WorkspaceView;
  onNavigate: (view: WorkspaceView) => void;
  onOpenCommandPalette?: () => void;
}) {
  const i18n = useI18n();
  const zh = i18n.locale.startsWith("zh");
  const isMac = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
  const items: Array<[WorkspaceView, string]> = [
    ["sessions", i18n.t("nav.sessions")],
    ["quotas", zh ? "订阅额度" : "Quotas"],
    ["analytics", i18n.t("nav.analytics")],
    ["review", i18n.t("nav.workReview")],
  ];
  return (
    <nav className="workspace-nav" aria-label={zh ? "工作台导航" : "Workspace navigation"}>
      {items.map(([id, label]) => (
        <button className="workspace-nav__item" key={id} type="button"
          aria-current={view === id ? "page" : undefined} onClick={() => onNavigate(id)}>
          <WorkspaceIcon id={id} />
          <span>{label}</span>
        </button>
      ))}
      {onOpenCommandPalette ? (
        <button
          type="button"
          className="workspace-nav__command"
          onClick={onOpenCommandPalette}
          aria-label={zh ? "记忆检索" : "Search memory"}
          aria-keyshortcuts="Meta+K Control+K"
          title={zh ? "全局搜索记忆与命令" : "Search session memory & commands"}
        >
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <circle cx="8.5" cy="8.5" r="5.5" />
            <path d="m13 13 4 4" />
          </svg>
          <span>{zh ? "记忆检索" : "Search"}</span>
          <kbd>{isMac ? "⌘K" : "Ctrl K"}</kbd>
        </button>
      ) : null}
      {children}
      <span className="workspace-nav__privacy">
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true"><rect x="4" y="8" width="12" height="9" rx="2" /><path d="M7 8V6a3 3 0 0 1 6 0v2" /></svg>
        {zh ? "用量历史存于本机" : "Usage history stays local"}
      </span>
    </nav>
  );
}
