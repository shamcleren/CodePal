import { createAntigravitySessionWatcher } from "./antigravity/antigravitySessionWatcher";
import type { AntigravityConversationUsage } from "./antigravity/antigravityUsage";
import { createClaudeSessionWatcher } from "./claude/claudeSessionWatcher";
import { createCodeBuddySessionWatcher } from "./codebuddy/codebuddySessionWatcher";
import { createCodexSessionWatcher } from "./codex/codexSessionWatcher";
import { createCursorSessionWatcher } from "./cursor/cursorSessionWatcher";
import { createGeminiSessionWatcher } from "./gemini/geminiSessionWatcher";
import { createJetBrainsSessionWatcher } from "./jetbrains/jetbrainsSessionWatcher";
import { createOpenCodeSessionWatcher } from "./opencode/opencodeSessionWatcher";
import type { createIntegrationService } from "./integrations/integrationService";
import type { SessionEvent } from "./session/sessionStore";
import type { createSessionStore } from "./session/sessionStore";
import type { UsageSnapshot, TokenUsageWrite } from "../shared/usageTypes";
import type { createUsageStore } from "./usage/usageStore";

type SessionStoreLike = Pick<ReturnType<typeof createSessionStore>, "applyEvent">;
type UsageStoreLike = Pick<ReturnType<typeof createUsageStore>, "applySnapshot">;
type IntegrationServiceLike = Pick<ReturnType<typeof createIntegrationService>, "recordEvent">;

type WatcherSet = {
  codex: ReturnType<typeof createCodexSessionWatcher>;
  claude: ReturnType<typeof createClaudeSessionWatcher>;
  cursor: ReturnType<typeof createCursorSessionWatcher>;
  codeBuddy: ReturnType<typeof createCodeBuddySessionWatcher>;
  jetbrains: ReturnType<typeof createJetBrainsSessionWatcher> | null;
  openCode: ReturnType<typeof createOpenCodeSessionWatcher>;
  gemini: ReturnType<typeof createGeminiSessionWatcher>;
  antigravity: ReturnType<typeof createAntigravitySessionWatcher>;
};

type StartSessionWatchersOptions = {
  homeDir: string;
  env: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  sessionStore: SessionStoreLike;
  usageStore: UsageStoreLike;
  integrationService: IntegrationServiceLike;
  broadcastSessions: () => void;
  broadcastUsageOverview: () => void;
  onSessionEventAccepted?: (event: SessionEvent) => void;
  writeTokenUsage?: (entry: TokenUsageWrite) => void;
  writeUsageSessionSummary?: (summary: NonNullable<AntigravityConversationUsage["summary"]> & { agent: string }) => void;
  createCodexSessionWatcher?: typeof createCodexSessionWatcher;
  createClaudeSessionWatcher?: typeof createClaudeSessionWatcher;
  createCursorSessionWatcher?: typeof createCursorSessionWatcher;
  createCodeBuddySessionWatcher?: typeof createCodeBuddySessionWatcher;
  createJetBrainsSessionWatcher?: typeof createJetBrainsSessionWatcher;
  createOpenCodeSessionWatcher?: typeof createOpenCodeSessionWatcher;
  createGeminiSessionWatcher?: typeof createGeminiSessionWatcher;
  createAntigravitySessionWatcher?: typeof createAntigravitySessionWatcher;
};

function routeSessionEvent(
  sessionStore: SessionStoreLike,
  integrationService: IntegrationServiceLike,
  broadcastSessions: () => void,
  onSessionEventAccepted: ((event: SessionEvent) => void) | undefined,
  event: SessionEvent,
) {
  sessionStore.applyEvent(event);
  integrationService.recordEvent(event.tool, event.status, event.timestamp);
  broadcastSessions();
  onSessionEventAccepted?.(event);
}

function routeUsageSnapshot(
  usageStore: UsageStoreLike,
  broadcastUsageOverview: () => void,
  snapshot: UsageSnapshot,
) {
  usageStore.applySnapshot(snapshot);
  broadcastUsageOverview();
}

