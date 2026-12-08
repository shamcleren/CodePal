import { Notification } from "electron";
import { execFile } from "node:child_process";
import type { AccountQuotaAlert } from "../../shared/accountQuotaTypes";
import { QUOTA_PROVIDER_NAMES } from "../../shared/accountQuotaTypes";
import type { NotificationSettings } from "../../shared/appSettings";
import { isUnknownProjectPath, projectDisplayName } from "../../shared/projectAttribution";
import type { SessionStatus } from "../../shared/sessionTypes";
import type { BrowserWindow } from "electron";
import type { PendingActionCreated } from "../session/sessionStore";

const DEBOUNCE_MS = 30_000;

const KNOWN_TOOL_LABELS: Record<string, string> = {
  claude: "Claude Code",
  cursor: "Cursor",
  codex: "Codex",
  codebuddy: "CodeBuddy",
  goland: "GoLand",
  pycharm: "PyCharm",
  jetbrains: "JetBrains",
  antigravity: "Antigravity",
  opencode: "OpenCode",
  gemini: "Gemini CLI",
};

type NotifiableTransition = {
  settingsKey: keyof Pick<NotificationSettings, "completed" | "waiting" | "error" | "resumed">;
  titleZh: string;
  titleEn: string;
  sound: string;
};

function classifyTransition(
  prevStatus: SessionStatus | undefined,
  nextStatus: SessionStatus,
): NotifiableTransition | null {
  if (prevStatus === undefined) return null;
  if (prevStatus === nextStatus) return null;

  if (nextStatus === "completed" && (prevStatus === "running" || prevStatus === "waiting")) {
    return { settingsKey: "completed", titleZh: "任务完成", titleEn: "task completed", sound: "Glass" };
  }
  if (nextStatus === "waiting" && (prevStatus === "running" || prevStatus === "completed")) {
    return { settingsKey: "waiting", titleZh: "等待决策", titleEn: "waiting for decision", sound: "Ping" };
  }
  if (nextStatus === "error" && (prevStatus === "running" || prevStatus === "waiting")) {
    return { settingsKey: "error", titleZh: "任务出错", titleEn: "task errored", sound: "Basso" };
  }
  if (nextStatus === "running" && prevStatus === "idle") {
    return { settingsKey: "resumed", titleZh: "恢复活动", titleEn: "resumed", sound: "Tink" };
  }
  return null;
}

function toolLabel(tool: string): string {
  return KNOWN_TOOL_LABELS[tool] ?? tool.charAt(0).toUpperCase() + tool.slice(1);
}

function notificationProjectLabel(projectName?: string, projectPath?: string): string | null {
  const trimmedName = projectName?.trim();
  if (trimmedName && trimmedName !== "unknown") {
    return trimmedName;
  }

  const trimmedPath = projectPath?.trim();
  if (!trimmedPath || isUnknownProjectPath(trimmedPath)) {
    return null;
  }
  return projectDisplayName(trimmedPath);
}

function prefixProject(text: string, projectLabel: string | null): string {
  return projectLabel ? `[${projectLabel}] ${text}` : text;
}

export interface NotificationService {
  onSessionStateChange(params: {
    sessionId: string;
    tool: string;
    prevStatus: SessionStatus | undefined;
    nextStatus: SessionStatus;
    title?: string;
    task?: string;
    lastUserMessage?: string;
    projectPath?: string;
    projectName?: string;
  }): void;
  onPendingActionCreated(params: PendingActionCreated): void;
  onQuotaAlert?(alert: AccountQuotaAlert): void;
}

function buildNotificationBody(params: {
  lastUserMessage?: string;
  title?: string;
  task?: string;
  nextStatus: SessionStatus;
  projectLabel: string | null;
}): string {
  const userMsg = params.lastUserMessage?.trim();
  if (userMsg) {
    const body = userMsg.length > 120 ? `${userMsg.slice(0, 117)}...` : userMsg;
    return prefixProject(body, params.projectLabel);
  }

  const title = params.title?.trim();
  if (title) {
    return prefixProject(title, params.projectLabel);
  }

  const task = params.task?.trim();
  if (task) {
    return prefixProject(task, params.projectLabel);
  }

  let fallback: string;
  switch (params.nextStatus) {
    case "completed":
      fallback = "Open CodePal to review the completed session.";
      break;
    case "waiting":
      fallback = "Open CodePal to review the pending decision.";
      break;
    case "error":
      fallback = "Open CodePal to inspect the session error.";
      break;
    case "running":
      fallback = "Open CodePal to review the resumed session.";
      break;
    default:
      fallback = "Open CodePal to inspect this session.";
      break;
  }
  return prefixProject(fallback, params.projectLabel);
}

