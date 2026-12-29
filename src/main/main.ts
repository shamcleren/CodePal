import { createOrcaMcp, orcaRunner } from "./integrations/orcaOwnerMcp";
import { configureOwnerMcp } from "./integrations/ownerMcp";
import { BrowserWindow, Tray, app, clipboard, dialog, ipcMain, shell } from "electron";
import fs from "node:fs";
import os from "node:os";
import { Worker } from "node:worker_threads";
import type { OwnerSnapshot } from "../shared/ownerDashboard";
import path from "node:path";
import {
  type AppSettings,
  type AppSettingsPatch,
} from "../shared/appSettings";
import { createActionResponseTransport } from "./actionResponse/createActionResponseTransport";
import { generateHtmlReport } from "./report/generateHtmlReport";
import { deriveAnalyticsWorkHealth } from "../shared/analyticsWorkHealth";
import { buildTraySessionSnapshot, type TraySessionSnapshot } from "../shared/traySessions";
import { deriveWorkItems } from "../shared/workItems";
import { dispatchActionResponse } from "./actionResponse/dispatchActionResponse";
import type { ActionResponseResult } from "./actionResponse/dispatchActionResponse";
import { buildProviderGatewayStatus } from "./gateway/providerGatewayStatus";
import { restoreRetiredGatewayClients } from "./gateway/providerGatewayClientSetup";
import { normalizeAppPath } from "./hook/commandBuilder";
import { HOOK_CLI_NOT_HOOK_MODE, runHookCli } from "./hook/runHookCli";
import { lineToSessionEvent, lineToUsageSnapshot } from "./ingress/hookIngress";
import { createIntegrationService } from "./integrations/integrationService";
import { auditAgentEnvironment } from "./integrations/environmentAuditService";
import { createOtlpReceiver } from "./otel/otlpReceiver";
import { createOtlpExporter, mergeSessionExportBundle } from "./otel/otlpExporter";
import { ensureAgentWrapperFiles } from "./integrations/agentWrappers";
import { createIpcHub } from "./ipc/ipcHub";
import { startTcpListener } from "./ipc/startTcpListener";
import { createSessionBroadcastScheduler } from "./session/createSessionBroadcastScheduler";
import { createSettingsService } from "./settings/settingsService";
import { resolveTemplateSettingsPath, resolveWritableSettingsPath } from "./settings/settingsPath";
import { analyzeSessionActivity } from "./history/sessionActivityAnalysis";
import { createSessionStore } from "./session/sessionStore";
import { startSessionWatchers } from "./sessionWatchersBootstrap";
import { createQuotaTrayIcon, createTray } from "./tray/createTray";
import {
  formatTraySessionTitle,
  formatTraySessionTooltipLine,
} from "./tray/trayStatusTitle";
import { createFloatingWindow, ensureWindowWithinWorkArea } from "./window/createFloatingWindow";
import {
  createTrayPopoverWindow,
  positionTrayPopoverWindow,
  showTrayPopoverWindow,
  TRAY_POPOVER_BLUR_DEBOUNCE_MS,
} from "./window/createTrayPopoverWindow";
import { shouldApplyHistorySettingsAtRuntime } from "./settings/settingsChange";
import type { SessionRecord } from "../shared/sessionTypes";
import {
  SESSION_PENDING_ACTION_RESPONSE_ENABLED,
  isSessionJumpTarget,
} from "../shared/sessionTypes";
import type { AppUpdateState } from "../shared/updateTypes";
import type { QuotaMenuDisplay } from "../shared/accountQuotaTypes";
import type { SessionUsage, UsageOverview } from "../shared/usageTypes";
import type { TokenTrendGranularity } from "../shared/analyticsTypes";
import type { AppLocale, ResolvedLocale } from "../shared/i18nTypes";
import { createUsageSnapshotCache, hydrateUsageStoreFromCache } from "./usage/usageSnapshotCache";
import { tokenUsageWriteFromUsageSnapshot } from "./usage/usageSnapshotTokenUsage";
import { createUsageStore } from "./usage/usageStore";
import { registerAccountQuotaIpc } from "./usage/accountQuotaRuntime";
import { claudeSnapshotToAccountQuotaReading } from "./usage/claudeAccountQuota";
import {
  scheduleMacShipItKickstart,
  schedulePendingMacShipItKickstart,
} from "./update/macShipItKickstart";
import { createUpdateService } from "./update/updateService";
import {
  applyHistorySettingsAtRuntime,
  createAppHistoryStore,
  createDeferredHistoryWriter,
  queueAcceptedSessionEventWrite,
  registerHistoryIpcHandlers,
} from "./history/historyRuntime";
import { summarizePricingCoverage } from "./history/historyStore";
import { runUsageBackfillAsync } from "./history/usageBackfill";
import {
  antigravityDataRoots,
  createAntigravitySubagentResolver,
  createAntigravityUsageRefresher,
} from "./antigravity/antigravityUsage";
import {
  ANTIGRAVITY_TRANSCRIPT_OFFSET_KEY_PREFIX,
  antigravityTranscriptOffset,
  createAntigravityTranscriptSync,
} from "./antigravity/antigravityTranscript";
import { createMagpieUsageRefresher, magpieUsageFilePath } from "./magpie/magpieUsage";
import { installMainProcessFileLogger } from "./logging/appLogger";
import { createNotificationService } from "./notification/notificationService";
import type { NotificationService } from "./notification/notificationService";
import { syncModelPricingFromRemote } from "./pricing/modelPricingSync";
import { createSessionJumpService } from "./jump/sessionJumpService";
import { createGitContextService } from "./git/gitContextService";
import { createTerminalTextSender } from "./terminal/terminalTextSender";
import { createActionBroker } from "./session/actionBroker";
import { resolveSessionCapabilities } from "../shared/capabilityResolver";
import {
  applyAccessoryActivationPolicy,
  shouldUseAccessoryActivationPolicy,
} from "./window/nonInteractiveWindowPolicy";

let notificationServiceRef: NotificationService | null = null;
const sessionJumpService = createSessionJumpService();
const gitContextService = createGitContextService();
const terminalTextSender = createTerminalTextSender();
const sessionStore = createSessionStore({
  onStatusChange: (change) => {
    notificationServiceRef?.onSessionStateChange(change);
  },
  onPendingActionCreated: (params) => {
    notificationServiceRef?.onPendingActionCreated(params);
  },
});
const actionBroker = createActionBroker({
  sessionStore,
  jumpService: sessionJumpService,
  terminalTextSender,
  openPath: (target: string) => shell.openPath(target),
});
const usageStore = createUsageStore();
const actionResponseTransport = createActionResponseTransport(process.env);
const requestedHomeDir = process.env.CODEPAL_HOME_DIR?.trim() || "";

if (requestedHomeDir) {
  app.setPath("home", requestedHomeDir);
  app.setPath("userData", path.join(requestedHomeDir, "Library", "Application Support", "CodePal"));
}

let mainWindow: BrowserWindow | null = null;
let mainWindowReady = false;
let pendingMainWindowShow = false;
let trayPopoverWindow: BrowserWindow | null = null;
let lastTrayPopoverAutoHideAt = 0;
let tray: Tray | null = null;
let trayQuotaImageKey = "[]";
let traySessionTitle = "";
let latestTraySessionSnapshot: TraySessionSnapshot | null = null;
let trayUsageBySession = new Map<string, SessionUsage>();
let nextTrayFollowUpAt = Infinity;
let latestQuotaTooltip = "CodePal";
let latestSessionTooltipLine: string | null = null;
let lastTrayTooltipText = "";
let trayLocale: "zh-CN" | "en" = "en";
let latestQuotaMenuDisplay: QuotaMenuDisplay | null = null;
let mainWindowNeedsSessionSync = false;
let mainWindowNeedsUsageSync = false;
let mainWindowNeedsQuotaSync = false;
let trayPopoverNeedsQuotaSync = false;
let accountQuotaRuntime: ReturnType<typeof registerAccountQuotaIpc> | undefined;
let pendingExpirySweepTimer: ReturnType<typeof setInterval> | null = null;
let sessionWatchers: ReturnType<typeof startSessionWatchers> | null = null;
let otlpReceiver: ReturnType<typeof createOtlpReceiver> | null = null;
let otlpExporter: ReturnType<typeof createOtlpExporter> | null = null;
let historyStore: ReturnType<typeof createAppHistoryStore> | null = null;
let historyWriter: ReturnType<typeof createDeferredHistoryWriter> | null = null;
let usageBackfillAbortController: AbortController | null = null;
let usageBackfillTimer: ReturnType<typeof setTimeout> | null = null;
let modelPricingSyncTimer: ReturnType<typeof setInterval> | null = null;
const MODEL_PRICING_SYNC_INTERVAL_MS = 8 * 60 * 60 * 1000;
const CODEPAL_BUNDLE_IDENTIFIER = "ai.shamcleren.codepal";
const debugCodex = process.env.CODEPAL_DEBUG_CODEX === "1";
const silentE2E = process.env.CODEPAL_E2E_SILENT === "1";
const useAccessoryActivationPolicy = shouldUseAccessoryActivationPolicy({
  argv: process.argv,
  env: process.env,
  platform: process.platform,
});

// Hook 入口已并入应用可执行文件；这里只保留一个可推导 legacy 路径形态的根目录。
function resolveHookScriptsRoot() {
  return app.getAppPath();
}

