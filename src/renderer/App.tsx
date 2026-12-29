import { Activity, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  defaultAppSettings,
  mergeAppSettings,
  type AppSettings,
  type AppSettingsPatch,
} from "../shared/appSettings";
import type { TokenTrendPoint } from "../shared/analyticsTypes";
import type { EnvironmentAuditReport } from "../shared/environmentAuditTypes";
import type { HistoryDiagnostics, SessionHistorySummary } from "../shared/historyTypes";
import type {
  IntegrationAgentId,
  IntegrationDiagnostics,
  IntegrationInstallResult,
} from "../shared/integrationTypes";
import type { AppUpdateState } from "../shared/updateTypes";
import type { ModelPricing, UsageOverview } from "../shared/usageTypes";
import { DisplayPreferencesPanel } from "./components/DisplayPreferencesPanel";
import { OwnerMcpPanel } from "./components/OwnerMcpPanel";
import { EnvironmentAuditPanel } from "./components/EnvironmentAuditPanel";
import { HistorySettingsPanel } from "./components/HistorySettingsPanel";
import { IntegrationPanel, needsIntegrationRepair } from "./components/IntegrationPanel";
import { AnalyticsPage, type AnalyticsDrilldownRequest } from "./components/AnalyticsPage";
import { AccountQuotaDashboard } from "./components/AccountQuotaDashboard";
import { CommandPalette } from "./components/CommandPalette";
import { PinnedQuotaStrip } from "./components/PinnedQuotaStrip";
import { SessionAnalysisDialog, type AnalysisTarget } from "./components/SessionAnalysisDialog";
import appIcon from "../../docs/assets/icon.png?no-inline";
import type { OwnerItem, OwnerSnapshot } from "../shared/ownerDashboard";
import { projectDisplayName, UNKNOWN_PROJECT_PATH } from "../shared/projectAttribution";
import { groupSessionsByProject, sessionProjectKey } from "./projectGroups";
import { SessionProjects } from "./components/SessionProjects";
import { SessionWorkspace } from "./components/SessionWorkspace";
import { OwnerDashboard } from "./components/OwnerDashboard";
import { isWorkbench, WorkbenchBar, WorkspaceIcon, WorkspaceNavigation, type WorkspaceView } from "./components/WorkspaceNavigation";
import { MainUpdateButton } from "./components/MainUpdateButton";
import { NotificationPreferencesPanel } from "./components/NotificationPreferencesPanel";
import { OtlpReceiverPanel } from "./components/OtlpReceiverPanel";
import { OtlpExporterPanel } from "./components/OtlpExporterPanel";
import { UpdatePanel } from "./components/UpdatePanel";
import { SupportPanel } from "./components/SupportPanel";
import { WorkReviewPage } from "./components/WorkReviewPage";
import type { MonitorSessionRow } from "./monitorSession";
import { createI18nValue, I18nProvider, resolveLocale } from "./i18n";
import { formatSettingsPathForDisplay } from "./settingsPath";
import { SUPPORT_LINKS } from "./supportLinks";
import { buildSupportDiagnosticsReport } from "./supportDiagnostics";
import { hydrateRowsIfEmpty, reconcileRows } from "./sessionBootstrap";
import {
  type AppThemeId,
} from "./usageDisplaySettings";

type SettingsSectionId =
  | "overview"
  | "integrations"
  | "preferences"
  | "advanced";
type SettingsSection = {
  id: SettingsSectionId;
  label: string;
  summary: string;
};

const WORK_REVIEW_HISTORY_RANGE_DAYS = 30;
const WORK_REVIEW_HISTORY_LIMIT = 500;
const WORK_REVIEW_USAGE_REFRESH_DELAY_MS = 500;

function startOfLocalDay(timestamp: number): number {
  const date = new Date(timestamp);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

export function workReviewTokenRange(now = Date.now()): { start: number; end: number } {
  const start = new Date(startOfLocalDay(now));
  start.setDate(start.getDate() - (WORK_REVIEW_HISTORY_RANGE_DAYS - 1));
  const end = new Date(now);
  end.setDate(end.getDate() + 1);
  end.setHours(0, 0, 0, 0);
  return { start: start.getTime(), end: end.getTime() };
}

export function workReviewHistoryMaxAgeMs(now = Date.now()): number {
  const { start } = workReviewTokenRange(now);
  return Math.max(0, now - start);
}

export function workReviewUsageRefreshKey(overview: UsageOverview | null): number {
  if (!overview) return 0;
  const candidates = [
    overview.updatedAt,
    overview.summary.updatedAt,
    ...overview.sessions.map((session) => session.updatedAt),
  ].filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  return candidates.length > 0 ? Math.max(...candidates) : 0;
}

export function buildFallbackHistoryDiagnostics(enabled: boolean): HistoryDiagnostics {
  return {
    enabled,
    dbPath: "",
    dbSizeBytes: 0,
    estimatedSessionCount: 0,
    estimatedActivityCount: 0,
    lastCleanupAt: null,
  };
}

function systemPrefersLightTheme(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: light)").matches
  );
}

