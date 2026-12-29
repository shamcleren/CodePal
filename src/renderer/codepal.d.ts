/// <reference types="vite/client" />

import type { EnvironmentAuditReport } from "../shared/environmentAuditTypes";
import type { GlobalToolObservability, SessionActivityAnalysis, SessionRankFilters, SessionRankOrder, SessionRankPage } from "../shared/sessionAnalysisTypes";
import type { ProjectDailyGitActivity, ProjectGitStatus } from "../shared/gitContextTypes";
import type { AccountQuotaHistory, AccountQuotaMenuItem, AccountQuotaOverview, AccountQuotaProvider, AccountQuotaReading, QuotaMenuDisplay } from "../shared/accountQuotaTypes";
import type {
  AppSettings,
  AppSettingsPatch,
  OtlpExporterSettings,
  OtlpExporterStatus,
  OtlpExporterSyncResult,
  OtlpExporterTestResult,
  OtlpReceiverStatus,
} from "../shared/appSettings";
import type { AnalyticsMetric, TokenTrendGranularity, TokenTrendResult } from "../shared/analyticsTypes";
import type { ResolvedLocale } from "../shared/i18nTypes";
import type {
  IntegrationAgentId,
  IntegrationDiagnostics,
  IntegrationInstallResult,
} from "../shared/integrationTypes";
import type {
  HistoryDiagnostics,
  SessionHistoryPage,
  SessionHistoryPageRequest,
  SessionHistorySummary,
  SessionHistorySummaryRequest,
  SessionMemorySearchHit,
} from "../shared/historyTypes";
import type { SessionJumpTarget, SessionRecord } from "../shared/sessionTypes";
import type { TraySessionSnapshot } from "../shared/traySessions";
import type { SessionActionType, SessionCapabilityManifest } from "../shared/capabilityTypes";
import type { AppUpdateState } from "../shared/updateTypes";
import type { UsageOverview, TokenStatsFilters, TokenStatsResult, ModelPricing, SessionStatsEntry, SessionTokenUsageResult } from "../shared/usageTypes";

import type { OwnerMcpRequest, OwnerMcpState, OrcaMcpRequest, OrcaMcpResponse } from "../shared/ownerMcp";