function shouldSendToMainWindow(win: BrowserWindow | null): win is BrowserWindow {
  return Boolean(win && !win.isDestroyed() && (silentE2E || (win.isVisible() && !win.isMinimized())));
}

function shouldSendToTrayPopover(win: BrowserWindow | null): win is BrowserWindow {
  return Boolean(win && !win.isDestroyed() && win.isVisible());
}

function syncTrayTooltip() {
  if (!tray || tray.isDestroyed()) return;
  const parts = [latestSessionTooltipLine, latestQuotaTooltip && latestQuotaTooltip !== "CodePal" ? latestQuotaTooltip : null]
    .filter((item): item is string => Boolean(item));
  const nextTooltip = parts.length > 0 ? parts.join("\n\n") : "CodePal";
  if (nextTooltip !== lastTrayTooltipText) {
    tray.setToolTip(nextTooltip);
    lastTrayTooltipText = nextTooltip;
  }
}

function updateTraySessions(sessions: SessionRecord[], now = Date.now(), forceSendPopover = false) {
  if (!tray || tray.isDestroyed()) return;
  const { snapshot, nextFollowUpAt } = buildTraySessionSnapshot(sessions, trayUsageBySession, now);
  latestTraySessionSnapshot = snapshot;
  nextTrayFollowUpAt = nextFollowUpAt;
  const summary = { running: snapshot.runningCount, attention: snapshot.attention.length };
  latestSessionTooltipLine = formatTraySessionTooltipLine(summary, trayLocale);
  if (process.platform === "darwin") {
    const nextTitle = formatTraySessionTitle(summary);
    if (nextTitle !== traySessionTitle) {
      tray.setTitle(nextTitle, { fontType: "monospacedDigit" });
      traySessionTitle = nextTitle;
    }
  }
  syncTrayTooltip();
  if (
    trayPopoverWindow &&
    !trayPopoverWindow.isDestroyed() &&
    (forceSendPopover || trayPopoverWindow.isVisible())
  ) {
    trayPopoverWindow.webContents.send("codepal:tray-sessions", snapshot);
  }
}

function flushMainWindowPendingSync(win: BrowserWindow) {
  if (!shouldSendToMainWindow(win)) return;
  if (mainWindowNeedsSessionSync) {
    mainWindowNeedsSessionSync = false;
    win.webContents.send("codepal:sessions", sessionStore.getSessions());
  }
  if (mainWindowNeedsUsageSync) {
    mainWindowNeedsUsageSync = false;
    win.webContents.send("codepal:usage-overview", usageOverviewForRenderer(historyStore));
  }
  if (mainWindowNeedsQuotaSync && latestQuotaMenuDisplay) {
    mainWindowNeedsQuotaSync = false;
    win.webContents.send("codepal:quota-menu-display", latestQuotaMenuDisplay);
  }
}

function broadcastSessions() {
  const payload: SessionRecord[] = sessionStore.getSessions();
  if (debugCodex) {
    console.log(
      "[CodePal Sessions] broadcast",
      payload.length,
      payload.map((session) => `${session.tool}:${session.status}:${session.id}`),
    );
  }
  updateTraySessions(payload);
  const win = mainWindow;
  if (shouldSendToMainWindow(win)) {
    mainWindowNeedsSessionSync = false;
    win.webContents.send("codepal:sessions", payload);
  } else if (win && !win.isDestroyed()) {
    mainWindowNeedsSessionSync = true;
  }
}

const sessionBroadcastScheduler = createSessionBroadcastScheduler(broadcastSessions, 100);

function broadcastUsageOverview() {
  const payload = usageOverviewForRenderer(historyStore);
  trayUsageBySession = new Map(payload.sessions.map((entry) => [entry.sessionId, entry]));
  if (tray && !tray.isDestroyed() && shouldSendToTrayPopover(trayPopoverWindow)) {
    updateTraySessions(sessionStore.getSessions());
  }
  const win = mainWindow;
  if (shouldSendToMainWindow(win)) {
    mainWindowNeedsUsageSync = false;
    win.webContents.send("codepal:usage-overview", payload);
  } else if (win && !win.isDestroyed()) {
    mainWindowNeedsUsageSync = true;
  }
}

const usageBroadcastScheduler = createSessionBroadcastScheduler(broadcastUsageOverview, 150);

function usageOverviewForRenderer(currentHistoryStore: ReturnType<typeof createAppHistoryStore> | null) {
  const payload: UsageOverview = usageStore.getOverview();
  if (currentHistoryStore) {
    try {
      payload.pricing = currentHistoryStore.getModelPricing();
    } catch (error) {
      if (!(error instanceof Error) || error.message !== "History store is closed") {
        throw error;
      }
    }
  }
  return payload;
}

function broadcastUpdateState(state: AppUpdateState) {
  for (const win of [mainWindow, trayPopoverWindow]) {
    if (win && !win.isDestroyed()) {
      win.webContents.send("codepal:update-state", state);
    }
  }
}

function sweepExpiredPendingActions() {
  const now = Date.now();
  const pendingChanged = sessionStore.expireStalePendingActions(now);
  const staleActiveChanged = sessionStore.demoteStaleActiveSessions(now);
  const staleSessionsChanged = sessionStore.expireStaleSessions(now);
  const changed = pendingChanged || staleActiveChanged || staleSessionsChanged;
  if (changed) {
    sessionBroadcastScheduler.request();
  } else if (now >= nextTrayFollowUpAt) {
    updateTraySessions(sessionStore.getSessions(), now);
  }
}

function defaultReportTrendGranularity(startMs: number, endMs: number): TokenTrendGranularity {
  const durationMs = Math.max(1, endMs - startMs);
  if (durationMs <= 24 * 60 * 60 * 1000) return "minute";
  if (durationMs <= 45 * 24 * 60 * 60 * 1000) return "hour";
  return "day";
}

function resolveReportLocale(setting: AppLocale, systemLocale: string | undefined): ResolvedLocale {
  if (setting === "en" || setting === "zh-CN") return setting;
  return systemLocale?.toLowerCase().startsWith("zh") ? "zh-CN" : "en";
}

function formatPricingUpdatedAt(pricingUpdatedAt: string | null, pricingHistory: { effectiveFrom: number }[]): string | undefined {
  if (typeof pricingUpdatedAt === "string" && pricingUpdatedAt.trim()) {
    return pricingUpdatedAt;
  }
  let latest = 0;
  for (const row of pricingHistory) {
    if (row.effectiveFrom > latest) {
      latest = row.effectiveFrom;
    }
  }
  return latest > 0 ? new Date(latest).toISOString() : undefined;
}

function applyHistorySettingsAtRuntimeSafely(
  currentHistoryStore: ReturnType<typeof createAppHistoryStore>,
  settings: Pick<AppSettings, "history">,
) {
  try {
    applyHistorySettingsAtRuntime(currentHistoryStore, settings);
  } catch (error) {
    console.error(
      "[CodePal History] failed to apply runtime settings:",
      error instanceof Error ? error.message : String(error),
    );
  }
}