export function resolveAppTheme(
  theme: AppSettings["display"]["theme"],
  systemPrefersLight: boolean,
): AppThemeId {
  if (theme === "system") {
    return systemPrefersLight ? "paper-ops" : "graphite-ops";
  }
  return theme;
}

export function App() {
  const [rows, setRows] = useState<MonitorSessionRow[]>([]);
  const [sessionLoadState, setSessionLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [integrationDiagnostics, setIntegrationDiagnostics] =
    useState<IntegrationDiagnostics | null>(null);
  const [integrationLoading, setIntegrationLoading] = useState(false);
  const [installingAgentId, setInstallingAgentId] = useState<IntegrationAgentId | null>(null);
  const [integrationFeedback, setIntegrationFeedback] = useState<string | null>(null);
  const [integrationError, setIntegrationError] = useState<string | null>(null);
  const [activeView, setActiveView] =
    useState<WorkspaceView>("owner");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [activeSettingsSection, setActiveSettingsSection] =
    useState<SettingsSectionId>("overview");
  const [usageOverview, setUsageOverview] = useState<UsageOverview | null>(null);
  const [historyDiagnostics, setHistoryDiagnostics] = useState<HistoryDiagnostics | null>(null);
  const [historyStoreClearing, setHistoryStoreClearing] = useState(false);
  const [historyStoreVersion, setHistoryStoreVersion] = useState(0);
  const [workReviewHistorySessions, setWorkReviewHistorySessions] = useState<
    SessionHistorySummary[]
  >([]);
  const [workReviewTokenTrendPoints, setWorkReviewTokenTrendPoints] = useState<
    TokenTrendPoint[]
  >([]);
  const [workReviewPricing, setWorkReviewPricing] = useState<ModelPricing[]>([]);
  const [sessionHistoryClearing, setSessionHistoryClearing] = useState(false);
  const [appSettings, setAppSettings] = useState<AppSettings>(defaultAppSettings);
  const [systemPrefersLight, setSystemPrefersLight] = useState(systemPrefersLightTheme);
  const [appSettingsPath, setAppSettingsPath] = useState("");
  const [homeDir, setHomeDir] = useState("");
  const [updateState, setUpdateState] = useState<AppUpdateState | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [historyInspectTarget, setHistoryInspectTarget] = useState<AnalysisTarget | null>(null);
  const [projectKey, setProjectKey] = useState("");
  const [mcpRevision,setMcpRevision] = useState(0);
  const [ownerSnapshot, setOwnerSnapshot] = useState<OwnerSnapshot>();
  const [linkedId, setLinkedId] = useState<string>();
  const selectProject = useCallback((key: string) => {
    setLinkedId(undefined);
    setProjectKey(key);
  }, []);
  const [sessionFocus, setSessionFocus] = useState<{ id?: string; sequence: number }>({ sequence: 0 });
  const [analyticsDrilldown, setAnalyticsDrilldown] = useState<AnalyticsDrilldownRequest | undefined>(undefined);
  const [overviewAudit, setOverviewAudit] = useState<EnvironmentAuditReport | null>(null);
  const focusSession = useCallback((id: string) => {
    setSettingsOpen(false);
    setActiveView("sessions");
    setLinkedId(undefined);
    setProjectKey("");
    setCommandPaletteOpen(false);
    setSessionFocus((current) => ({ id, sequence: current.sequence + 1 }));
  }, []);
  useEffect(() => window.codepal.onFocusSession(focusSession), [focusSession]);
  useEffect(() => {
    if (!window.codepal.onNavigateView) return undefined;
    return window.codepal.onNavigateView((view) => {
      if (view === "sessions" || view === "quotas" || view === "analytics" || view === "owner" || view === "review") {
        setSettingsOpen(false);
        setActiveView(view);
      }
    });
  }, []);
  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return;
      if (event.key.toLowerCase() !== "k") return;
      if (event.defaultPrevented || event.isComposing || settingsOpen || document.querySelector("dialog:modal:not(.command-palette)")) return;
      event.preventDefault();
      setCommandPaletteOpen((open) => !open);
    }
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [settingsOpen]);
  const workReviewTokenRefreshKey = workReviewUsageRefreshKey(usageOverview);
  const appSettingsSaveSequence = useRef(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const settingsOpener = useRef<HTMLElement | null>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const resolvedLocale = resolveLocale(
    appSettings.locale,
    typeof navigator !== "undefined" ? navigator.language : undefined,
  );
  const i18n = createI18nValue(resolvedLocale);
  const unknownProject = i18n.t("tokenStats.unknownProject");
  const projects = useMemo(() => groupSessionsByProject(rows, unknownProject)
    .sort((a, b) => a.name.localeCompare(b.name)), [rows, unknownProject]);
  const workbenchProjects = useMemo(() => {
    const labels = new Map(projects.map(group => [group.key, group.name]));
    const include = (path?: string) => {
      const key = sessionProjectKey(path);
      if (!labels.has(key)) labels.set(key, key === UNKNOWN_PROJECT_PATH ? unknownProject : projectDisplayName(key));
    };
    ownerSnapshot?.items.forEach(item => include(item.project));
    workReviewHistorySessions.forEach(session => include(session.projectPath));
    if (projectKey) include(projectKey);
    return new Map([...labels].sort((a,b) => a[1].localeCompare(b[1])));
  }, [projects, ownerSnapshot, workReviewHistorySessions, projectKey, unknownProject]);
  const mcpProjects = useMemo(() => {
    const paths = new Set(ownerSnapshot?.items.map(item=>sessionProjectKey(item.project)));
    return new Map([...workbenchProjects].filter(([key])=>key.startsWith("/") && paths.has(key)));
  },[workbenchProjects,ownerSnapshot]);
  const linkedItem = ownerSnapshot?.items.find(item => item.id === linkedId);
  const projectFilter = useMemo(() => ({
    groups: projects,
    selected: projects.find(group => group.key === projectKey),
    onChange: selectProject,
  }), [projects, projectKey, selectProject]);
  const scoped = useMemo(() => {
    // Native sessions may belong to nested worktrees. An explicit dispatch link wins over path guesses.
    const linked = linkedItem && new Set(linkedItem.runs.map(run => run.sessionId).filter(Boolean));
    const matches = (row: { id: string; projectPath?: string }) => linked
      ? linked.has(row.id) : !projectKey || sessionProjectKey(row.projectPath) === projectKey;
    return {
      sessions: linked || projectKey ? rows.filter(matches) : rows,
      history: workReviewHistorySessions.filter(matches),
      // Daily project totals would overstate one item's usage.
      trend: linked ? [] : workReviewTokenTrendPoints.filter(point =>
        !projectKey || sessionProjectKey(point.projectPath) === projectKey),
    };
  }, [linkedItem, projectKey, rows, workReviewHistorySessions, workReviewTokenTrendPoints]);
  const inspectItem = (item: OwnerItem, view: "sessions" | "review") => {
    setLinkedId(item.id);
    setProjectKey(sessionProjectKey(item.project));
    setSessionFocus(current => ({ sequence: current.sequence + 1 }));
    setActiveView(view);
  };
  const resolvedTheme = resolveAppTheme(appSettings.display.theme, systemPrefersLight);
  const supportDiagnosticsReport = useMemo(
    () =>
      settingsOpen && activeSettingsSection === "advanced"
        ? buildSupportDiagnosticsReport({
            generatedAt: Date.now(),
            resolvedLocale,
            appSettings,
            appSettingsPath,
            homeDir,
            integrationDiagnostics,
            historyDiagnostics,
            updateState,
          })
        : "",
    [
      settingsOpen,
      activeSettingsSection,
      resolvedLocale,
      appSettings,
      appSettingsPath,
      homeDir,
      integrationDiagnostics,
      historyDiagnostics,
      updateState,
    ],
  );
  const settingsSections: SettingsSection[] = [
    {
      id: "overview",
      label: i18n.t("settings.overview.title"),
      summary: i18n.t("settings.overview.summary"),
    },
    {
      id: "integrations",
      label: i18n.t("settings.integrations.title"),
      summary: i18n.t("settings.integrations.summary"),
    },
    {
      id: "preferences",
      label: i18n.t("settings.preferences.title"),
      summary: i18n.t("settings.preferences.summary"),
    },
    {
      id: "advanced",
      label: i18n.t("settings.advanced.title"),
      summary: i18n.t("settings.advanced.summary"),
    },
  ];
  const activeSettingsSectionConfig =
    settingsSections.find((section) => section.id === activeSettingsSection) ?? settingsSections[0];

  function clearSessionHistory() {
    setSessionHistoryClearing(true);
    return window.codepal
      .clearSessionHistory()
      .then((sessions) => {
        setRows(reconcileRows([], sessions, resolvedLocale));
        return sessions;
      })
      .finally(() => {
        setSessionHistoryClearing(false);
      });
  }

  function loadHistoryDiagnostics(enabled: boolean) {
    return window.codepal
      .getHistoryDiagnostics()
      .then((diagnostics) => {
        setHistoryDiagnostics(diagnostics);
        return diagnostics;
      })
      .catch(() => {
        const diagnostics = buildFallbackHistoryDiagnostics(enabled);
        setHistoryDiagnostics(diagnostics);
        return diagnostics;
      });
  }

  function refreshIntegrations() {
    setIntegrationLoading(true);
    setIntegrationError(null);
    setIntegrationFeedback(null);
    void window.codepal
      .getIntegrationDiagnostics()
      .then((diagnostics) => {
        setIntegrationDiagnostics(diagnostics);
      })
      .catch((error: unknown) => {
        setIntegrationError((error as Error).message);
      })
      .finally(() => {
        setIntegrationLoading(false);
      });
  }

  function refreshSettingsOverview() {
    refreshIntegrations();
    void loadHistoryDiagnostics(appSettings.history.persistenceEnabled);
    if (window.codepal.getEnvironmentAudit) {
      void window.codepal.getEnvironmentAudit().then(setOverviewAudit).catch(() => {});
    }
  }

  function applyIntegrationMutation(
    agentId: IntegrationAgentId,
    action: (agentId: IntegrationAgentId) => Promise<IntegrationInstallResult>,
  ) {
    setInstallingAgentId(agentId);
    setIntegrationError(null);
    setIntegrationFeedback(null);
    void action(agentId)
      .then((result) => {
        setIntegrationFeedback(
          i18n.translateMessage(
            result.message,
            result.messageKey,
            result.messageParams,
          ),
        );
        return window.codepal.getIntegrationDiagnostics();
      })
      .then((diagnostics) => {
        setIntegrationDiagnostics(diagnostics);
      })
      .catch((error: unknown) => {
        setIntegrationError((error as Error).message);
      })
      .finally(() => {
        setInstallingAgentId(null);
      });
  }

  function refreshSettingsSection(section: SettingsSectionId) {
    if (section === "advanced") {
      void loadHistoryDiagnostics(appSettings.history.persistenceEnabled);
      return;
    }
    if (section === "overview") {
      refreshSettingsOverview();
      return;
    }
    refreshIntegrations();
  }

  function openSettingsSection(section: SettingsSectionId) {
    document.querySelector<HTMLDialogElement>("dialog.session-insight[open]")?.close();
    if (!drawerRef.current?.contains(document.activeElement)) {
      settingsOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    setActiveSettingsSection(section);
    setSettingsOpen(true);
    refreshSettingsSection(section);
  }

  function openSettingsDrawer() {
    openSettingsSection("overview");
  }

  function openMaintenanceSettings() {
    openSettingsSection("advanced");
  }

  function closeSettingsDrawer() {
    setSettingsOpen(false);
    setIntegrationFeedback(null);
    setIntegrationError(null);
  }

  useLayoutEffect(() => {
    if (!settingsOpen) {
      const opener = settingsOpener.current;
      if (opener) (opener.isConnected && opener !== document.body ? opener : triggerRef.current)?.focus({ preventScroll: true });
      settingsOpener.current = null;
      return;
    }
    const drawer = drawerRef.current;
    if (!drawer) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeSettingsDrawer();
        return;
      }
      if (e.key !== "Tab") return;
      const focusable = Array.from(drawer!.querySelectorAll<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      )).filter((node) => !node.matches(":disabled") && node.tabIndex >= 0 && node.getClientRects().length > 0);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey) {
        if (document.activeElement === first) {
          e.preventDefault();
          last.focus();
        }
      } else if (document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
    drawer.addEventListener("keydown", handleKeyDown);
    const firstFocusable = drawer.querySelector<HTMLElement>(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    );
    firstFocusable?.focus({ preventScroll: true });
    return () => drawer.removeEventListener("keydown", handleKeyDown);
  }, [settingsOpen]);

  useEffect(() => {
    void reloadAppSettings();
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return undefined;
    }

    const mediaQuery = window.matchMedia("(prefers-color-scheme: light)");
    const updateSystemTheme = () => setSystemPrefersLight(mediaQuery.matches);
    updateSystemTheme();
    mediaQuery.addEventListener?.("change", updateSystemTheme);
    return () => {
      mediaQuery.removeEventListener?.("change", updateSystemTheme);
    };
  }, []);

  function reloadAppSettings() {
    return Promise.all([
      window.codepal.reloadAppSettings(),
      window.codepal.getAppSettingsPath(),
      window.codepal.getHomeDir?.() ?? Promise.resolve(""),
    ]).then(([settings, settingsPath, nextHomeDir]) => {
        setAppSettings(settings);
        setAppSettingsPath(settingsPath);
        setHomeDir(nextHomeDir);
        return Promise.all([
          loadHistoryDiagnostics(settings.history.persistenceEnabled),
        ]).then(() => ({ settings, settingsPath }));
      },
    );
  }

  useEffect(() => {
    let active = true;
    let receivedPush = false;
    const unsub = window.codepal.onSessions((sessions) => {
      receivedPush = true;
      setSessionLoadState("ready");
      setRows((currentRows) => reconcileRows(currentRows, sessions, resolvedLocale));
    });
    void window.codepal.getSessions().then((sessions) => {
      if (!active || receivedPush) {
        return;
      }
      setRows((currentRows) => hydrateRowsIfEmpty(currentRows, sessions, resolvedLocale));
      setSessionLoadState("ready");
    }).catch(() => {
      if (active && !receivedPush) setSessionLoadState("error");
    });
    return () => {
      active = false;
      unsub();
    };
  }, [resolvedLocale]);

  useEffect(() => {
    if (activeView !== "review") return;
    let active = true;
    void window.codepal
      .getSessionHistorySummaries({
        maxAgeMs: workReviewHistoryMaxAgeMs(),
        limit: WORK_REVIEW_HISTORY_LIMIT,
      })
      .then((sessions) => {
        if (active) {
          setWorkReviewHistorySessions(sessions);
        }
      })
      .catch(() => {
        if (active) {
          setWorkReviewHistorySessions([]);
        }
      });
    return () => {
      active = false;
    };
  }, [activeView, historyStoreVersion]);

  useEffect(() => {
    if (activeView !== "review") return;
    let active = true;
    const timeoutId = window.setTimeout(() => {
      const { start, end } = workReviewTokenRange();
      void Promise.all([
        window.codepal.getTokenTrend(start, end, "day"),
        window.codepal.getModelPricing(),
      ])
        .then(([trend, pricing]) => {
          if (!active) {
            return;
          }
          setWorkReviewTokenTrendPoints(trend.points);
          setWorkReviewPricing(pricing);
        })
        .catch(() => {
          if (!active) {
            return;
          }
          setWorkReviewTokenTrendPoints([]);
          setWorkReviewPricing([]);
        });
    }, WORK_REVIEW_USAGE_REFRESH_DELAY_MS);
    return () => {
      active = false;
      window.clearTimeout(timeoutId);
    };
  }, [activeView, historyStoreVersion, workReviewTokenRefreshKey]);

  useEffect(() => {
    let active = true;
    const unsub = window.codepal.onUsageOverview((overview) => {
      setUsageOverview(overview);
    });
    void window.codepal.getUsageOverview().then((overview) => {
      if (!active) {
        return;
      }
      setUsageOverview(overview);
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  useEffect(() => {
    let active = true;
    const unsub = window.codepal.onUpdateState((nextState) => {
      setUpdateState(nextState);
      if (
        nextState.phase !== "checking" &&
        nextState.phase !== "downloading"
      ) {
        setUpdateBusy(false);
      }
    });
    void window.codepal.getUpdateState().then((nextState) => {
      if (active) {
        setUpdateState(nextState);
      }
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  useEffect(() => {
    const unsub = window.codepal.onOpenSettings(() => {
      openSettingsDrawer();
    });
    return unsub;
  }, []);

  function updateAppSettings(nextValue: AppSettingsPatch) {
    const requestId = appSettingsSaveSequence.current + 1;
    appSettingsSaveSequence.current = requestId;
    const previousSettings = appSettings;
    const previousHistoryEnabled = previousSettings.history.persistenceEnabled;
    const optimisticSettings = mergeAppSettings(previousSettings, nextValue);
    setAppSettings(optimisticSettings);
    return window.codepal.updateAppSettings(nextValue).then((settings) => {
      if (appSettingsSaveSequence.current === requestId) {
        setAppSettings(settings);
      }
      if (settings.history.persistenceEnabled === previousHistoryEnabled) {
        return settings;
      }
      return loadHistoryDiagnostics(settings.history.persistenceEnabled).then(() => settings);
    }).catch((error: unknown) => {
      if (appSettingsSaveSequence.current === requestId) {
        setAppSettings(previousSettings);
      }
      throw error;
    });
  }

  function clearPersistedHistory() {
    setHistoryStoreClearing(true);
    return window.codepal
      .clearHistoryStore()
      .then((diagnostics) => {
        setHistoryDiagnostics(diagnostics);
        setWorkReviewHistorySessions([]);
        setWorkReviewTokenTrendPoints([]);
        setHistoryStoreVersion((current) => current + 1);
        return diagnostics;
      })
      .finally(() => {
        setHistoryStoreClearing(false);
      });
  }

  function runUpdateAction(
    action: () => Promise<AppUpdateState>,
    options?: { keepBusyUntilEvent?: boolean },
  ) {
    setUpdateBusy(true);
    return action()
      .then((nextState) => {
        setUpdateState(nextState);
        return nextState;
      })
      .finally(() => {
        if (!options?.keepBusyUntilEvent) {
          setUpdateBusy(false);
        }
      });
  }

  const handleRespond = useCallback((sessionId: string, actionId: string, option: string) => {
    window.codepal.respondToPendingAction(sessionId, actionId, option);
  }, []);
  const integrationAttentionCount = integrationDiagnostics?.agents.filter(needsIntegrationRepair).length ?? "—";
  const listenerSummary = integrationDiagnostics?.listener.mode === "tcp"
    ? `127.0.0.1:${integrationDiagnostics.listener.port}`
    : integrationDiagnostics?.listener.mode === "socket"
      ? integrationDiagnostics.listener.socketPath
      : integrationDiagnostics?.listener.message ?? i18n.t("settings.overview.unknown");
  const navigate = useCallback((view: WorkspaceView) => {
    setActiveView(view);
  }, []);
  const openQuotas = useCallback(() => {
    setActiveView("quotas");
  }, []);
  const openAnalyticsDrilldown = useCallback((request: Omit<AnalyticsDrilldownRequest, "sequence">) => {
    setActiveView("analytics");
    setAnalyticsDrilldown((current) => ({ ...request, sequence: (current?.sequence ?? 0) + 1 }));
  }, []);
  const openIntegrationsSettings = useCallback(() => {
    openSettingsSection("integrations");
  }, []);
  const activeDataSources = useMemo(
    () => (overviewAudit?.dataSources ?? []).filter((src) => src.exists || (src.syncedTokenRows ?? 0) > 0),
    [overviewAudit],
  );
  const orcaIsolatedCount = useMemo(
    () => activeDataSources.filter((src) => src.host === "orca").reduce((sum, src) => sum + src.directoryCount, 0),
    [activeDataSources],
  );
  const dataSourcesSummary = overviewAudit
    ? orcaIsolatedCount > 0
      ? resolvedLocale.startsWith("zh")
        ? `${activeDataSources.length} 个（含 ${orcaIsolatedCount} 个 Orca 目录）`
        : `${activeDataSources.length} (${orcaIsolatedCount} Orca dirs)`
      : String(activeDataSources.length)
    : "—";
  const quotaStrip = useMemo(
    () => (appSettings.display.showInStatusBar ? <PinnedQuotaStrip onOpenQuotas={openQuotas} /> : null),
    [appSettings.display.showInStatusBar, openQuotas],
  );

  const isMac =
    typeof navigator !== "undefined" && /mac/i.test(navigator.platform || navigator.userAgent || "");

  return (
    <I18nProvider locale={resolvedLocale}>
    <div
      className="app app-shell workspace-shell"
      data-platform={isMac ? "darwin" : "other"}
      data-theme={resolvedTheme}
      data-theme-setting={appSettings.display.theme}
    >
      {isMac ? <div className="workspace-titlebar-drag" aria-hidden="true" /> : null}
      <aside className="workspace-sidebar" inert={settingsOpen}>
        <div className="app-header">
          <div className="app-header__meta">
            <img className="workspace-brand-mark" src={appIcon} alt="" />
            <h1 className="app-title">CodePal</h1>
          </div>
        </div>
        <WorkspaceNavigation
          view={activeView}
          onNavigate={navigate}
          onOpenCommandPalette={() => setCommandPaletteOpen(true)}
        >
          {activeView === "sessions" && <SessionProjects filter={projectFilter} />}
        </WorkspaceNavigation>
        <div className="app-header__actions workspace-utilities">
          <MainUpdateButton
            state={updateState}
            busy={updateBusy}
            onOpenMaintenance={openMaintenanceSettings}
            onInstall={() => {
              void runUpdateAction(() => window.codepal.installUpdate());
            }}
          />
          <button
            ref={triggerRef}
            type="button"
            className="app-settings-trigger"
            aria-label={i18n.t("app.openSettings")}
            title={i18n.t("app.openSettings")}
            aria-haspopup="dialog"
            onClick={openSettingsDrawer}
          >
            <WorkspaceIcon id="settings" />
            <span>{i18n.t("app.settings")}</span>
          </button>
        </div>
      </aside>
      <main className={`workspace-main workspace-main--${activeView}`} inert={settingsOpen}>
        {isWorkbench(activeView) && <WorkbenchBar view={activeView} onNavigate={navigate}
          project={projectKey} projects={workbenchProjects} onProject={selectProject}
          item={linkedItem} onClearItem={() => setLinkedId(undefined)} />}
        <Activity mode={activeView === "owner" ? "visible" : "hidden"}>
          <OwnerDashboard snapshot={ownerSnapshot} setSnapshot={setOwnerSnapshot}
            scope={projectKey} changeProject={selectProject} linkedId={linkedItem?.id}
            inspect={inspectItem} navigate={navigate} />
        </Activity>
        <Activity mode={activeView === "sessions" ? "visible" : "hidden"}>
          <SessionWorkspace rows={scoped.sessions} projectFilter={projectFilter} loadState={sessionLoadState}
            scoped={Boolean(projectKey || linkedItem)}
            historyVersion={historyStoreVersion} usageOverview={usageOverview} onRespond={handleRespond}
            focusRequest={sessionFocus} onOpenIntegrations={() => openSettingsSection("integrations")} quotaStrip={quotaStrip} />
        </Activity>
        {activeView === "quotas" && <div className="workspace-quota-page">
          <AccountQuotaDashboard standalone onOpenAnalytics={openAnalyticsDrilldown} />
        </div>}
        {activeView === "analytics" && <AnalyticsPage quotaStrip={quotaStrip} onOpenQuotas={openQuotas}
          onOpenIntegrations={openIntegrationsSettings} drilldownRequest={analyticsDrilldown} />}
        {activeView === "review" && <WorkReviewPage
          key={linkedItem?.id ?? projectKey}
          sessions={scoped.sessions} historySessions={scoped.history}
          usageOverview={usageOverview} tokenTrendPoints={scoped.trend}
          pricing={workReviewPricing} homeDir={homeDir} linked={Boolean(linkedItem)}
          onFocusSession={id => {
            setSessionFocus(current => ({ id, sequence: current.sequence + 1 }));
            setActiveView("sessions");
          }} />}
      </main>
      {settingsOpen ? (
        <button
          type="button"
          className="app-settings-backdrop"
          aria-label={i18n.t("app.closeSettings")}
          onClick={closeSettingsDrawer}
        />
      ) : null}
      <aside
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-label={i18n.t("app.settings.title")}
        className={`app-settings-drawer ${settingsOpen ? "app-settings-drawer--open" : ""}`}
        aria-hidden={!settingsOpen}
        inert={!settingsOpen}
      >
        <div className="app-settings-drawer__header">
          <div>
            <h2 className="app-title">{i18n.t("app.settings.title")}</h2>
          </div>
          <button
            type="button"
            className="app-settings-close"
            aria-label={i18n.t("app.returnToMain")}
            onClick={closeSettingsDrawer}
          >
            {i18n.t("app.settings.close")}
          </button>
        </div>
        <div className="app-settings-drawer__content">
          <nav className="settings-nav" aria-label={i18n.t("app.settings")}>
            {settingsSections.map((section) => (
              <button
                key={section.id}
                type="button"
                className={`settings-nav__item ${
                  activeSettingsSection === section.id ? "settings-nav__item--active" : ""
                }`}
                aria-current={activeSettingsSection === section.id ? "page" : undefined}
                onClick={() => setActiveSettingsSection(section.id)}
              >
                <span className="settings-nav__label">{section.label}</span>
              </button>
            ))}
          </nav>
          <div className="settings-content">
            <section className="settings-section-shell" aria-label={activeSettingsSectionConfig.label}>
              <header className="settings-section-shell__header">
                <h3 className="settings-section-shell__title">{activeSettingsSectionConfig.label}</h3>
                <p className="settings-section-shell__subtitle">
                  {activeSettingsSectionConfig.summary}
                </p>
              </header>
              {activeSettingsSection === "overview" ? (
                <div className="settings-stack">
                  <div className="integration-panel__status-grid">
                    <button
                      type="button"
                      className="display-panel__card display-panel__card--clickable"
                      onClick={() => setActiveSettingsSection("integrations")}
                    >
                      <div className="display-panel__title">{i18n.t("settings.overview.listener")}</div>
                      <div className="integration-panel__summary">{listenerSummary}</div>
                    </button>
                    <button
                      type="button"
                      className="display-panel__card display-panel__card--clickable"
                      onClick={() => setActiveSettingsSection("integrations")}
                    >
                      <div className="display-panel__title">{i18n.t("settings.overview.attention")}</div>
                      <div className="integration-panel__summary">{integrationAttentionCount}</div>
                    </button>
                    <button
                      type="button"
                      className="display-panel__card display-panel__card--clickable"
                      onClick={() => setActiveSettingsSection("integrations")}
                    >
                      <div className="display-panel__title">{i18n.t("settings.overview.dataSources")}</div>
                      <div className="integration-panel__summary">{dataSourcesSummary}</div>
                    </button>
                  </div>
                </div>
              ) : null}
              {activeSettingsSection === "integrations" ? (
                <div className="settings-stack">
                  <OwnerMcpPanel projects={mcpProjects} selected={projectKey || ""} onChange={()=>setMcpRevision(n=>n+1)} />
                  <EnvironmentAuditPanel key={mcpRevision} />
                  <IntegrationPanel
                    showHeader={false}
                    diagnostics={integrationDiagnostics}
                    loading={integrationLoading}
                    installingAgentId={installingAgentId}
                    feedbackMessage={integrationFeedback}
                    errorMessage={integrationError}
                    onRefresh={refreshIntegrations}
                    onInstall={(agentId) => applyIntegrationMutation(agentId, window.codepal.installIntegrationHooks)}
                    onRestore={(agentId) => applyIntegrationMutation(agentId, window.codepal.restoreIntegrationHooks)}
                  />
                </div>
              ) : null}
              {activeSettingsSection === "preferences" ? (
                <div className="settings-stack">
                  <DisplayPreferencesPanel
                    showHeader={false}
                    settings={appSettings.display}
                    onToggleStrip={(nextValue) =>
                      void updateAppSettings({
                        display: {
                          showInStatusBar: nextValue,
                        },
                      })
                    }
                    onThemeChange={(nextValue) =>
                      void updateAppSettings({
                        display: {
                          theme: nextValue,
                        },
                      })
                    }
                    localeSetting={appSettings.locale}
                    onLocaleChange={(nextValue) =>
                      void updateAppSettings({
                        locale: nextValue,
                      })
                    }
                  />
                  <NotificationPreferencesPanel
                    showHeader={false}
                    settings={appSettings.notifications}
                    onUpdate={(patch) =>
                      void updateAppSettings({
                        notifications: patch,
                      })
                    }
                  />
                </div>
              ) : null}
              {activeSettingsSection === "advanced" ? (
                <div className="settings-stack settings-stack--maintenance">
                  <div className="settings-stack__column">
                    <UpdatePanel
                      state={updateState}
                      busy={updateBusy}
                      onCheck={() => {
                        void runUpdateAction(() => window.codepal.checkForUpdates(), {
                          keepBusyUntilEvent: true,
                        });
                      }}
                      onDownload={() => {
                        void runUpdateAction(() => window.codepal.downloadUpdate(), {
                          keepBusyUntilEvent: true,
                        });
                      }}
                      onInstall={() => {
                        void runUpdateAction(() => window.codepal.installUpdate());
                      }}
                      onSkip={() => {
                        void runUpdateAction(() => window.codepal.skipUpdateVersion());
                      }}
                      onClearSkipped={() => {
                        void runUpdateAction(() => window.codepal.clearSkippedUpdateVersion());
                      }}
                    />
                    <OtlpReceiverPanel
                      settings={appSettings.otlpReceiver}
                      onUpdate={(patch) => {
                        void updateAppSettings({
                          otlpReceiver: patch,
                        });
                      }}
                    />
                    <OtlpExporterPanel
                      settings={appSettings.otlpExporter}
                      onUpdate={(patch) => {
                        void updateAppSettings({
                          otlpExporter: patch,
                        });
                      }}
                    />
                    <div
                      className="display-panel__subsection-block"
                      aria-label={i18n.t("settings.yaml.title")}
                    >
                      <div className="display-panel__header">
                        <div className="display-panel__title">{i18n.t("settings.yaml.title")}</div>
                        <div className="display-panel__subtitle">
                          {i18n.t("settings.yaml.subtitle")}
                        </div>
                        {appSettingsPath ? (
                          <div className="display-panel__subtitle">
                            {formatSettingsPathForDisplay(appSettingsPath, homeDir)}
                          </div>
                        ) : null}
                      </div>
                      <div className="display-panel__actions">
                        <button
                          type="button"
                          className="integration-panel__refresh"
                          onClick={() => {
                            void window.codepal.openExternalTarget(appSettingsPath);
                          }}
                        >
                          {i18n.t("settings.yaml.open")}
                        </button>
                        <button
                          type="button"
                          className="integration-panel__refresh integration-panel__refresh--secondary"
                          onClick={() => {
                            void reloadAppSettings();
                          }}
                        >
                          {i18n.t("settings.yaml.reload")}
                        </button>
                      </div>
                    </div>
                  </div>
                  <div className="settings-stack__column">
                    <HistorySettingsPanel
                      settings={appSettings.history}
                      diagnostics={historyDiagnostics}
                      loading={historyStoreClearing}
                      sessionHistoryLoading={sessionHistoryClearing}
                      onUpdate={(patch) => {
                        void updateAppSettings({
                          history: patch,
                        });
                      }}
                      onClear={() => {
                        void clearPersistedHistory();
                      }}
                      onClearSessionHistory={() => {
                        void clearSessionHistory();
                      }}
                    />
                    <SupportPanel
                      diagnosticsReport={supportDiagnosticsReport}
                      showHeader={false}
                      onCopyDiagnostics={() => {
                        void window.codepal.writeClipboardText(supportDiagnosticsReport);
                      }}
                      onOpenPrivacy={() => {
                        void window.codepal.openExternalTarget(SUPPORT_LINKS.privacy);
                      }}
                      onOpenSupportScope={() => {
                        void window.codepal.openExternalTarget(SUPPORT_LINKS.supportScope);
                      }}
                      onOpenTroubleshooting={() => {
                        void window.codepal.openExternalTarget(SUPPORT_LINKS.troubleshooting);
                      }}
                      onOpenIssues={() => {
                        void window.codepal.openExternalTarget(SUPPORT_LINKS.issues);
                      }}
                    />
                  </div>
                </div>
              ) : null}
            </section>
          </div>
        </div>
      </aside>
      {commandPaletteOpen && <CommandPalette
        rows={rows}
        onClose={() => setCommandPaletteOpen(false)}
        onNavigate={navigate}
        onOpenSettings={openSettingsDrawer}
        onFocusSession={focusSession}
        onInspectHistorySession={(hit) => {
          setHistoryInspectTarget({
            sessionId: hit.sessionId,
            title: hit.title,
            agent: hit.tool,
            projectName: hit.projectName,
          });
        }}
      />}
      {historyInspectTarget ? (
        <SessionAnalysisDialog
          target={historyInspectTarget}
          onClose={() => setHistoryInspectTarget(null)}
        />
      ) : null}
    </div>
    </I18nProvider>
  );
}