export type CodePalApi = {
  orcaMcp: (request: OrcaMcpRequest) => Promise<OrcaMcpResponse>;
  testOwnerMcp: () => Promise<boolean>;
  ownerMcp: (request: OwnerMcpRequest) => Promise<OwnerMcpState>;
  getSessions: () => Promise<SessionRecord[]>;
  clearSessionHistory: () => Promise<SessionRecord[]>;
  getProjectGitStatuses?: (projectPaths: string[]) => Promise<Record<string, ProjectGitStatus>>;
  getProjectDailyGitActivity?: (
    projectPaths: string[],
    startMs: number,
    endMs: number,
  ) => Promise<ProjectDailyGitActivity[]>;
  onSessions: (handler: (sessions: SessionRecord[]) => void) => () => void;
  getTraySessions: () => Promise<TraySessionSnapshot | null>;
  onTraySessions: (handler: (snapshot: TraySessionSnapshot) => void) => () => void;
  getQuotaMenuDisplay: () => Promise<QuotaMenuDisplay>;
  onQuotaMenuDisplay: (handler: (display: QuotaMenuDisplay) => void) => () => void;
  getQuotaMenuPins: () => Promise<AccountQuotaMenuItem[]>;
  setQuotaMenuPins: (pins: AccountQuotaMenuItem[]) => Promise<AccountQuotaMenuItem[]>;
  getQuotaRefreshInterval: () => Promise<number>;
  setQuotaRefreshInterval: (minutes: number) => Promise<number>;
  getAccountQuotas: (refresh?: boolean) => Promise<AccountQuotaOverview>;
  getAccountQuota: (provider: AccountQuotaProvider, refresh?: boolean) => Promise<AccountQuotaReading>;
  getAccountQuotaHistory: (startMs: number, endMs: number) => Promise<AccountQuotaHistory>;
  openCursorUsageDashboard: () => Promise<void>;
  openAntigravityCliDocs: () => Promise<void>;
  getUsageOverview: () => Promise<UsageOverview>;
  getTokenStats: (startMs: number, endMs: number, agentOrFilters?: string | TokenStatsFilters) => Promise<TokenStatsResult>;
  getTokenTrend: (
    startMs: number,
    endMs: number,
	    granularity: TokenTrendGranularity,
	    filters?: { agent?: string; model?: string; projectPath?: string },
  ) => Promise<TokenTrendResult>;
  getSessionStats: (startMs: number, endMs: number) => Promise<SessionStatsEntry[]>;
  generateHtmlReport: (
    startMs: number,
    endMs: number,
    redactionOptions?: {
      redactSessionTitles?: boolean;
      redactModelNames?: boolean;
      trendGranularity?: TokenTrendGranularity;
      metric?: AnalyticsMetric;
      projectPath?: string;
      agent?: string;
      model?: string;
      locale?: ResolvedLocale;
    },
  ) => Promise<string>;
  getModelPricing: () => Promise<ModelPricing[]>;
  upsertModelPricing: (pricing: ModelPricing) => Promise<void>;
  getAppSettings: () => Promise<AppSettings>;
  getHomeDir: () => Promise<string>;
  reloadAppSettings: () => Promise<AppSettings>;
  getAppSettingsPath: () => Promise<string>;
  updateAppSettings: (settings: AppSettingsPatch) => Promise<AppSettings>;
  getUpdateState: () => Promise<AppUpdateState>;
  checkForUpdates: () => Promise<AppUpdateState>;
  downloadUpdate: () => Promise<AppUpdateState>;
  installUpdate: () => Promise<AppUpdateState>;
  skipUpdateVersion: () => Promise<AppUpdateState>;
  clearSkippedUpdateVersion: () => Promise<AppUpdateState>;
  onUpdateState: (handler: (state: AppUpdateState) => void) => () => void;
  onUsageOverview: (handler: (overview: UsageOverview) => void) => () => void;
  getIntegrationDiagnostics: () => Promise<IntegrationDiagnostics>;
  getHistoryDiagnostics: () => Promise<HistoryDiagnostics>;
  getSessionHistoryPage: (input: SessionHistoryPageRequest) => Promise<SessionHistoryPage>;
  getSessionHistorySummaries: (
    input?: SessionHistorySummaryRequest,
  ) => Promise<SessionHistorySummary[]>;
  getOwnerDashboard: () => Promise<import("../shared/ownerDashboard").OwnerSnapshot>;
  getSessionActivityAnalysis: (sessionId: string) => Promise<SessionActivityAnalysis>;
  getToolObservability?: (
    startMs: number,
    endMs: number,
    filters?: { agent?: string; projectPath?: string },
  ) => Promise<GlobalToolObservability>;
  getRankedUsageSessions: (
    startMs: number,
    endMs: number,
    order: SessionRankOrder,
    page: number,
    filters?: SessionRankFilters,
  ) => Promise<SessionRankPage>;
  getSessionTokenUsage: (sessionId: string) => Promise<SessionTokenUsageResult>;
  clearHistoryStore: () => Promise<HistoryDiagnostics>;
  searchSessionMemory?: (query: string, limit?: number) => Promise<SessionMemorySearchHit[]>;
  installIntegrationHooks: (
    agentId: IntegrationAgentId,
  ) => Promise<IntegrationInstallResult>;
  restoreIntegrationHooks: (
    agentId: IntegrationAgentId,
  ) => Promise<IntegrationInstallResult>;
  onOpenSettings: (handler: () => void) => () => void;
  onFocusSession: (handler: (sessionId: string) => void) => () => void;
  onNavigateView?: (handler: (view: string) => void) => () => void;
  openExternalTarget: (target: string) => Promise<string>;
  writeClipboardText: (text: string) => Promise<void>;
  jumpToSessionTarget: (target: SessionJumpTarget | undefined) => Promise<
    { ok: true; mode: "precise" | "activate_app" } | { ok: false; error: string }
  >;
  respondToPendingAction: (sessionId: string, actionId: string, option: string) => void;
  onActionResponseResult: (handler: (result: { sessionId: string; actionId: string; result: "success" | "error"; option: string; error?: string }) => void) => () => void;
  sendMessage: (sessionId: string, text: string) => void;
  onSendMessageResult: (handler: (result: { sessionId: string; result: "success" | "error"; error?: string }) => void) => () => void;
  getSessionCapabilities: (sessionId: string) => Promise<SessionCapabilityManifest | null>;
  executeSessionAction: (sessionId: string, actionType: SessionActionType, payload?: { text?: string }) => Promise<{ ok: boolean; action: string; sessionId: string; error?: string }>;
  deleteSession: (sessionId: string) => Promise<boolean>;
  openMainWorkspace?: (target?: { view?: string; sessionId?: string; openSettings?: boolean }) => Promise<void>;
  getEnvironmentAudit?: () => Promise<EnvironmentAuditReport>;
  getOtlpStatus?: () => Promise<OtlpReceiverStatus>;
  getOtlpExporterStatus?: () => Promise<OtlpExporterStatus>;
  testOtlpExporter?: (override?: Partial<OtlpExporterSettings>) => Promise<OtlpExporterTestResult>;
  syncOtlpExporter?: (payload?: {
    limit?: number;
    settings?: Partial<OtlpExporterSettings>;
  }) => Promise<OtlpExporterSyncResult>;
};

declare global {
  interface Window {
    codepal: CodePalApi;
  }
}

export {};