function wireActionResponseIpc(
  settingsService: ReturnType<typeof createSettingsService>,
  integrationService: ReturnType<typeof createIntegrationService>,
  updateService: ReturnType<typeof createUpdateService>,
  currentHistoryStore: ReturnType<typeof createAppHistoryStore> | null,
  usageSnapshotCache?: ReturnType<typeof createUsageSnapshotCache>,
) {
  ipcMain.handle("codepal:get-sessions", () => {
    const sessions = sessionStore.getSessions();
    if (debugCodex) {
      console.log(
        "[CodePal Sessions] get-sessions",
        sessions.length,
        sessions.map((session) => `${session.tool}:${session.status}:${session.id}`),
      );
    }
    return sessions;
  });
  ipcMain.handle("codepal:get-tray-sessions", () => latestTraySessionSnapshot);
  ipcMain.handle("codepal:clear-session-history", () => {
    sessionStore.clearHistorySessions();
    const sessions = sessionStore.getSessions();
    sessionBroadcastScheduler.request();
    return sessions;
  });
  ipcMain.handle("codepal:get-project-git-statuses", (_event, projectPaths: unknown) => {
    const safePaths = Array.isArray(projectPaths)
      ? projectPaths.filter((item): item is string => typeof item === "string")
      : [];
    return gitContextService.getProjectGitStatuses(safePaths);
  });
  ipcMain.handle(
    "codepal:get-project-daily-git-activity",
    (_event, projectPaths: unknown, startMs: unknown, endMs: unknown) => {
      const safePaths = Array.isArray(projectPaths)
        ? projectPaths.filter((item): item is string => typeof item === "string")
        : [];
      if (
        typeof startMs !== "number" ||
        typeof endMs !== "number" ||
        !Number.isFinite(startMs) ||
        !Number.isFinite(endMs) ||
        endMs < startMs
      ) {
        return [];
      }
      return gitContextService.getProjectDailyGitActivity(safePaths, startMs, endMs);
    },
  );
  accountQuotaRuntime = registerAccountQuotaIpc({
    preferencesPath: path.join(app.getPath("userData"), "quota-menu-pins.json"),
    locale: () => resolveReportLocale(settingsService.getSettings().locale, app.getLocale()),
    readClaudeQuota: () => {
      const statusLineReady = Boolean(
        integrationService
          .getAgentDiagnostics("claude")
          .checks?.some((check) => check.id === "statusLine" && check.ok),
      );
      const liveClaude = usageStore
        .getOverview()
        .sessions.find((session) => session.agent === "claude" && session.rateLimit);
      if (liveClaude?.rateLimit) {
        return claudeSnapshotToAccountQuotaReading(
          {
            agent: "claude",
            sessionId: liveClaude.sessionId,
            source: "statusline-derived",
            updatedAt: liveClaude.updatedAt,
            rateLimit: liveClaude.rateLimit,
          },
          { statusLineReady },
        );
      }
      return claudeSnapshotToAccountQuotaReading(usageSnapshotCache?.loadClaudeRateLimitSnapshot(), {
        statusLineReady,
      });
    },
    onQuotaAlert: (alert) => {
      notificationServiceRef?.onQuotaAlert?.(alert);
    },
    history: {
      record: (samples) => {
        if (currentHistoryStore && settingsService.getSettings().history.persistenceEnabled) {
          currentHistoryStore.writeQuotaSamples(samples);
        }
      },
      read: (startMs, endMs) => {
        const enabled = Boolean(currentHistoryStore) && settingsService.getSettings().history.persistenceEnabled;
        return { enabled, samples: enabled && currentHistoryStore ? currentHistoryStore.getQuotaSamples(startMs, endMs) : [] };
      },
    },
    onMenuQuotaChange: (display) => {
      latestQuotaMenuDisplay = display;
      if (shouldSendToMainWindow(mainWindow)) {
        mainWindowNeedsQuotaSync = false;
        mainWindow.webContents.send("codepal:quota-menu-display", display);
      } else if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindowNeedsQuotaSync = true;
      }
      if (shouldSendToTrayPopover(trayPopoverWindow)) {
        trayPopoverNeedsQuotaSync = false;
        trayPopoverWindow.webContents.send("codepal:quota-menu-display", display);
      } else if (trayPopoverWindow && !trayPopoverWindow.isDestroyed()) {
        trayPopoverNeedsQuotaSync = true;
      }
      if (!tray || tray.isDestroyed()) return;
      const { groups, tooltip } = display;
      if (process.platform === "darwin") {
        const key = JSON.stringify(groups);
        if (key !== trayQuotaImageKey) {
          tray.setImage(createQuotaTrayIcon(groups));
          trayQuotaImageKey = key;
        }
      }
      latestQuotaTooltip = tooltip;
      syncTrayTooltip();
    },
  });
  ipcMain.handle("codepal:open-main-workspace", (_event, payload: unknown) => {
    const target = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    showMainWorkspaceWindow({
      openSettings: target.openSettings === true,
      sessionId: typeof target.sessionId === "string" && target.sessionId ? target.sessionId : undefined,
      view: typeof target.view === "string" && target.view ? target.view : undefined,
    });
  });
  ipcMain.handle("codepal:get-usage-overview", () => {
    return usageOverviewForRenderer(currentHistoryStore);
  });
  ipcMain.handle(
    "codepal:get-token-stats",
    (
      _event,
      startMs: number,
      endMs: number,
      agentOrFilters?: string | import("../shared/usageTypes").TokenStatsFilters,
    ) => {
      if (!currentHistoryStore) {
        return {
          daily: [],
          byProject: [],
          byModel: [],
          byAgent: [],
          topSessions: [],
          importStatus: {
            completedAt: null,
            claudeRowsImported: 0,
            codexRowsImported: 0,
            antigravityRowsImported: 0,
            lastError: null,
          },
          pricing: [],
        };
      }
      const pricingHistory = currentHistoryStore.getModelPricingHistory();
      const pricingUpdatedAt = formatPricingUpdatedAt(
        currentHistoryStore.getPricingManifestUpdatedAt(),
        pricingHistory,
      );
      const byModel = currentHistoryStore.getTokenUsageByModel(startMs, endMs, agentOrFilters);
      return {
        daily: currentHistoryStore.getTokenUsageDailyStats(startMs, endMs, agentOrFilters),
        byProject: currentHistoryStore.getTokenUsageByProject(startMs, endMs, agentOrFilters),
        byModel,
        byAgent: currentHistoryStore.getTokenUsageByAgent(startMs, endMs, agentOrFilters),
        topSessions: currentHistoryStore.getTopTokenUsageSessions(startMs, endMs, agentOrFilters, 10),
        importStatus: currentHistoryStore.getUsageImportStatus(),
        pricing: currentHistoryStore.getModelPricing(),
        pricingCoverage: summarizePricingCoverage(byModel),
        pricingUpdatedAt,
        pricingHistory,
        pricingChangeEvents: currentHistoryStore.getPricingChangeEvents(startMs, endMs),
      };
    },
  );
  ipcMain.handle(
    "codepal:get-token-trend",
    (
      _event,
	      startMs: number,
	      endMs: number,
	      granularity: import("../shared/analyticsTypes").TokenTrendGranularity,
	      filters?: { agent?: string; model?: string; projectPath?: string },
    ) => {
      if (!currentHistoryStore) {
        return { granularity, points: [], sourcePointCount: 0 };
      }
      const points = currentHistoryStore.getTokenUsageTrend(
        startMs,
        endMs,
        granularity,
        filters,
      );
      return {
        granularity,
        points,
        sourcePointCount: points.length,
        pricingChangeEvents: currentHistoryStore.getPricingChangeEvents(startMs, endMs),
      };
    },
  );
  let pendingOwner: Promise<OwnerSnapshot> | undefined;
  ipcMain.handle("codepal:get-owner-dashboard", () => {
    if (pendingOwner) return pendingOwner;
    const workerData = {
      dir: path.join(app.getPath("home"), "Library", "Application Support", "Orca"),
      history: currentHistoryStore ? path.join(app.getPath("userData"), "history.sqlite") : null,
      pricing: currentHistoryStore?.getModelPricing() ?? [],
      prices: currentHistoryStore?.getModelPricingHistory() ?? [],
    };
    pendingOwner = new Promise<OwnerSnapshot>((resolve, reject) => {
      const worker = new Worker(new URL("./owner-worker.js", import.meta.url), { workerData });
      const timeout = setTimeout(() => void worker.terminate(), 15_000);
      worker.once("message", resolve);
      worker.once("error", reject);
      worker.once("exit", () => {
        clearTimeout(timeout);
        reject(new Error("Owner snapshot unavailable"));
      });
    }).finally(() => { pendingOwner = undefined; });
    return pendingOwner;
  });
  ipcMain.handle("codepal:get-session-activity-analysis", (_event, id: unknown) => {
    if (typeof id !== "string" || !id) throw new Error("Missing session ID");
    const liveItems = sessionStore.getSession(id)?.activityItems;
    return currentHistoryStore?.getSessionActivityAnalysis(id, liveItems) ?? analyzeSessionActivity([], liveItems);
  });
  ipcMain.handle(
    "codepal:get-ranked-usage-sessions",
    (
      _event,
      startMs: number,
      endMs: number,
      order: unknown,
      page: number,
      filters?: import("../shared/sessionAnalysisTypes").SessionRankFilters,
    ) => {
      if (
        !Number.isFinite(startMs) ||
        !Number.isFinite(endMs) ||
        !Number.isSafeInteger(page) ||
        page < 0 ||
        (order !== "tokens" && order !== "requests" && order !== "cost")
      ) {
        throw new Error("Invalid session ranking query");
      }
      return (
        currentHistoryStore?.getRankedUsageSessions(startMs, endMs, order, page, filters) ?? {
          rows: [],
          count: 0,
          metricTotal: 0,
        }
      );
    },
  );
  ipcMain.handle("codepal:get-session-token-usage", (_event, sessionId: unknown) => {
    if (typeof sessionId !== "string" || !sessionId) {
      return { persisted: [], pricing: [] };
    }
    const persisted = currentHistoryStore?.getSessionTokenUsage(sessionId) ?? [];
    const liveEntry = usageStore.getOverview().sessions.find((s) => s.sessionId === sessionId);
    const live = liveEntry
      ? {
          tokens: liveEntry.tokens,
          context: liveEntry.context,
          cost: liveEntry.cost,
          model: liveEntry.model,
          completeness: liveEntry.completeness,
        }
      : undefined;
    const pricing = currentHistoryStore?.getModelPricing() ?? [];
    return { persisted, live, pricing };
  });
  ipcMain.handle("codepal:get-model-pricing", () => {
    if (!currentHistoryStore) return [];
    return currentHistoryStore.getModelPricing();
  });
  ipcMain.handle("codepal:upsert-model-pricing", (_event, pricing) => {
    if (!currentHistoryStore) return;
    currentHistoryStore.upsertModelPricing(pricing);
  });
  const orcaMcp = createOrcaMcp(orcaRunner(app.getPath("home"),!!requestedHomeDir));
  function mcpRuntime(event:Electron.IpcMainInvokeEvent) {
    if (event.sender !== mainWindow?.webContents) throw new Error("Main window required");
    const root = normalizeAppPath(app.getAppPath()) ?? app.getAppPath();
    return {
      home:app.getPath("home"), executable:process.execPath,
      script:app.isPackaged ? path.join(process.resourcesPath,"owner-mcp.cjs") : path.join(root,"out","tools","owner-mcp.cjs"),
      codexHome:requestedHomeDir ? undefined : process.env.CODEX_HOME,
      claudeHome:requestedHomeDir ? undefined : process.env.CLAUDE_CONFIG_DIR,
    };
  }
  ipcMain.handle("codepal:owner-mcp", (event,request)=>configureOwnerMcp(mcpRuntime(event),request));
  ipcMain.handle("codepal:orca-mcp", (event,request)=>orcaMcp(mcpRuntime(event),request));
  ipcMain.handle("codepal:test-owner-mcp", async event=>{
    const runtime = mcpRuntime(event);
    const { testOwnerMcp } = await import("./integrations/testOwnerMcp");
    return testOwnerMcp(runtime);
  });
  ipcMain.handle("codepal:get-environment-audit", () => {
    const auditHomeDir = process.env.CODEPAL_HOME_DIR?.trim() || app.getPath("home");
    const persisted = currentHistoryStore ? currentHistoryStore.getPersistedCoverageStats() : undefined;
    return auditAgentEnvironment({ homeDir: auditHomeDir, persisted });
  });
  ipcMain.handle("codepal:get-otlp-status", () => {
    const cfg = settingsService.getSettings().otlpReceiver;
    return (
      otlpReceiver?.getStatus() ?? {
        enabled: cfg.enabled,
        listening: false,
        endpoint: `http://127.0.0.1:${cfg.port}`,
        port: cfg.port,
        acceptedSpans: 0,
        acceptedLogs: 0,
        acceptedMetrics: 0,
      }
    );
  });
  ipcMain.handle("codepal:get-otlp-exporter-status", () => {
    const cfg = settingsService.getSettings().otlpExporter;
    return (
      otlpExporter?.getStatus() ?? {
        enabled: cfg.enabled,
        configured: false,
        resolvedEndpoint: "",
        exportedTraces: 0,
        exportedSpans: 0,
        pendingSessions: 0,
      }
    );
  });
  ipcMain.handle("codepal:test-otlp-exporter", async (_event, override: unknown) => {
    if (!otlpExporter) {
      return { ok: false, resolvedEndpoint: "", error: "OTLP exporter not initialized" };
    }
    const patch =
      override && typeof override === "object"
        ? (override as Partial<import("../shared/appSettings").OtlpExporterSettings>)
        : undefined;
    return otlpExporter.testConnection(patch);
  });
  ipcMain.handle("codepal:sync-otlp-exporter", async (_event, payload: unknown) => {
    if (!otlpExporter) {
      return {
        ok: false,
        sessionsScanned: 0,
        exportedTraces: 0,
        exportedSpans: 0,
        error: "OTLP exporter not initialized",
      };
    }
    const obj = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const limit =
      typeof obj.limit === "number" && Number.isFinite(obj.limit)
        ? Math.max(1, Math.min(100, Math.round(obj.limit)))
        : 20;
    const override =
      obj.settings && typeof obj.settings === "object"
        ? (obj.settings as Partial<import("../shared/appSettings").OtlpExporterSettings>)
        : undefined;
    return otlpExporter.syncRecentSessions(limit, override);
  });
  ipcMain.handle("codepal:get-session-stats", (_event, startMs: number, endMs: number) => {
    if (!currentHistoryStore) return [];
    return currentHistoryStore.getSessionStats(startMs, endMs);
  });
  ipcMain.handle(
    "codepal:get-tool-observability",
    (_event, startMs: unknown, endMs: unknown, filters?: { agent?: string; projectPath?: string }) => {
      if (
        !currentHistoryStore ||
        typeof startMs !== "number" ||
        typeof endMs !== "number" ||
        !Number.isFinite(startMs) ||
        !Number.isFinite(endMs) ||
        endMs < startMs
      ) {
        return { totalCalls: 0, totalErrors: 0, mcpCalls: 0, mcpErrors: 0, tools: [] };
      }
      return currentHistoryStore.getGlobalToolObservability(startMs, endMs, filters ?? {});
    },
  );
  ipcMain.handle("codepal:generate-html-report", (_event, startMs: number, endMs: number, reportOptions?: import("../main/report/generateHtmlReport").ReportRedactionOptions) => {
    if (!currentHistoryStore) return "";
    const startDate = new Date(startMs).toISOString().slice(0, 10);
    const endDate = new Date(endMs).toISOString().slice(0, 10);
    const agent = reportOptions?.agent;
    const model = reportOptions?.model;
    const locale = reportOptions?.locale ?? resolveReportLocale(settingsService.getSettings().locale, app.getLocale());
    const granularity = reportOptions?.trendGranularity ?? defaultReportTrendGranularity(startMs, endMs);
    const trendPoints = currentHistoryStore.getTokenUsageTrend(startMs, endMs, granularity, {
      agent,
      model,
      projectPath: reportOptions?.projectPath,
    });
    const durationMs = Math.max(1, endMs - startMs);
    const previousStartMs = startMs - durationMs;
    const previousEndMs = startMs - 1;
    const pricing = currentHistoryStore.getModelPricing();
    const currentStats = {
      daily: currentHistoryStore.getTokenUsageDailyStats(startMs, endMs, agent),
      byProject: currentHistoryStore.getTokenUsageByProject(startMs, endMs, agent),
      byModel: currentHistoryStore.getTokenUsageByModel(startMs, endMs, agent),
      byAgent: currentHistoryStore.getTokenUsageByAgent(startMs, endMs, agent),
      topSessions: currentHistoryStore.getTopTokenUsageSessions(startMs, endMs, agent, 25),
      importStatus: currentHistoryStore.getUsageImportStatus(),
      pricing,
    };
    const previousStats = {
      daily: currentHistoryStore.getTokenUsageDailyStats(previousStartMs, previousEndMs, agent),
      byModel: currentHistoryStore.getTokenUsageByModel(previousStartMs, previousEndMs, agent),
      byAgent: currentHistoryStore.getTokenUsageByAgent(previousStartMs, previousEndMs, agent),
      topSessions: currentHistoryStore.getTopTokenUsageSessions(previousStartMs, previousEndMs, agent, 25),
      importStatus: currentStats.importStatus,
      pricing,
    };
    const workHealth = deriveAnalyticsWorkHealth({
      workItemList: deriveWorkItems(sessionStore.getSessions()),
      usageOverview: usageStore.getOverview(),
      currentStats,
      previousStats,
      selectedRange: { startMs, endMs },
    });
    const sessionContexts = Object.fromEntries(
      usageStore
        .getOverview()
        .sessions
        .filter((session) => session.context)
        .map((session) => [session.sessionId, session.context]),
    );
    const html = generateHtmlReport({
      startDate,
      endDate,
      sessionStats: currentHistoryStore.getSessionStats(startMs, endMs),
      daily: currentStats.daily,
      byProject: currentStats.byProject,
      byModel: currentStats.byModel,
      byAgent: currentStats.byAgent,
      topSessions: currentStats.topSessions,
      sessionContexts,
      importStatus: currentStats.importStatus,
      trend: { granularity, points: trendPoints, sourcePointCount: trendPoints.length },
      metric: reportOptions?.metric,
      locale,
      workHealth,
      pricing,
      redaction: reportOptions,
    });
    const filePath = path.join(os.tmpdir(), `codepal-report-${Date.now()}.html`);
    fs.writeFileSync(filePath, html, "utf8");
    return filePath;
  });
  ipcMain.handle("codepal:get-app-settings", () => settingsService.getSettings());
  ipcMain.handle("codepal:get-home-dir", () => app.getPath("home"));
  ipcMain.handle("codepal:reload-app-settings", () => {
    const settings = settingsService.reloadSettings();
    if (currentHistoryStore) {
      applyHistorySettingsAtRuntimeSafely(currentHistoryStore, settings);
    }
    return settings;
  });
  ipcMain.handle("codepal:get-app-settings-path", () => settingsService.filePath);
  ipcMain.handle("codepal:update-app-settings", async (_event, payload: unknown) => {
    const previousSettings = settingsService.getSettings();
    const settings = settingsService.updateSettings((payload ?? {}) as AppSettingsPatch);
    trayLocale = resolveReportLocale(settings.locale, app.getLocale());
    updateTraySessions(sessionStore.getSessions());
    if (
      currentHistoryStore &&
      shouldApplyHistorySettingsAtRuntime(previousSettings, settings)
    ) {
      applyHistorySettingsAtRuntimeSafely(currentHistoryStore, settings);
    }
    if (
      otlpReceiver &&
      (previousSettings.otlpReceiver.enabled !== settings.otlpReceiver.enabled ||
        previousSettings.otlpReceiver.port !== settings.otlpReceiver.port)
    ) {
      await otlpReceiver.applyConfig(settings.otlpReceiver);
    }
    if (
      otlpExporter &&
      (previousSettings.otlpExporter.enabled !== settings.otlpExporter.enabled ||
        previousSettings.otlpExporter.endpoint !== settings.otlpExporter.endpoint ||
        previousSettings.otlpExporter.publicKey !== settings.otlpExporter.publicKey ||
        previousSettings.otlpExporter.secretKey !== settings.otlpExporter.secretKey ||
        previousSettings.otlpExporter.redactSecrets !== settings.otlpExporter.redactSecrets)
    ) {
      otlpExporter.applyConfig(settings.otlpExporter);
    }
    return settings;
  });
  ipcMain.handle("codepal:get-update-state", () => updateService.getState());
  ipcMain.handle("codepal:check-for-updates", () => updateService.checkForUpdates());
  ipcMain.handle("codepal:download-update", () => updateService.downloadUpdate());
  ipcMain.handle("codepal:install-update", () => updateService.installUpdate());
  ipcMain.handle("codepal:skip-update-version", () => updateService.skipVersion());
  ipcMain.handle("codepal:clear-skipped-update-version", () => updateService.clearSkippedVersion());
  ipcMain.handle("codepal:get-integration-diagnostics", () =>
    integrationService.getDiagnostics(),
  );
  registerHistoryIpcHandlers({
    ipcMain,
    historyStore: currentHistoryStore,
    getPersistenceEnabled: () => settingsService.getSettings().history.persistenceEnabled,
  });
  ipcMain.handle("codepal:install-integration-hooks", (_event, payload: unknown) => {
    const agentId =
      payload &&
      typeof payload === "object" &&
      typeof (payload as Record<string, unknown>).agentId === "string"
        ? (payload as Record<string, unknown>).agentId
        : "";
    if (
      agentId !== "claude" &&
      agentId !== "cursor" &&
      agentId !== "codebuddy" &&
      agentId !== "codex" &&
      agentId !== "qoder" &&
      agentId !== "qwen" &&
      agentId !== "factory" &&
      agentId !== "antigravity"
    ) {
      throw new Error("unsupported integration agent");
    }
    return integrationService.installHooks(agentId);
  });
  ipcMain.handle("codepal:restore-integration-hooks", (_event, payload: unknown) => {
    const agentId =
      payload &&
      typeof payload === "object" &&
      typeof (payload as Record<string, unknown>).agentId === "string"
        ? (payload as Record<string, unknown>).agentId
        : "";
    if (
      agentId !== "claude" &&
      agentId !== "cursor" &&
      agentId !== "codebuddy" &&
      agentId !== "codex" &&
      agentId !== "qoder" &&
      agentId !== "qwen" &&
      agentId !== "factory" &&
      agentId !== "antigravity"
    ) {
      throw new Error("unsupported integration agent");
    }
    return integrationService.restoreHooks(agentId);
  });
  ipcMain.handle("codepal:open-external-target", async (_event, payload: unknown) => {
    const targetToOpen =
      payload && typeof payload === "object" && typeof (payload as Record<string, unknown>).target === "string"
        ? (payload as Record<string, unknown>).target.trim()
        : "";
    if (!targetToOpen) {
      throw new Error("target is required");
    }
    if (/^https?:\/\//i.test(targetToOpen)) {
      await shell.openExternal(targetToOpen);
      return "";
    }
    return shell.openPath(targetToOpen);
  });
  ipcMain.handle("codepal:write-clipboard-text", (_event, payload: unknown) => {
    const text =
      payload && typeof payload === "object" && typeof (payload as Record<string, unknown>).text === "string"
        ? (payload as Record<string, unknown>).text
        : "";
    clipboard.writeText(text);
  });
  ipcMain.handle("codepal:jump-to-session-target", async (_event, payload: unknown) => {
    const target =
      payload && typeof payload === "object"
        ? (payload as Record<string, unknown>).target
        : undefined;
    if (!isSessionJumpTarget(target)) {
      return { ok: false as const, error: "jump target is required" };
    }
    return sessionJumpService.jumpTo(target);
  });
  ipcMain.on("codepal:action-response", (_event, payload: unknown) => {
    if (!payload || typeof payload !== "object") return;
    const p = payload as Record<string, unknown>;
    const sessionId = typeof p.sessionId === "string" ? p.sessionId : "";
    const actionId = typeof p.actionId === "string" ? p.actionId : "";
    const option = typeof p.option === "string" ? p.option : "";
    if (!sessionId || !actionId || !option) return;

    const emitResult = (result: ActionResponseResult) => {
      const win = mainWindow;
      if (win && !win.isDestroyed()) {
        win.webContents.send("codepal:action-response-result", result);
      }
    };

    if (!SESSION_PENDING_ACTION_RESPONSE_ENABLED) {
      emitResult({
        sessionId,
        actionId,
        option,
        result: "error",
        error: "Action response is disabled in CodePal.",
      });
      return;
    }

    void dispatchActionResponse(
      sessionStore,
      actionResponseTransport,
      broadcastSessions,
      sessionId,
      actionId,
      option,
      emitResult,
    ).catch((err) => {
      console.error("[CodePal] action_response transport error:", err);
    });
  });
  ipcMain.on("codepal:send-message", (_event, payload: unknown) => {
    if (
      typeof payload !== "object" ||
      payload === null ||
      typeof (payload as Record<string, unknown>).sessionId !== "string" ||
      typeof (payload as Record<string, unknown>).text !== "string"
    ) {
      return;
    }
    const { sessionId, text } = payload as { sessionId: string; text: string };
    if (!sessionId || !text) return;

    const emit = (result: "success" | "error", error?: string) => {
      const win = mainWindow;
      if (win && !win.isDestroyed()) {
        win.webContents.send("codepal:send-message-result", { sessionId, result, error });
      }
    };

    const session = sessionStore.getSession(sessionId);
    if (!session) {
      emit("error", "session_not_found");
      return;
    }

    terminalTextSender
      .send(session, text)
      .then((result) => {
        if (result.ok) {
          emit("success");
        } else {
          emit("error", result.error);
        }
      })
      .catch((err) => {
        console.error("[CodePal] send-message error:", err);
        emit("error", err instanceof Error ? err.message : String(err));
      });
  });
  ipcMain.handle("codepal:get-session-capabilities", (_event, sessionId: unknown) => {
    if (typeof sessionId !== "string") return null;
    const session = sessionStore.getSession(sessionId);
    if (!session) return null;
    return resolveSessionCapabilities(session);
  });
  ipcMain.handle("codepal:execute-session-action", async (_event, payload: unknown) => {
    if (!payload || typeof payload !== "object") {
      return { ok: false, action: "unknown", sessionId: "", error: "invalid payload" };
    }
    const p = payload as Record<string, unknown>;
    const sessionId = typeof p.sessionId === "string" ? p.sessionId : "";
    const actionType = typeof p.actionType === "string" ? p.actionType : "";
    const params = (p.payload ?? {}) as Record<string, unknown>;
    if (!sessionId || !actionType) {
      return { ok: false, action: actionType, sessionId, error: "missing sessionId or actionType" };
    }
    const result = await actionBroker.executeAction(
      sessionId,
      actionType as import("../shared/capabilityTypes").SessionActionType,
      {
        text: typeof params.text === "string" ? params.text : undefined,
      },
    );
    sessionStore.addActionLogEntry(sessionId, {
      action: result.action as import("../shared/sessionTypes").ActionLogAction,
      timestamp: Date.now(),
      ok: result.ok,
      error: result.error,
      detail: typeof params.text === "string" ? params.text.slice(0, 80) : undefined,
    });
    if (result.ok) {
      if (
        (actionType === "jump" || actionType === "openRepo") &&
        trayPopoverWindow &&
        !trayPopoverWindow.isDestroyed() &&
        trayPopoverWindow.isVisible()
      ) {
        trayPopoverWindow.hide();
      }
      broadcastSessions();
    }
    return result;
  });
  ipcMain.handle("codepal:delete-session", (_event, sessionId: unknown) => {
    if (typeof sessionId !== "string" || !sessionId) {
      return false;
    }
    sessionStore.addActionLogEntry(sessionId, {
      action: "deleteSession",
      timestamp: Date.now(),
      ok: true,
    });
    const closedInMemory = sessionStore.closeSession(sessionId);
    try {
      historyStore?.deleteSession(sessionId);
    } catch (error) {
      console.error("[CodePal] failed to delete persisted session:", error);
    }
    if (closedInMemory) {
      broadcastSessions();
    }
    return closedInMemory;
  });
}