export function createNotificationService(deps: {
  getNotificationSettings: () => NotificationSettings;
  getMainWindow: () => BrowserWindow | null;
}): NotificationService {
  const lastNotified = new Map<string, number>();

  return {
    onSessionStateChange({
      sessionId,
      tool,
      prevStatus,
      nextStatus,
      title,
      task,
      lastUserMessage,
      projectPath,
      projectName,
    }) {
      const settings = deps.getNotificationSettings();
      if (!settings.enabled) return;

      const transition = classifyTransition(prevStatus, nextStatus);
      if (!transition) return;
      if (!settings[transition.settingsKey]) return;

      const debounceKey = `${sessionId}:${transition.settingsKey}`;
      const now = Date.now();
      const last = lastNotified.get(debounceKey);
      if (last !== undefined && now - last < DEBOUNCE_MS) return;
      lastNotified.set(debounceKey, now);

      const label = toolLabel(tool);
      const projectLabel = notificationProjectLabel(projectName, projectPath);
      const notification = new Notification({
        title: projectLabel
          ? `${label} ${transition.titleZh} · ${projectLabel}`
          : `${label} ${transition.titleZh}`,
        body: buildNotificationBody({ lastUserMessage, title, task, nextStatus, projectLabel }),
        silent: true,
      });

      notification.on("click", () => {
        const win = deps.getMainWindow();
        if (win && !win.isDestroyed()) {
          win.show();
          win.focus();
          win.webContents.send("codepal:focus-session", sessionId);
        }
      });

      notification.show();

      if (settings.soundEnabled) {
        const soundPath = `/System/Library/Sounds/${transition.sound}.aiff`;
        execFile("afplay", [soundPath], (err) => {
          if (err) {
            console.warn("[CodePal Notification] sound playback failed:", err.message);
          }
        });
      }
    },

    onPendingActionCreated({ sessionId, tool, pendingCount, title, task, projectPath, projectName }) {
      const settings = deps.getNotificationSettings();
      if (!settings.enabled) return;

      // 仅在通知功能整体开启时触发（复用 waiting 设置键作为审批通知开关）
      if (!settings.waiting) return;

      const debounceKey = `${sessionId}:pending_action`;
      const now = Date.now();
      const last = lastNotified.get(debounceKey);
      if (last !== undefined && now - last < DEBOUNCE_MS) return;
      lastNotified.set(debounceKey, now);

      const label = toolLabel(tool);
      const projectLabel = notificationProjectLabel(projectName, projectPath);
      const body =
        pendingCount === 1
          ? "需要你的审批"
          : `${pendingCount} 条操作需要你的审批`;
      const titleText = projectLabel
        ? `${label} · ${projectLabel} · ${title ?? task ?? "未知会话"}`
        : `${label} · ${title ?? task ?? "未知会话"}`;

      const notification = new Notification({
        title: titleText,
        body: prefixProject(body, projectLabel),
        silent: true,
      });

      notification.on("click", () => {
        const win = deps.getMainWindow();
        if (win && !win.isDestroyed()) {
          win.show();
          win.focus();
          win.webContents.send("codepal:focus-session", sessionId);
        }
      });

      notification.show();

      if (settings.soundEnabled) {
        const soundPath = `/System/Library/Sounds/Ping.aiff`;
        execFile("afplay", [soundPath], (err) => {
          if (err) {
            console.warn("[CodePal Notification] sound playback failed:", err.message);
          }
        });
      }
    },

    onQuotaAlert(alert) {
      const settings = deps.getNotificationSettings();
      if (!settings.enabled || settings.quotaAlerts === false) return;

      const debounceKey = `quota:${alert.provider}:${alert.windowId}:${alert.kind}`;
      const now = Date.now();
      const last = lastNotified.get(debounceKey);
      if (last !== undefined && now - last < 5 * 60_000) return;
      lastNotified.set(debounceKey, now);

      const providerName = QUOTA_PROVIDER_NAMES[alert.provider];
      const pct = `${Math.round(alert.remainingPercent)}%`;
      const isLow = alert.kind === "low";
      const title = isLow
        ? `${providerName} 额度偏低 (${pct})`
        : `${providerName} 额度已重置 (${pct})`;
      const body = isLow
        ? `${alert.label} 仅剩 ${pct}，建议关注燃速或切换其他 Agent。`
        : `${alert.label} 已恢复至 ${pct}，可以继续使用。`;

      const notification = new Notification({
        title,
        body,
        silent: true,
      });

      notification.on("click", () => {
        const win = deps.getMainWindow();
        if (win && !win.isDestroyed()) {
          win.show();
          win.focus();
          win.webContents.send("codepal:navigate-view", "quotas");
        }
      });

      notification.show();

      if (settings.soundEnabled) {
        const sound = isLow ? "Sosumi" : "Glass";
        execFile("afplay", [`/System/Library/Sounds/${sound}.aiff`], (err) => {
          if (err) {
            console.warn("[CodePal Notification] sound playback failed:", err.message);
          }
        });
      }
    },
  };
}
