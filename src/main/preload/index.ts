import type { OwnerMcpRequest, OwnerMcpState, OrcaMcpRequest, OrcaMcpResponse } from "../../shared/ownerMcp";
import type { AccountQuotaHistory, AccountQuotaMenuItem, AccountQuotaOverview, AccountQuotaProvider, AccountQuotaReading, QuotaMenuDisplay } from "../../shared/accountQuotaTypes";
import type { ProjectDailyGitActivity, ProjectGitStatus } from "../../shared/gitContextTypes";
import type { EnvironmentAuditReport } from "../../shared/environmentAuditTypes";
import type { GlobalToolObservability, SessionActivityAnalysis, SessionRankFilters, SessionRankOrder, SessionRankPage } from "../../shared/sessionAnalysisTypes";
import { contextBridge, ipcRenderer } from "electron";
import type {
  AppSettings,
  AppSettingsPatch,
  OtlpExporterSettings,
  OtlpExporterStatus,
  OtlpExporterSyncResult,
  OtlpExporterTestResult,
  OtlpReceiverStatus,
} from "../../shared/appSettings";
import type { AnalyticsMetric, TokenTrendGranularity, TokenTrendResult } from "../../shared/analyticsTypes";
import type { ResolvedLocale } from "../../shared/i18nTypes";
import type {
  IntegrationAgentId,
  IntegrationDiagnostics,
  IntegrationInstallResult,
} from "../../shared/integrationTypes";
import type {
  HistoryDiagnostics,
  SessionHistoryPage,
  SessionHistoryPageRequest,
  SessionHistorySummary,
  SessionHistorySummaryRequest,
  SessionMemorySearchHit,
} from "../../shared/historyTypes";
import type { SessionRecord, SessionJumpTarget } from "../../shared/sessionTypes";
import type { TraySessionSnapshot } from "../../shared/traySessions";
import type { SessionCapabilityManifest, SessionActionType } from "../../shared/capabilityTypes";
import type { AppUpdateState } from "../../shared/updateTypes";
import type { UsageOverview, TokenStatsFilters, TokenStatsResult, ModelPricing, SessionStatsEntry } from "../../shared/usageTypes";