type MainWindowOpenTarget = {
  openSettings?: boolean;
  sessionId?: string;
  view?: string;
};

function revealMainWindow(win: BrowserWindow) {
  if (win.isDestroyed()) return;
  if (win.isMinimized()) {
    win.restore();
  }
  ensureWindowWithinWorkArea(win);
  if (!win.isVisible()) {
    win.show();
  }
  flushMainWindowPendingSync(win);
  if (process.platform === "darwin" && !silentE2E) {
    app.focus({ steal: true });
  }
  win.focus();
}

function getOrCreateMainWindow(options?: { showOnReady?: boolean }): BrowserWindow {
  if (mainWindow && !mainWindow.isDestroyed()) {
    return mainWindow;
  }
  const win = createFloatingWindow();
  mainWindow = win;
  mainWindowReady = false;
  pendingMainWindowShow = Boolean(options?.showOnReady) && !silentE2E;
  win.on("show", () => {
    flushMainWindowPendingSync(win);
  });
  win.on("restore", () => {
    flushMainWindowPendingSync(win);
  });
  win.on("focus", () => {
    if (trayPopoverWindow && !trayPopoverWindow.isDestroyed() && trayPopoverWindow.isVisible()) {
      trayPopoverWindow.hide();
    }
  });
  win.on("closed", () => {
    mainWindow = null;
    mainWindowReady = false;
    pendingMainWindowShow = false;
    mainWindowNeedsSessionSync = false;
    mainWindowNeedsUsageSync = false;
    mainWindowNeedsQuotaSync = false;
  });
  if (silentE2E) {
    win.setSkipTaskbar(true);
  }
  win.once("ready-to-show", () => {
    mainWindowReady = true;
    if (pendingMainWindowShow && !silentE2E) {
      pendingMainWindowShow = false;
      revealMainWindow(win);
    }
  });
  return win;
}

