import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { formatSessionDuration } from "../../shared/sessionTiming";
import type { ProjectGitStatus } from "../../shared/gitContextTypes";
import { sessionContextPercent } from "../../shared/sessionDiagnostics";
import type { UsageOverview } from "../../shared/usageTypes";
import { toolDisplay } from "../agentDisplay";
import { useI18n } from "../i18n";
import type { MonitorSessionRow } from "../monitorSession";

// One clock per window. Only elapsed labels need the one-second tick,
// and the timer pauses automatically whenever the window is hidden.
const listeners = new Set<() => void>();
let clockId: number | undefined;
let visibilityBound = false;
let timestamp = Date.now();

function isDocumentHidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

function notifyClock() {
  timestamp = Date.now();
  listeners.forEach((notify) => notify());
}

function startClockTimer() {
  if (clockId !== undefined || !listeners.size || isDocumentHidden()) return;
  clockId = window.setInterval(notifyClock, 1000);
}

function stopClockTimer() {
  if (clockId !== undefined) {
    window.clearInterval(clockId);
    clockId = undefined;
  }
}

function handleClockVisibilityChange() {
  if (isDocumentHidden()) {
    stopClockTimer();
  } else if (listeners.size) {
    notifyClock();
    startClockTimer();
  }
}

function subscribeClock(listener: () => void) {
  const wasEmpty = !listeners.size;
  listeners.add(listener);
  if (wasEmpty) {
    timestamp = Date.now();
    startClockTimer();
    if (!visibilityBound && typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleClockVisibilityChange);
      visibilityBound = true;
    }
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      stopClockTimer();
      if (visibilityBound && typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleClockVisibilityChange);
        visibilityBound = false;
      }
    }
  };
}

const noClock = () => () => {};
const readClock = () => timestamp;
const readMinute = () => Math.floor(timestamp / 60_000);

export function useHeartbeatTime(running: boolean, now?: number) {
  useSyncExternalStore(running && now === undefined ? subscribeClock : noClock, readMinute, readMinute);
  return now ?? Date.now();
}

export function SessionElapsed({ startedAt, now, board, fallback }: {
  startedAt: number;
  now?: number;
  board?: boolean;
  fallback: string;
}) {
  const { t, locale } = useI18n();
  const tick = useSyncExternalStore(now === undefined ? subscribeClock : noClock, readClock, readClock);
  const duration = formatSessionDuration((now ?? tick) - startedAt, locale, { includeSeconds: true });
  if (!duration) return fallback;
  return board ? duration : t("session.meta.runningDuration", { duration });
}

export function useSessionContexts(overview?: UsageOverview | null) {
  return useMemo(() => {
    const byId = new Map<string, number>();
    for (const usage of overview?.sessions ?? []) {
      const percent = sessionContextPercent(usage.context);
      if (percent !== undefined) byId.set(usage.sessionId, percent);
    }
    return byId;
  }, [overview]);
}

export function SessionContext({ percent }: { percent?: number }) {
  const { t } = useI18n();
  if (percent === undefined) return null;
  const tone = percent >= 95 ? "danger" : percent >= 85 ? "warning" : percent >= 70 ? "notice" : "normal";
  return (
    <span className={`session-row__meta-item session-row__meta-item--context session-row__meta-item--context-${tone}`}>
      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
        <circle cx="8" cy="8" r="6" opacity=".2" />
        <circle cx="8" cy="8" r="6" pathLength="100" strokeDasharray={`${percent} 100`} transform="rotate(-90 8 8)" />
      </svg>
      {t("session.meta.context", { percent })}
    </span>
  );
}

export function GitBranch({ status }: { status?: ProjectGitStatus }) {
  const { t } = useI18n();
  if (!status?.isGitRepo || !status.branch) return null;
  const title = [
    t(status.isWorktree ? "dashboard.worktree" : "dashboard.branch"),
    status.branch,
    status.dirtyCount > 0 && t("dashboard.dirty", { count: status.dirtyCount }),
  ].filter(Boolean).join(" · ");
  return (
    <span className={`session-row__branch${status.dirtyCount ? " session-row__branch--dirty" : ""}`} title={title}>
      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
        <circle cx="4" cy="3" r="1.7" /><circle cx="4" cy="13" r="1.7" /><circle cx="12" cy="4" r="1.7" />
        <path d="M4 5v6m0 0c0-5 8-1 8-5" />
      </svg>
      <span>{status.branch}</span>
    </span>
  );
}

export function SessionJump({ session, board = false }: { session: MonitorSessionRow; board?: boolean }) {
  const { t } = useI18n();
  const [state, setState] = useState<"idle" | "jumping" | "error">("idle");
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const support = session.capabilities?.jump.support;
  if (support !== "supported" && support !== "best_effort") return null;
  const label = t(support === "best_effort" ? "session.observe.tryJump" : "session.observe.quickJump", { tool: toolDisplay(session.tool).label });
  const active = ["running", "waiting", "error"].includes(session.status);
  async function jump() {
    window.clearTimeout(timer.current);
    setState("jumping");
    try {
      if ((await window.codepal.executeSessionAction(session.id, "jump")).ok) {
        setState("idle");
        return;
      }
    } catch { /* Give the same feedback for a lost IPC connection. */ }
    setState("error");
    timer.current = window.setTimeout(() => setState("idle"), 2500);
  }

  return (
    <button type="button" className={board ? "session-board__jump" : "session-row__quick-jump"}
      data-active={active} data-error={state === "error"} disabled={state === "jumping"}
      aria-label={label} title={state === "error" ? t("actionBar.error") : label} onClick={() => void jump()}>
      {state === "error" ? "!" : state === "jumping" ? "…" : (
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 12 12 4M5 4h7v7" />
        </svg>
      )}
      {board && t("actionBar.jump")}
    </button>
  );
}
