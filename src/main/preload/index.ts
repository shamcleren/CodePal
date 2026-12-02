import type { AccountQuotaOverview } from "../../shared/accountQuotaTypes";
import { contextBridge, ipcRenderer } from "electron";
import type { AppSettings, AppSettingsPatch, ProviderGatewayConfig } from "../../shared/appSettings";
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
} from "../../shared/historyTypes";
import type { SessionRecord, SessionJumpTarget } from "../../shared/sessionTypes";
import type { SessionCapabilityManifest, SessionActionType } from "../../shared/capabilityTypes";
import type { AppUpdateState } from "../../shared/updateTypes";
import type { UsageOverview, TokenStatsResult, ModelPricing, SessionStatsEntry } from "../../shared/usageTypes";
import type {
  CodeBuddyQuotaConnectResult,
  CodeBuddyQuotaDiagnostics,
  CodeBuddyQuotaStatus,
} from "../../shared/codebuddyQuotaTypes";
import type {
  ProviderGatewayClientSetupUpdateResult,
  ProviderGatewayClientSetupTarget,
  ProviderGatewayStatus,
  ProviderGatewayProviderUpdateResult,
  ProviderGatewayProviderSelectResult,
  ProviderGatewayTokenUpdateResult,
} from "../../shared/providerGatewayTypes";

contextBridge.exposeInMainWorld("codepal", {
  getSessions() {
    return ipcRenderer.invoke("codepal:get-sessions") as Promise<SessionRecord[]>;
  },
  clearSessionHistory() {
    return ipcRenderer.invoke("codepal:clear-session-history") as Promise<SessionRecord[]>;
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
  getAccountQuotas(refresh = false) {
    return ipcRenderer.invoke("codepal:get-account-quotas", refresh) as Promise<AccountQuotaOverview>;
  },
  openCursorQuotaLogin() {
    return ipcRenderer.invoke("codepal:open-cursor-quota-login") as Promise<void>;
  },
  openAntigravityCliDocs() {
    return ipcRenderer.invoke("codepal:open-antigravity-cli-docs") as Promise<void>;
  },
  getUsageOverview() {
    return ipcRenderer.invoke("codepal:get-usage-overview") as Promise<UsageOverview>;
  },
  getTokenStats(startMs: number, endMs: number, agent?: string) {
    return ipcRenderer.invoke("codepal:get-token-stats", startMs, endMs, agent) as Promise<TokenStatsResult>;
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
  getCodeBuddyQuotaStatus() {
    return ipcRenderer.invoke("codepal:get-codebuddy-quota-status") as Promise<CodeBuddyQuotaStatus | null>;
  },
  refreshCodeBuddyQuota(endpoint: "code" | "enterprise") {
    return ipcRenderer.invoke("codepal:refresh-codebuddy-quota", endpoint) as Promise<CodeBuddyQuotaConnectResult | null>;
  },
  connectCodeBuddyQuota(endpoint: "code" | "enterprise") {
    return ipcRenderer.invoke("codepal:connect-codebuddy-quota", endpoint) as Promise<CodeBuddyQuotaConnectResult | null>;
  },
  clearCodeBuddyQuotaAuth(endpoint: "code" | "enterprise") {
    return ipcRenderer.invoke("codepal:clear-codebuddy-quota-auth", endpoint) as Promise<CodeBuddyQuotaDiagnostics | null>;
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
  generateLlmReport(startMs: number, endMs: number, options?: { model?: string; redaction?: { redactSessionTitles?: boolean; redactModelNames?: boolean } }) {
    return ipcRenderer.invoke("codepal:generate-llm-report", startMs, endMs, options) as Promise<{ ok: boolean; report?: string; error?: string; model: string; estimatedInputTokens: number }>;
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
  getProviderGatewayStatus() {
    return ipcRenderer.invoke(
      "codepal:get-provider-gateway-status",
    ) as Promise<ProviderGatewayStatus>;
  },
  updateProviderGatewayToken(providerId: string, token: string) {
    return ipcRenderer.invoke("codepal:update-provider-gateway-token", {
      providerId,
      token,
    }) as Promise<ProviderGatewayTokenUpdateResult>;
  },
  updateProviderGatewayProvider(providerId: string, provider: ProviderGatewayConfig) {
    return ipcRenderer.invoke("codepal:update-provider-gateway-provider", {
      providerId,
      provider,
    }) as Promise<ProviderGatewayProviderUpdateResult>;
  },
  selectProviderGatewayProvider(providerId: string) {
    return ipcRenderer.invoke("codepal:select-provider-gateway-provider", {
      providerId,
    }) as Promise<ProviderGatewayProviderSelectResult>;
  },
  deleteProviderGatewayProvider(providerId: string) {
    return ipcRenderer.invoke("codepal:delete-provider-gateway-provider", {
      providerId,
    }) as Promise<ProviderGatewayProviderUpdateResult>;
  },
  runProviderGatewayHealthCheck() {
    return ipcRenderer.invoke(
      "codepal:run-provider-gateway-health-check",
    ) as Promise<ProviderGatewayStatus>;
  },
  startProviderGateway() {
    return ipcRenderer.invoke(
      "codepal:start-provider-gateway",
    ) as Promise<ProviderGatewayStatus>;
  },
  stopProviderGateway() {
    return ipcRenderer.invoke(
      "codepal:stop-provider-gateway",
    ) as Promise<ProviderGatewayStatus>;
  },
  configureProviderGatewayClient(target: ProviderGatewayClientSetupTarget) {
    return ipcRenderer.invoke("codepal:configure-provider-gateway-client", {
      target,
    }) as Promise<ProviderGatewayClientSetupUpdateResult>;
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
});