function showMainWorkspaceWindow(target?: MainWindowOpenTarget): BrowserWindow {
  if (trayPopoverWindow && !trayPopoverWindow.isDestroyed() && trayPopoverWindow.isVisible()) {
    trayPopoverWindow.hide();
  }
  const next = getOrCreateMainWindow({ showOnReady: true });
  if (mainWindowReady || next.isVisible() || !next.webContents.isLoading()) {
    revealMainWindow(next);
  } else {
    pendingMainWindowShow = !silentE2E;
  }
  if (target && (target.openSettings || target.sessionId || target.view)) {
    const deliver = () => {
      if (next.isDestroyed()) return;
      if (target.openSettings === true) {
        next.webContents.send("codepal:open-settings");
      } else if (typeof target.sessionId === "string" && target.sessionId) {
        next.webContents.send("codepal:focus-session", target.sessionId);
      } else if (typeof target.view === "string" && target.view) {
        next.webContents.send("codepal:navigate-view", target.view);
      }
    };
    if (next.webContents.isLoading()) {
      next.webContents.once("did-finish-load", deliver);
    } else {
      deliver();
    }
  }
  return next;
}

function applySilentE2EWindowPolicy() {
  applyAccessoryActivationPolicy(app, useAccessoryActivationPolicy);
}