contextBridge.exposeInMainWorld("codepal", {
  orcaMcp(request:OrcaMcpRequest) {
    return ipcRenderer.invoke("codepal:orca-mcp",request) as Promise<OrcaMcpResponse>;
  },
  testOwnerMcp() {
    return ipcRenderer.invoke("codepal:test-owner-mcp") as Promise<boolean>;
  },
  ownerMcp(request:OwnerMcpRequest) {
    return ipcRenderer.invoke("codepal:owner-mcp",request) as Promise<OwnerMcpState>;
  },
  getSessions() {
    return ipcRenderer.invoke("codepal:get-sessions") as Promise<SessionRecord[]>;
  },
  clearSessionHistory() {
    return ipcRenderer.invoke("codepal:clear-session-history") as Promise<SessionRecord[]>;
  },
  getProjectGitStatuses(projectPaths: string[]) {
    return ipcRenderer.invoke("codepal:get-project-git-statuses", projectPaths) as Promise<
      Record<string, ProjectGitStatus>
    >;
  },
  getProjectDailyGitActivity(projectPaths: string[], startMs: number, endMs: number) {
    return ipcRenderer.invoke(
      "codepal:get-project-daily-git-activity",
      projectPaths,
      startMs,
      endMs,
    ) as Promise<ProjectDailyGitActivity[]>;
  },
  onSessions(handler: (sessions: SessionRecord[]) => void) {
    const channel = "codepal:sessions";
    const listener = (
      _event: Electron.IpcRendererEvent,
      sessions: SessionRecord[],
    ) => {
      handler(sessions);
    };
    ipcRenderer.on(channel, listener);
    return () => {
      ipcRenderer.removeListener(channel, listener);
    };
  },
  getTraySessions() {
    return ipcRenderer.invoke("codepal:get-tray-sessions") as Promise<TraySessionSnapshot | null>;
  },
  onTraySessions(handler: (snapshot: TraySessionSnapshot) => void) {
    const channel = "codepal:tray-sessions";
    const listener = (_event: Electron.IpcRendererEvent, snapshot: TraySessionSnapshot) => handler(snapshot);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
  getQuotaMenuDisplay() {
    return ipcRenderer.invoke("codepal:get-quota-menu-display") as Promise<QuotaMenuDisplay>;
  },
  onQuotaMenuDisplay(handler: (display: QuotaMenuDisplay) => void) {
    const channel = "codepal:quota-menu-display";
    const listener = (_event: Electron.IpcRendererEvent, display: QuotaMenuDisplay) => handler(display);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
  getQuotaMenuPins() {
    return ipcRenderer.invoke("codepal:get-quota-menu-pins") as Promise<AccountQuotaMenuItem[]>;
  },
  setQuotaMenuPins(pins: AccountQuotaMenuItem[]) {
    return ipcRenderer.invoke("codepal:set-quota-menu-pins", pins) as Promise<AccountQuotaMenuItem[]>;
  },
  getQuotaRefreshInterval() {
    return ipcRenderer.invoke("codepal:get-quota-refresh-interval") as Promise<number>;
  },
  setQuotaRefreshInterval(minutes: number) {
    return ipcRenderer.invoke("codepal:set-quota-refresh-interval", minutes) as Promise<number>;
  },
  getAccountQuotas(refresh = false) {
    return ipcRenderer.invoke("codepal:get-account-quotas", refresh) as Promise<AccountQuotaOverview>;
  },
  getAccountQuota(provider: AccountQuotaProvider, refresh = false) {
    return ipcRenderer.invoke("codepal:get-account-quota", provider, refresh) as Promise<AccountQuotaReading>;
  },
  getAccountQuotaHistory(startMs: number, endMs: number) {
    return ipcRenderer.invoke("codepal:get-account-quota-history", startMs, endMs) as Promise<AccountQuotaHistory>;
  },
  openCursorUsageDashboard() {
    return ipcRenderer.invoke("codepal:open-cursor-usage-dashboard") as Promise<void>;
  },
  openAntigravityCliDocs() {
    return ipcRenderer.invoke("codepal:open-antigravity-cli-docs") as Promise<void>;
  },
  getUsageOverview() {
    return ipcRenderer.invoke("codepal:get-usage-overview") as Promise<UsageOverview>;
  },
  getTokenStats(startMs: number, endMs: number, agentOrFilters?: string | TokenStatsFilters) {
    return ipcRenderer.invoke("codepal:get-token-stats", startMs, endMs, agentOrFilters) as Promise<TokenStatsResult>;
  },
  getTokenTrend(
    startMs: number,
    endMs: number,
	    granularity: TokenTrendGranularity,
	    filters?: { agent?: string; model?: string; projectPath?: string },
  ) {
    return ipcRenderer.invoke(
      "codepal:get-token-trend",
      startMs,
      endMs,
      granularity,
      filters,
    ) as Promise<TokenTrendResult>;
  },
  getModelPricing() {
    return ipcRenderer.invoke("codepal:get-model-pricing") as Promise<ModelPricing[]>;
  },
  upsertModelPricing(pricing: ModelPricing) {
    return ipcRenderer.invoke("codepal:upsert-model-pricing", pricing) as Promise<void>;
  },
  getSessionStats(startMs: number, endMs: number) {
    return ipcRenderer.invoke("codepal:get-session-stats", startMs, endMs) as Promise<SessionStatsEntry[]>;
  },
  generateHtmlReport(startMs: number, endMs: number, redactionOptions?: {
    redactSessionTitles?: boolean;
    redactModelNames?: boolean;
    trendGranularity?: TokenTrendGranularity;
    metric?: AnalyticsMetric;
    projectPath?: string;
    agent?: string;
    model?: string;
    locale?: ResolvedLocale;
  }) {
    return ipcRenderer.invoke("codepal:generate-html-report", startMs, endMs, redactionOptions) as Promise<string>;
  },
  getAppSettings() {
    return ipcRenderer.invoke("codepal:get-app-settings") as Promise<AppSettings>;
  },
  getHomeDir() {
    return ipcRenderer.invoke("codepal:get-home-dir") as Promise<string>;
  },
  reloadAppSettings() {
    return ipcRenderer.invoke("codepal:reload-app-settings") as Promise<AppSettings>;
  },
  getAppSettingsPath() {
    return ipcRenderer.invoke("codepal:get-app-settings-path") as Promise<string>;
  },
  updateAppSettings(settings: AppSettingsPatch) {
    return ipcRenderer.invoke("codepal:update-app-settings", settings) as Promise<AppSettings>;
  },
  getUpdateState() {
    return ipcRenderer.invoke("codepal:get-update-state") as Promise<AppUpdateState>;
  },
  checkForUpdates() {
    return ipcRenderer.invoke("codepal:check-for-updates") as Promise<AppUpdateState>;
  },
  downloadUpdate() {
    return ipcRenderer.invoke("codepal:download-update") as Promise<AppUpdateState>;
  },
  installUpdate() {
    return ipcRenderer.invoke("codepal:install-update") as Promise<AppUpdateState>;
  },
  skipUpdateVersion() {
    return ipcRenderer.invoke("codepal:skip-update-version") as Promise<AppUpdateState>;
  },
  clearSkippedUpdateVersion() {
    return ipcRenderer.invoke("codepal:clear-skipped-update-version") as Promise<AppUpdateState>;
  },
  onUpdateState(handler: (state: AppUpdateState) => void) {
    const channel = "codepal:update-state";
    const listener = (
      _event: Electron.IpcRendererEvent,
      state: AppUpdateState,
    ) => {
      handler(state);
    };
    ipcRenderer.on(channel, listener);
    return () => {
      ipcRenderer.removeListener(channel, listener);
    };
  },
  onUsageOverview(handler: (overview: UsageOverview) => void) {
    const channel = "codepal:usage-overview";
    const listener = (
      _event: Electron.IpcRendererEvent,
      overview: UsageOverview,
    ) => {
      handler(overview);
    };
    ipcRenderer.on(channel, listener);
    return () => {
      ipcRenderer.removeListener(channel, listener);
    };
  },
  getIntegrationDiagnostics() {
    return ipcRenderer.invoke(
      "codepal:get-integration-diagnostics",
    ) as Promise<IntegrationDiagnostics>;
  },
  getHistoryDiagnostics() {
    return ipcRenderer.invoke("codepal:get-history-diagnostics") as Promise<HistoryDiagnostics>;
  },
  getSessionHistoryPage(input: SessionHistoryPageRequest) {
    return ipcRenderer.invoke(
      "codepal:get-session-history-page",
      input,
    ) as Promise<SessionHistoryPage>;
  },
  getSessionHistorySummaries(input?: SessionHistorySummaryRequest) {
    return ipcRenderer.invoke(
      "codepal:get-session-history-summaries",
      input ?? {},
    ) as Promise<SessionHistorySummary[]>;
  },
  clearHistoryStore() {
    return ipcRenderer.invoke("codepal:clear-history-store") as Promise<HistoryDiagnostics>;
  },
  searchSessionMemory(query: string, limit = 20) {
    return ipcRenderer.invoke("codepal:search-session-memory", query, limit) as Promise<
      SessionMemorySearchHit[]
    >;
  },
  getOwnerDashboard() {
    return ipcRenderer.invoke("codepal:get-owner-dashboard") as Promise<import("../../shared/ownerDashboard").OwnerSnapshot>;
  },
  getSessionActivityAnalysis(sessionId: string) {
    return ipcRenderer.invoke("codepal:get-session-activity-analysis", sessionId) as Promise<SessionActivityAnalysis>;
  },
  getToolObservability(startMs: number, endMs: number, filters?: { agent?: string; projectPath?: string }) {
    return ipcRenderer.invoke(
      "codepal:get-tool-observability",
      startMs,
      endMs,
      filters,
    ) as Promise<GlobalToolObservability>;
  },
  getRankedUsageSessions(
    startMs: number,
    endMs: number,
    order: SessionRankOrder,
    page: number,
    filters?: SessionRankFilters,
  ) {
    return ipcRenderer.invoke("codepal:get-ranked-usage-sessions", startMs, endMs, order, page, filters) as Promise<SessionRankPage>;
  },
  getSessionTokenUsage(sessionId: string) {
    return ipcRenderer.invoke(
      "codepal:get-session-token-usage",
      sessionId,
    ) as Promise<import("../../shared/usageTypes").SessionTokenUsageResult>;
  },
  installIntegrationHooks(agentId: IntegrationAgentId) {
    return ipcRenderer.invoke("codepal:install-integration-hooks", {
      agentId,
    }) as Promise<IntegrationInstallResult>;
  },
  restoreIntegrationHooks(agentId: IntegrationAgentId) {
    return ipcRenderer.invoke("codepal:restore-integration-hooks", {
      agentId,
    }) as Promise<IntegrationInstallResult>;
  },
  onOpenSettings(handler: () => void) {
    const channel = "codepal:open-settings";
    const listener = () => {
      handler();
    };
    ipcRenderer.on(channel, listener);
    return () => {
      ipcRenderer.removeListener(channel, listener);
    };
  },
  onFocusSession(handler: (sessionId: string) => void) {
    const channel = "codepal:focus-session";
    const listener = (
      _event: Electron.IpcRendererEvent,
      sessionId: string,
    ) => {
      handler(sessionId);
    };
    ipcRenderer.on(channel, listener);
    return () => {
      ipcRenderer.removeListener(channel, listener);
    };
  },
  onNavigateView(handler: (view: string) => void) {
    const channel = "codepal:navigate-view";
    const listener = (_event: Electron.IpcRendererEvent, view: string) => {
      handler(view);
    };
    ipcRenderer.on(channel, listener);
    return () => {
      ipcRenderer.removeListener(channel, listener);
    };
  },
  openExternalTarget(target: string) {
    return ipcRenderer.invoke("codepal:open-external-target", { target }) as Promise<string>;
  },
  writeClipboardText(text: string) {
    return ipcRenderer.invoke("codepal:write-clipboard-text", { text }) as Promise<void>;
  },
  jumpToSessionTarget(target: SessionJumpTarget | undefined) {
    return ipcRenderer.invoke("codepal:jump-to-session-target", { target }) as Promise<{
      ok: true;
      mode: "precise" | "activate_app";
    } | {
      ok: false;
      error: string;
    }>;
  },
  respondToPendingAction(sessionId: string, actionId: string, option: string) {
    ipcRenderer.send("codepal:action-response", { sessionId, actionId, option });
  },
  onActionResponseResult(handler: (result: {
    sessionId: string;
    actionId: string;
    result: "success" | "error";
    option: string;
    error?: string;
  }) => void) {
    const channel = "codepal:action-response-result";
    const listener = (
      _event: Electron.IpcRendererEvent,
      result: { sessionId: string; actionId: string; result: "success" | "error"; option: string; error?: string },
    ) => {
      handler(result);
    };
    ipcRenderer.on(channel, listener);
    return () => {
      ipcRenderer.removeListener(channel, listener);
    };
  },
  sendMessage(sessionId: string, text: string) {
    ipcRenderer.send("codepal:send-message", { sessionId, text });
  },
  onSendMessageResult(handler: (result: { sessionId: string; result: "success" | "error"; error?: string }) => void) {
    const channel = "codepal:send-message-result";
    const listener = (_event: Electron.IpcRendererEvent, result: { sessionId: string; result: "success" | "error"; error?: string }) => {
      handler(result);
    };
    ipcRenderer.on(channel, listener);
    return () => {
      ipcRenderer.removeListener(channel, listener);
    };
  },
  getSessionCapabilities(sessionId: string) {
    return ipcRenderer.invoke(
      "codepal:get-session-capabilities",
      sessionId,
    ) as Promise<SessionCapabilityManifest | null>;
  },
  executeSessionAction(sessionId: string, actionType: SessionActionType, payload?: { text?: string }) {
    return ipcRenderer.invoke(
      "codepal:execute-session-action",
      { sessionId, actionType, payload },
    ) as Promise<{ ok: boolean; action: string; sessionId: string; error?: string }>;
  },
  deleteSession(sessionId: string) {
    return ipcRenderer.invoke("codepal:delete-session", sessionId) as Promise<boolean>;
  },
  openMainWorkspace(target?: { view?: string; sessionId?: string; openSettings?: boolean }) {
    return ipcRenderer.invoke("codepal:open-main-workspace", target ?? {}) as Promise<void>;
  },
  getEnvironmentAudit() {
    return ipcRenderer.invoke("codepal:get-environment-audit") as Promise<EnvironmentAuditReport>;
  },
  getOtlpStatus() {
    return ipcRenderer.invoke("codepal:get-otlp-status") as Promise<OtlpReceiverStatus>;
  },
  getOtlpExporterStatus() {
    return ipcRenderer.invoke("codepal:get-otlp-exporter-status") as Promise<OtlpExporterStatus>;
  },
  testOtlpExporter(override?: Partial<OtlpExporterSettings>) {
    return ipcRenderer.invoke("codepal:test-otlp-exporter", override) as Promise<OtlpExporterTestResult>;
  },
  syncOtlpExporter(payload?: { limit?: number; settings?: Partial<OtlpExporterSettings> }) {
    return ipcRenderer.invoke("codepal:sync-otlp-exporter", payload ?? {}) as Promise<OtlpExporterSyncResult>;
  },
});