function logInitialPollError(label: string, error: unknown) {
  console.error(`[CodePal ${label}] initial poll failed:`, (error as Error).message);
}

export function resolveJetBrainsLogRoot(
  homeDir: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
): string | null {
  const override = env.CODEPAL_JETBRAINS_LOG_ROOT?.trim();
  if (override) {
    return override;
  }

  // The watcher reads gongfeng-chat-agent/log/chat-agent.log under this root.
  if (platform === "darwin") {
    return `${homeDir}/.gongfeng-copilot`;
  }

  return null;
}

export function startSessionWatchers(options: StartSessionWatchersOptions) {
  const makeCodexWatcher = options.createCodexSessionWatcher ?? createCodexSessionWatcher;
  const makeClaudeWatcher = options.createClaudeSessionWatcher ?? createClaudeSessionWatcher;
  const makeCursorWatcher = options.createCursorSessionWatcher ?? createCursorSessionWatcher;
  const makeCodeBuddyWatcher =
    options.createCodeBuddySessionWatcher ?? createCodeBuddySessionWatcher;
  const makeJetBrainsWatcher =
    options.createJetBrainsSessionWatcher ?? createJetBrainsSessionWatcher;
  const makeOpenCodeWatcher =
    options.createOpenCodeSessionWatcher ?? createOpenCodeSessionWatcher;
  const makeGeminiWatcher =
    options.createGeminiSessionWatcher ?? createGeminiSessionWatcher;
  const makeAntigravityWatcher =
    options.createAntigravitySessionWatcher ?? createAntigravitySessionWatcher;
  const jetBrainsLogRoot = resolveJetBrainsLogRoot(
    options.homeDir,
    options.env,
    options.platform,
  );

  const watchers: WatcherSet = {
    codex: makeCodexWatcher({
      sessionsRoot:
        options.env.CODEPAL_CODEX_SESSIONS_ROOT?.trim() || `${options.homeDir}/.codex/sessions`,
      onEvent: (event) =>
        routeSessionEvent(
          options.sessionStore,
          options.integrationService,
          options.broadcastSessions,
          options.onSessionEventAccepted,
          event,
        ),
      onUsageSnapshot: (snapshot) =>
        routeUsageSnapshot(options.usageStore, options.broadcastUsageOverview, snapshot),
      onTokenUsage: options.writeTokenUsage,
    }),
    claude: makeClaudeWatcher({
      projectsRoot:
        options.env.CODEPAL_CLAUDE_PROJECTS_ROOT?.trim() || `${options.homeDir}/.claude/projects`,
      onEvent: (event) =>
        routeSessionEvent(
          options.sessionStore,
          options.integrationService,
          options.broadcastSessions,
          options.onSessionEventAccepted,
          event,
        ),
      onUsageSnapshot: (snapshot) =>
        routeUsageSnapshot(options.usageStore, options.broadcastUsageOverview, snapshot),
      onTokenUsage: options.writeTokenUsage,
    }),
    cursor: makeCursorWatcher({
      projectsRoot:
        options.env.CODEPAL_CURSOR_PROJECTS_ROOT?.trim() || `${options.homeDir}/.cursor/projects`,
      onEvent: (event) =>
        routeSessionEvent(
          options.sessionStore,
          options.integrationService,
          options.broadcastSessions,
          options.onSessionEventAccepted,
          event,
        ),
    }),
    codeBuddy: makeCodeBuddyWatcher({
      projectsRoot:
        options.env.CODEPAL_CODEBUDDY_PROJECTS_ROOT?.trim() ||
        `${options.homeDir}/.codebuddy/projects`,
      appTasksRoot:
        options.env.CODEPAL_CODEBUDDY_APP_TASKS_ROOT?.trim() ||
        `${options.homeDir}/Library/Application Support/CodeBuddy CN/User/globalStorage/tencent.planning-genie/tasks`,
      appHistoryRoot:
        options.env.CODEPAL_CODEBUDDY_APP_HISTORY_ROOT?.trim() ||
        `${options.homeDir}/Library/Application Support/CodeBuddyExtension/Data`,
      onEvent: (event) =>
        routeSessionEvent(
          options.sessionStore,
          options.integrationService,
          options.broadcastSessions,
          options.onSessionEventAccepted,
          event,
        ),
      onUsageSnapshot: (snapshot) =>
        routeUsageSnapshot(options.usageStore, options.broadcastUsageOverview, snapshot),
      onTokenUsage: options.writeTokenUsage,
    }),
    jetbrains: jetBrainsLogRoot
      ? makeJetBrainsWatcher({
          logRoot: jetBrainsLogRoot,
          onEvent: (event) =>
            routeSessionEvent(
            options.sessionStore,
            options.integrationService,
            options.broadcastSessions,
            options.onSessionEventAccepted,
            event,
          ),
        })
      : null,
    openCode: makeOpenCodeWatcher({
      storageRoot:
        options.env.CODEPAL_OPENCODE_STORAGE_ROOT?.trim() ||
        `${options.homeDir}/.local/share/opencode/storage`,
      onEvent: (event) =>
        routeSessionEvent(
          options.sessionStore,
          options.integrationService,
          options.broadcastSessions,
          options.onSessionEventAccepted,
          event,
        ),
      onUsageSnapshot: (snapshot) =>
        routeUsageSnapshot(options.usageStore, options.broadcastUsageOverview, snapshot),
      onTokenUsage: options.writeTokenUsage,
    }),
    gemini: makeGeminiWatcher({
      tmpRoot:
        options.env.CODEPAL_GEMINI_TMP_ROOT?.trim() || `${options.homeDir}/.gemini/tmp`,
      onEvent: (event) =>
        routeSessionEvent(
          options.sessionStore,
          options.integrationService,
          options.broadcastSessions,
          options.onSessionEventAccepted,
          event,
        ),
      onUsageSnapshot: (snapshot) =>
        routeUsageSnapshot(options.usageStore, options.broadcastUsageOverview, snapshot),
      onTokenUsage: options.writeTokenUsage,
    }),
    antigravity: makeAntigravityWatcher({
      homeDir: options.homeDir,
      env: options.env,
      platform: options.platform,
      onEvent: (event) =>
        routeSessionEvent(
          options.sessionStore,
          options.integrationService,
          options.broadcastSessions,
          options.onSessionEventAccepted,
          event,
        ),
      onUsageSnapshot: (snapshot) =>
        routeUsageSnapshot(options.usageStore, options.broadcastUsageOverview, snapshot),
      onTokenUsage: options.writeTokenUsage,
      onUsageSummary: options.writeUsageSessionSummary,
    }),
  };

  void watchers.codex.pollOnce().catch((error) => {
    logInitialPollError("Codex", error);
  });
  void watchers.claude.pollOnce().catch((error) => {
    logInitialPollError("Claude", error);
  });
  void watchers.cursor.pollOnce().catch((error) => {
    logInitialPollError("Cursor", error);
  });
  void watchers.codeBuddy.pollOnce().catch((error) => {
    logInitialPollError("CodeBuddy", error);
  });
  if (watchers.jetbrains) {
    void watchers.jetbrains.pollOnce().catch((error) => {
      logInitialPollError("JetBrains", error);
    });
  }
  void watchers.openCode.pollOnce().catch((error) => {
    logInitialPollError("OpenCode", error);
  });
  void watchers.gemini.pollOnce().catch((error) => {
    logInitialPollError("Gemini", error);
  });
  void watchers.antigravity.pollOnce().catch((error) => {
    logInitialPollError("Antigravity", error);
  });

  watchers.codex.start();
  watchers.claude.start();
  watchers.cursor.start();
  watchers.codeBuddy.start();
  watchers.jetbrains?.start();
  watchers.openCode.start();
  watchers.gemini.start();
  watchers.antigravity.start();

  return {
    stop() {
      watchers.codex.stop();
      watchers.claude.stop();
      watchers.cursor.stop();
      watchers.codeBuddy.stop();
      watchers.jetbrains?.stop();
      watchers.openCode.stop();
      watchers.gemini.stop();
      watchers.antigravity.stop();
    },
  };
}