function resolveUsageBackfillDelayMs() {
  const raw = process.env.CODEPAL_USAGE_BACKFILL_DELAY_MS?.trim();
  if (!raw) {
    return 750;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 750;
}

function scheduleUsageBackfillAfterStartup(options: {
  currentHistoryStore: ReturnType<typeof createAppHistoryStore>;
  homeDir: string;
}) {
  if (usageBackfillAbortController || usageBackfillTimer !== null) {
    return;
  }
  const controller = new AbortController();
  usageBackfillAbortController = controller;
  usageBackfillTimer = setTimeout(() => {
    usageBackfillTimer = null;
    if (controller.signal.aborted || historyStore !== options.currentHistoryStore) {
      if (usageBackfillAbortController === controller) {
        usageBackfillAbortController = null;
      }
      return;
    }
    void runUsageBackfillAsync({
      historyStore: options.currentHistoryStore,
      claudeProjectsPath: path.join(options.homeDir, ".claude", "projects"),
      codexSessionsPath: path.join(options.homeDir, ".codex", "sessions"),
      antigravityRoots: antigravityDataRoots(options.homeDir),
      magpieUsagePath: magpieUsageFilePath(options.homeDir),
      signal: controller.signal,
    })
      .then((status) => {
        if (status.lastError) {
          console.error("[CodePal Usage] history backfill failed:", status.lastError);
        } else if (
          status.claudeRowsImported > 0 ||
          status.codexRowsImported > 0 ||
          (status.antigravityRowsImported ?? 0) > 0
        ) {
          console.log(
            `[CodePal Usage] Backfilled ${status.claudeRowsImported} Claude, ${status.codexRowsImported} Codex, and ${status.antigravityRowsImported ?? 0} Antigravity row(s)`,
          );
          broadcastUsageOverview();
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          console.error("[CodePal Usage] history backfill failed:", error);
        }
      })
      .finally(() => {
        if (usageBackfillAbortController === controller) {
          usageBackfillAbortController = null;
        }
      });
  }, resolveUsageBackfillDelayMs());
}

function runModelPricingSync(options: {
  currentHistoryStore: ReturnType<typeof createAppHistoryStore>;
  settingsService: ReturnType<typeof createSettingsService>;
}) {
  const settings = options.settingsService.getSettings();
  const remoteUrl = settings.pricing.remoteUrl;
  void syncModelPricingFromRemote({
    bundledDefault: true,
    remoteUrl,
    historyStore: options.currentHistoryStore,
  }).then((result) => {
    if (result.ok) {
      if (result.unchanged) {
        return;
      }
      if (result.imported > 0 || result.historyImported > 0) {
        console.log(
          `[CodePal Pricing] Synced ${result.imported} current row(s) and ${result.historyImported} history row(s)`,
        );
        broadcastUsageOverview();
      }
      return;
    }
    console.error("[CodePal Pricing] remote pricing sync skipped:", result.error);
  });
}

function scheduleModelPricingSync(options: {
  currentHistoryStore: ReturnType<typeof createAppHistoryStore>;
  settingsService: ReturnType<typeof createSettingsService>;
}) {
  if (modelPricingSyncTimer) {
    clearInterval(modelPricingSyncTimer);
    modelPricingSyncTimer = null;
  }
  runModelPricingSync(options);
  modelPricingSyncTimer = setInterval(() => {
    runModelPricingSync(options);
  }, MODEL_PRICING_SYNC_INTERVAL_MS);
}

async function wireIpcHub(
  integrationService: ReturnType<typeof createIntegrationService>,
  settingsService: ReturnType<typeof createSettingsService>,
  currentHistoryStore: ReturnType<typeof createAppHistoryStore> | null,
  usageSnapshotCache?: ReturnType<typeof createUsageSnapshotCache>,
): Promise<"listening" | "already_running" | "error"> {
  const antigravityHomeDir = process.env.CODEPAL_HOME_DIR?.trim() || app.getPath("home");
  const antigravitySubagentResolver = createAntigravitySubagentResolver(antigravityHomeDir);
  const antigravityUsageRefresher = createAntigravityUsageRefresher({
    homeDir: antigravityHomeDir,
    getWriter: () =>
      currentHistoryStore && settingsService.getSettings().history.persistenceEnabled ? currentHistoryStore : null,
    resolveMeta: (conversationId) => antigravitySubagentResolver.resolve(conversationId),
    onImported: broadcastUsageOverview,
  });
  app.once("before-quit", antigravityUsageRefresher.dispose);
  const historyPersistenceEnabled = () =>
    Boolean(currentHistoryStore && settingsService.getSettings().history.persistenceEnabled);
  const antigravityTranscriptSync = createAntigravityTranscriptSync({
    homeDir: antigravityHomeDir,
    resolveMeta: (conversationId) => antigravitySubagentResolver.resolve(conversationId),
    getOffset: (conversationId) =>
      currentHistoryStore && historyPersistenceEnabled() ? antigravityTranscriptOffset(currentHistoryStore, conversationId) : 0,
    setOffset: (conversationId, offset) => {
      if (!currentHistoryStore || !historyPersistenceEnabled()) return;
      currentHistoryStore.setHistoryMetaValue(`${ANTIGRAVITY_TRANSCRIPT_OFFSET_KEY_PREFIX}${conversationId}`, String(offset));
    },
    onItems: (sessionId, read) => {
      const existing = sessionStore.getSession(sessionId);
      const event = {
        sessionId,
        tool: "antigravity",
        status: existing?.status ?? ("completed" as const),
        timestamp: Math.max(read.lastTimestamp ?? 0, existing?.updatedAt ?? 0) || Date.now(),
        activityItems: read.items,
        ...(read.model && !read.isSubagent ? { meta: { model: read.model } } : {}),
      };
      sessionStore.applyEvent(event);
      sessionBroadcastScheduler.request();
      if (historyWriter) {
        queueAcceptedSessionEventWrite({
          historyWriter,
          event,
          session: sessionStore.getSession(sessionId) ?? undefined,
          persistenceEnabled: settingsService.getSettings().history.persistenceEnabled,
        });
      }
      otlpExporter?.notifySessionUpdated(sessionId);
    },
  });
  app.once("before-quit", antigravityTranscriptSync.dispose);
  const usageHomeDir = process.env.CODEPAL_HOME_DIR?.trim() || app.getPath("home");
  const magpieUsageRefresher = createMagpieUsageRefresher({
    homeDir: usageHomeDir,
    codexSessionsPath: path.join(usageHomeDir, ".codex", "sessions"),
    getWriter: () =>
      currentHistoryStore && settingsService.getSettings().history.persistenceEnabled ? currentHistoryStore : null,
    onImported: broadcastUsageOverview,
  });
  magpieUsageRefresher.start();
  app.once("before-quit", magpieUsageRefresher.dispose);
  const hub = createIpcHub({
    onMessage: (line) => {
      const usageSnapshot = lineToUsageSnapshot(line);
      if (usageSnapshot) {
        usageStore.applySnapshot(usageSnapshot);
        const tokenUsage = tokenUsageWriteFromUsageSnapshot(usageSnapshot);
        if (tokenUsage && currentHistoryStore) {
          try {
            currentHistoryStore.writeTokenUsage(tokenUsage);
          } catch (error) {
            console.error("[CodePal] Failed to persist token usage:", (error as Error).message);
          }
        }
        if (
          usageSnapshot.agent === "claude" &&
          usageSnapshot.source === "statusline-derived" &&
          usageSnapshot.rateLimit
        ) {
          usageSnapshotCache?.saveClaudeRateLimitSnapshot(usageSnapshot);
          const claudeReading = claudeSnapshotToAccountQuotaReading(usageSnapshot);
          if (claudeReading.status === "ready") {
            accountQuotaRuntime?.ingestExternalReading("claude", claudeReading);
          }
        }
        broadcastUsageOverview();
      }
      const event = lineToSessionEvent(line);
      if (event) {
        if (event.tool === "antigravity") {
          const conversationId = event.sessionId.replace(/^antigravity:/, "");
          const agMeta = antigravitySubagentResolver.resolve(conversationId);
          antigravityUsageRefresher.schedule(event.sessionId);
          antigravityTranscriptSync.schedule(event.sessionId);
          if (agMeta?.rootParentConversationId) {
            // Fold Antigravity subagent hooks into the root parent session instead of creating orphan rows.
            integrationService.recordEvent(event.tool, event.status, event.timestamp);
            const parentSessionId = `antigravity:${agMeta.rootParentConversationId}`;
            const parentExisting = sessionStore.getSession(parentSessionId);
            const role = (agMeta.agentName?.trim() || "subagent").replace(/^\[|\]$/g, "");
            const foldedEvent = {
              sessionId: parentSessionId,
              tool: "antigravity",
              status: parentExisting?.status ?? ("running" as const),
              timestamp: Math.max(event.timestamp, parentExisting?.updatedAt ?? 0),
              activityItems: [
                {
                  id: `antigravity-subagent:${conversationId}`,
                  kind: "note" as const,
                  source: "system" as const,
                  title: `[Subagent:${role}]`,
                  body: event.task?.trim() || `${role} subagent (${event.status})`,
                  timestamp: event.timestamp,
                  meta: {
                    subagent: {
                      id: conversationId,
                      parentId: agMeta.rootParentConversationId,
                      role,
                      status: event.status === "error" ? "error" : event.status === "completed" ? "completed" : "running",
                    },
                  },
                },
              ],
            };
            sessionStore.applyEvent(foldedEvent);
            sessionBroadcastScheduler.request();
            if (historyWriter) {
              queueAcceptedSessionEventWrite({
                historyWriter,
                event: foldedEvent,
                session: sessionStore.getSession(parentSessionId) ?? undefined,
                persistenceEnabled: settingsService.getSettings().history.persistenceEnabled,
              });
            }
            otlpExporter?.notifySessionUpdated(parentSessionId);
            return;
          }
        }
        sessionStore.applyEvent(event);
        integrationService.recordEvent(event.tool, event.status, event.timestamp);
        sessionBroadcastScheduler.request();
        const session = sessionStore.getSession(event.sessionId) ?? undefined;
        otlpExporter?.notifySessionUpdated(event.sessionId);
        if (!historyWriter) {
          return;
        }
        queueAcceptedSessionEventWrite({
          historyWriter,
          event,
          session,
          persistenceEnabled: settingsService.getSettings().history.persistenceEnabled,
        });
      }
    },
  });
  const { server } = hub;

  const socketPath = process.env.CODEPAL_SOCKET_PATH?.trim();

  if (socketPath) {
    try {
      fs.unlinkSync(socketPath);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "ENOENT") {
        console.error(
          "[CodePal IPC] could not remove existing socket file:",
          socketPath,
          (err as Error).message,
          code ?? "",
        );
      }
    }

    const result = await new Promise<"listening" | "error">((resolve) => {
      const onError = (err: NodeJS.ErrnoException) => {
        server.off("error", onError);
        integrationService.setListenerDiagnostics({
          mode: "unavailable",
          message: `CodePal 接收入口启动失败：${err.message}`,
        });
        console.error("[CodePal IPC] server error:", err.message, err.code ?? "");
        resolve("error");
      };

      server.once("error", onError);
      server.listen(socketPath, () => {
        server.off("error", onError);
        integrationService.setListenerDiagnostics({
          mode: "socket",
          socketPath,
        });
        console.log(`[CodePal IPC] listening on unix socket ${socketPath}`);
        resolve("listening");
      });
    });
    return result;
  }

  const rawPort = process.env.CODEPAL_IPC_PORT;
  const port = rawPort ? Number(rawPort) : 17371;
  const host = "127.0.0.1";

  if (!Number.isFinite(port) || port <= 0 || port > 65535) {
    integrationService.setListenerDiagnostics({
      mode: "unavailable",
      message: "CODEPAL_IPC_PORT 无效",
    });
    console.error(
      "[CodePal IPC] invalid CODEPAL_IPC_PORT; expected 1–65535, got:",
      rawPort,
    );
    return "error";
  }

  const result = await startTcpListener(server, host, port);
  integrationService.setListenerDiagnostics(result.diagnostics);
  if (result.status === "listening") {
    const addr = server.address();
    if (addr && typeof addr !== "string") {
      console.log(`[CodePal IPC] listening on ${host}:${addr.port}`);
    }
    return "listening";
  }
  if (result.status === "already_running") {
    console.warn("[CodePal IPC]", result.diagnostics.message);
    return "already_running";
  }
  console.error("[CodePal IPC] server error:", result.error.message);
  return "error";
}

applyAccessoryActivationPolicy(app, useAccessoryActivationPolicy);

void runHookCli(process.argv, process.stdin, process.stdout, process.stderr, process.env)
  .then((hookExitCode) => {
    if (hookExitCode !== HOOK_CLI_NOT_HOOK_MODE) {
      process.exit(hookExitCode);
      return;
    }

    // Hold the single-instance lock so the auto-updater's quit-and-relaunch
    // (and double-clicks on the dock icon) can't spawn a second GUI process.
    // Without this guard the second instance would race the first all the way
    // to wireIpcHub, hit the "already_running" branch, flash a "已有 CodePal
    // 在运行" dialog, then quit — visible as a phantom GUI process popping up.
    if (!app.requestSingleInstanceLock()) {
      app.quit();
      return;
    }

    app.on("second-instance", () => {
      showMainWorkspaceWindow();
    });

    app.on("before-quit", () => {
      accountQuotaRuntime?.stopMenu();
      usageBackfillAbortController?.abort();
      usageBackfillAbortController = null;
      if (usageBackfillTimer !== null) {
        clearTimeout(usageBackfillTimer);
        usageBackfillTimer = null;
      }
      if (pendingExpirySweepTimer !== null) {
        clearInterval(pendingExpirySweepTimer);
        pendingExpirySweepTimer = null;
      }
      sessionBroadcastScheduler.cancel();
      usageBroadcastScheduler.cancel();


      sessionWatchers?.stop();
      sessionWatchers = null;
      historyWriter?.close();
      historyWriter = null;
      historyStore?.close();
      historyStore = null;

      if (trayPopoverWindow && !trayPopoverWindow.isDestroyed()) {
        trayPopoverWindow.destroy();
      }
      trayPopoverWindow = null;
      if (tray && !tray.isDestroyed()) {
        tray.destroy();
      }
      tray = null;
    });

    app.on("window-all-closed", () => {
      if (process.platform !== "darwin") {
        app.quit();
      }
    });

    applySilentE2EWindowPolicy();

    void app.whenReady().then(async () => {
      applySilentE2EWindowPolicy();
      const homeDir = process.env.CODEPAL_HOME_DIR?.trim() || app.getPath("home");
      const templateSettingsPath = resolveTemplateSettingsPath(app.getAppPath());
      const writableSettingsPath = resolveWritableSettingsPath({
        override: process.env.CODEPAL_SETTINGS_PATH,
        userDataPath: app.getPath("userData"),
      });
      const settingsService = createSettingsService({
        writablePath: writableSettingsPath,
        templatePath: templateSettingsPath,
      });
      const appSettings = settingsService.getSettings();
      installMainProcessFileLogger(path.join(app.getPath("userData"), "logs"));
      if (
        schedulePendingMacShipItKickstart({
          bundleIdentifier: CODEPAL_BUNDLE_IDENTIFIER,
          currentVersion: app.getVersion(),
          cacheDir: app.getPath("cache"),
        })
      ) {
        console.log("[CodePal Update] pending macOS ShipIt install detected; quitting to finish update.");
        app.quit();
        return;
      }
      // Retire old client routing without starting any proxy or reading gateway credentials.
      const oldGateway = appSettings.providerGateway;
      const environmentPort = Number(process.env.CODEPAL_GATEWAY_PORT);
      const port = Number.isInteger(environmentPort) && environmentPort > 0 && environmentPort <= 65535
        ? environmentPort : oldGateway.port;
      const restoreFailures = restoreRetiredGatewayClients(buildProviderGatewayStatus({
        settings: appSettings, tokenConfigured: false, lastHealthCheck: null,
        listener: { state: "disabled", host: oldGateway.host, port },
      }), homeDir);
      if (restoreFailures.length > 0) {
        console.warn("[CodePal] Could not restore retired gateway routing:", restoreFailures.join(", "));
      }
      try {
        historyStore = createAppHistoryStore({
          userDataPath: app.getPath("userData"),
        });
        historyWriter = createDeferredHistoryWriter({
          historyStore,
          onError: (error) => {
            console.error("[CodePal History] failed to persist session event:", error);
          },
        });
        applyHistorySettingsAtRuntime(historyStore, appSettings);
        scheduleModelPricingSync({
          currentHistoryStore: historyStore,
          settingsService,
        });
        if (appSettings.history.persistenceEnabled) {
          const RESTORE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
          const MAX_RESTORE_COUNT = 150;
          try {
            const antigravitySubagentIds = createAntigravitySubagentResolver(homeDir).getAllSubagentIds();
            const recentSessions = historyStore.getRecentSessions({
              maxAgeMs: RESTORE_MAX_AGE_MS,
              limit: MAX_RESTORE_COUNT,
            });
            let restoredCount = 0;
            for (const record of recentSessions) {
              if (record.tool === "antigravity") {
                const conversationId = record.id.replace(/^antigravity:/, "");
                if (antigravitySubagentIds.has(conversationId)) {
                  historyStore.deleteSession(record.id);
                  continue;
                }
              }
              sessionStore.seedFromHistory(record);
              restoredCount += 1;
            }
            if (restoredCount > 0) {
              console.log(
                `[CodePal] Restored ${restoredCount} session(s) from history`,
              );
            }
          } catch (error) {
            console.error("[CodePal] Failed to restore sessions from history:", error);
          }
        }
      } catch (error) {
        console.error(
          "[CodePal History] failed to initialize; persistence disabled for this launch:",
          error,
        );
        try {
          historyWriter?.close();
        } catch (closeError) {
          console.error("[CodePal History] failed to close writer after startup error:", closeError);
        }
        historyWriter = null;
        try {
          historyStore?.close();
        } catch (closeError) {
          console.error("[CodePal History] failed to close store after startup error:", closeError);
        }
        historyStore = null;
      }
      const usageSnapshotCache = createUsageSnapshotCache({
        filePath: path.join(app.getPath("userData"), "usage-snapshot-cache.json"),
      });
      hydrateUsageStoreFromCache(usageSnapshotCache, usageStore);
      const resolvedAppPath = normalizeAppPath(app.getAppPath()) ?? app.getAppPath();
      const integrationService = createIntegrationService({
        homeDir,
        hookScriptsRoot: resolveHookScriptsRoot(),
        packaged: app.isPackaged,
        execPath: process.execPath,
        appPath: resolvedAppPath,
      });
      ensureAgentWrapperFiles(homeDir, {
        packaged: app.isPackaged,
        execPath: process.execPath,
        appPath: resolvedAppPath,
      });
      // Startup must remain read-only for third-party agent configuration.
      // Hook install and migration are only allowed through explicit user actions.
      const updateService = createUpdateService({
        isPackaged: app.isPackaged,
        currentVersion: app.getVersion(),
        stateFilePath: path.join(app.getPath("userData"), "update-state.json"),
        updateCacheDir: path.join(app.getPath("cache"), "codepal-updater"),
        onStateChange: broadcastUpdateState,
        onBeforeInstall: () => {

          scheduleMacShipItKickstart({
            bundleIdentifier: CODEPAL_BUNDLE_IDENTIFIER,
          });
          historyWriter?.close();

        },
      });
      const notificationService = createNotificationService({
        getNotificationSettings: () => settingsService.getSettings().notifications,
        getMainWindow: () => mainWindow,
      });
      notificationServiceRef = notificationService;

      wireActionResponseIpc(
        settingsService,
        integrationService,
        updateService,
        historyStore,
        usageSnapshotCache,
      );
      const ipcResult = await wireIpcHub(
        integrationService,
        settingsService,
        historyStore,
        usageSnapshotCache,
      );
      if (ipcResult === "already_running") {
        await dialog.showMessageBox({
          type: "info",
          buttons: ["知道了"],
          defaultId: 0,
          title: "CodePal",
          message: "已有 CodePal 在运行",
          detail: "当前实例未启动，避免多个 CodePal 同时占用同一个接收入口。",
        });
        app.quit();
        return;
      }
      if (ipcResult !== "listening") {
        app.quit();
        return;
      }
      sessionWatchers = startSessionWatchers({
        homeDir,
        env: process.env,
        platform: process.platform,
        sessionStore,
        usageStore,
        integrationService,
        broadcastSessions: sessionBroadcastScheduler.request,
        broadcastUsageOverview: usageBroadcastScheduler.request,
        onSessionEventAccepted: (event) => {
          const session = sessionStore.getSession(event.sessionId) ?? undefined;
          otlpExporter?.notifySessionUpdated(event.sessionId);
          if (!historyWriter) {
            return;
          }
          queueAcceptedSessionEventWrite({
            historyWriter,
            event,
            session,
            persistenceEnabled: settingsService.getSettings().history.persistenceEnabled,
          });
        },
        writeTokenUsage: historyStore
          ? (entry) => {
              try {
                historyStore!.writeTokenUsage(entry);
                otlpExporter?.notifySessionUpdated(entry.sessionId);
              } catch (error) {
                console.error("[CodePal] Failed to persist token usage:", (error as Error).message);
              }
            }
          : undefined,
        writeUsageSessionSummary: historyStore
          ? (summary) => {
              try {
                historyStore!.writeUsageSessionSummary(summary);
              } catch (error) {
                console.error("[CodePal] Failed to persist usage session summary:", (error as Error).message);
              }
            }
          : undefined,
      });
      otlpReceiver = createOtlpReceiver({
        onSignal: (signal) => {
          for (const event of signal.events) {
            sessionStore.applyEvent(event);
            integrationService.recordEvent(event.tool, event.status, event.timestamp);
            if (historyWriter) {
              queueAcceptedSessionEventWrite({
                historyWriter,
                event,
                session: sessionStore.getSession(event.sessionId) ?? undefined,
                persistenceEnabled: settingsService.getSettings().history.persistenceEnabled,
              });
            }
          }
          if (signal.events.length > 0) {
            sessionBroadcastScheduler.request();
          }
          for (const snapshot of signal.usageSnapshots) {
            usageStore.applySnapshot(snapshot);
          }
          for (const write of signal.tokenWrites) {
            if (!historyStore) continue;
            try {
              historyStore.writeTokenUsage(write);
            } catch (error) {
              console.error("[CodePal OTLP] Failed to persist token usage:", (error as Error).message);
            }
          }
          if (signal.usageSnapshots.length > 0 || signal.tokenWrites.length > 0) {
            broadcastUsageOverview();
          }
        },
      });
      await otlpReceiver.applyConfig(appSettings.otlpReceiver);
      otlpExporter = createOtlpExporter({
        serviceVersion: app.getVersion(),
        getSessionBundle: (sessionId) => {
          const stored = historyStore ? historyStore.getSessionExportBundle(sessionId) : null;
          const live = sessionStore.getSession(sessionId);
          return mergeSessionExportBundle(stored, live);
        },
        listRecentSessionIds: (limit) => {
          const ids = new Set<string>();
          for (const live of sessionStore.getSessions()) {
            ids.add(live.id);
            if (ids.size >= limit) return [...ids];
          }
          if (historyStore) {
            for (const row of historyStore.getRecentSessions({ limit })) {
              ids.add(row.id);
              if (ids.size >= limit) break;
            }
          }
          return [...ids];
        },
        getMetaValue: (key) => historyStore?.getHistoryMetaValue(key) ?? null,
        setMetaValue: (key, value) => historyStore?.setHistoryMetaValue(key, value),
      });
      otlpExporter.applyConfig(appSettings.otlpExporter);
      app.once("before-quit", () => {
        void otlpReceiver?.stop();
        otlpExporter?.stop();
      });

      broadcastUsageOverview();
      // Keep the workspace window hidden on macOS launch so CodePal starts quietly in the menu bar
      // while still warming renderer/history backfill (and keeping E2E firstWindow() working).
      const win = getOrCreateMainWindow({ showOnReady: process.platform !== "darwin" });
      win.webContents.once("dom-ready", () => {
        sessionBroadcastScheduler.flushNow();
        broadcastUsageOverview();
        broadcastUpdateState(updateService.getState());
        if (appSettings.history.persistenceEnabled && historyStore) {
          scheduleUsageBackfillAfterStartup({
            currentHistoryStore: historyStore,
            homeDir,
          });
        }
      });
      app.once("before-quit", updateService.stopAutomaticChecks);
      updateService.initialize();
      trayLocale = resolveReportLocale(appSettings.locale, app.getLocale());
      tray = createTray({
        onOpenMain: () => {
          showMainWorkspaceWindow();
        },
        onOpenSettings: () => {
          showMainWorkspaceWindow({ openSettings: true });
        },
        onTogglePopover: (bounds) => {
          if (silentE2E) return;
          if (trayPopoverWindow && !trayPopoverWindow.isDestroyed() && trayPopoverWindow.isVisible()) {
            trayPopoverWindow.hide();
            return;
          }
          if (Date.now() - lastTrayPopoverAutoHideAt < TRAY_POPOVER_BLUR_DEBOUNCE_MS) {
            return;
          }
          if (!trayPopoverWindow || trayPopoverWindow.isDestroyed()) {
            trayPopoverWindow = createTrayPopoverWindow({
              onAutoHide: () => {
                lastTrayPopoverAutoHideAt = Date.now();
              },
            });
            trayPopoverWindow.on("closed", () => {
              trayPopoverWindow = null;
            });
          }
          updateTraySessions(sessionStore.getSessions(), Date.now(), true);
          if (
            trayPopoverNeedsQuotaSync &&
            latestQuotaMenuDisplay &&
            trayPopoverWindow &&
            !trayPopoverWindow.isDestroyed()
          ) {
            trayPopoverNeedsQuotaSync = false;
            trayPopoverWindow.webContents.send("codepal:quota-menu-display", latestQuotaMenuDisplay);
          }
          positionTrayPopoverWindow(trayPopoverWindow, bounds);
          showTrayPopoverWindow(trayPopoverWindow);
        },
      });
      updateTraySessions(sessionStore.getSessions());
      accountQuotaRuntime?.startMenu();

      pendingExpirySweepTimer = setInterval(sweepExpiredPendingActions, 1_000);

      app.on("activate", () => {
        showMainWorkspaceWindow();
      });
    }).catch((error) => {
      console.error("[CodePal] startup failed:", error);
      app.quit();
    });
  })
  .catch((err) => {
    console.error("[CodePal] hook CLI bootstrap error:", err);
    process.exit(1);
  });
