import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import type { SessionJumpTarget } from "../../shared/sessionTypes";
import { normalizeCodexThreadId } from "../../shared/capabilityResolver";
import { isUnknownProjectPath } from "../../shared/projectAttribution";
import { appNameForOpen, normalizeTtyPath } from "../hook/terminalMeta";

const execFileAsyncDefault = promisify(execFile);

export type ExecFileLike = (
  file: string,
  args: readonly string[],
) => Promise<{ stdout: string; stderr: string }>;

export type SessionJumpResult =
  | { ok: true; mode: "precise" | "activate_app" }
  | { ok: false; error: string };

export type SessionJumpService = {
  jumpTo(target: SessionJumpTarget): Promise<SessionJumpResult>;
};

export type OrcaSessionLocation = {
  orcaSessionId: string;
  workspaceId?: string;
  workspaceKind?: string;
};

type SessionJumpServiceDeps = {
  findWindow?: (target: SessionJumpTarget) => Promise<boolean>;
  activateApp?: (appName: string, workspacePath?: string) => Promise<boolean>;
  execFileImpl?: ExecFileLike;
  pathExists?: (targetPath: string) => boolean;
  resolveOrcaSession?: (target: SessionJumpTarget) => OrcaSessionLocation | null;
};

const FOLDER_CAPABLE_APPS = new Set([
  "cursor",
  "visual studio code",
  "codebuddy",
  "codebuddy cn",
  "codebuddy ide",
  "goland",
  "pycharm",
  "intellij idea",
  "webstorm",
  "clion",
  "rider",
  "phpstorm",
  "rubymine",
  "android studio",
  "fleet",
  "datagrip",
  "zed",
]);

const APP_ACTIVATION_ALIASES: Record<string, readonly string[]> = {
  codex: ["Codex", "ChatGPT"],
  codebuddy: ["CodeBuddy", "CodeBuddy CN", "CodeBuddy IDE"],
  "codebuddy cn": ["CodeBuddy CN", "CodeBuddy", "CodeBuddy IDE"],
  iterm: ["iTerm", "iTerm2"],
  "iterm.app": ["iTerm", "iTerm2"],
  iterm2: ["iTerm2", "iTerm"],
};

const CLI_AGENT_COMMAND_PATTERNS: Record<string, RegExp> = {
  claude: /(?:^|\/|\s)claude(?:\s|$)/i,
  codex: /(?:^|\/|\s)codex(?:\s|$)/i,
  antigravity: /(?:^|\/|\s)agy(?:\s|$)/i,
  opencode: /(?:^|\/|\s)opencode(?:\s|$)/i,
  gemini: /(?:^|\/|\s)gemini(?:\s|$)/i,
  qoder: /(?:^|\/|\s)qoder(?:\s|$)/i,
  qwen: /(?:^|\/|\s)qwen(?:\s|$)/i,
  factory: /(?:^|\/|\s)(?:droid|factory)(?:\s|$)/i,
  codebuddy: /(?:^|\/|\s)codebuddy(?:\s|$)/i,
};

async function execQuiet(exec: ExecFileLike, file: string, args: readonly string[]): Promise<boolean> {
  try {
    await exec(file, args);
    return true;
  } catch {
    return false;
  }
}

function normalizePathForCompare(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed || isUnknownProjectPath(trimmed) || !path.isAbsolute(trimmed)) {
    return undefined;
  }
  const normalized = path.normalize(trimmed).replace(/\/+$/, "");
  return normalized || "/";
}

async function activateHostTerminalApp(
  rawAppName: string | undefined,
  exec: ExecFileLike,
): Promise<void> {
  const mapped = appNameForOpen(rawAppName);
  if (!mapped) return;
  const aliases = APP_ACTIVATION_ALIASES[mapped.toLowerCase()] ?? [mapped];
  for (const app of aliases) {
    if (await execQuiet(exec, "open", ["-a", app])) {
      return;
    }
  }
}

async function focusTmuxPane(target: SessionJumpTarget, exec: ExecFileLike): Promise<boolean> {
  const pane = target.tmuxPane;
  if (!pane) return false;

  const env = target.tmuxSocket ? ["-S", target.tmuxSocket] : [];
  // `switch-client -t <pane>` moves the attached client to the pane's session/window/pane.
  // When no client is attached (e.g. tmux running in detached state), it fails — which is
  // fine, we drop to the next strategy.
  if (!(await execQuiet(exec, "tmux", [...env, "switch-client", "-t", pane]))) {
    return false;
  }
  // Best-effort: select the target window and pane, then bring the host terminal forward.
  await execQuiet(exec, "tmux", [...env, "select-window", "-t", pane]);
  await execQuiet(exec, "tmux", [...env, "select-pane", "-t", pane]);
  await activateHostTerminalApp(target.appName, exec);
  return true;
}

function shellEscapeAppleScriptString(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

async function focusITerm2Session(target: SessionJumpTarget, exec: ExecFileLike): Promise<boolean> {
  const sid = target.terminalSessionId;
  if (!sid) return false;
  const script = `
if application "iTerm" is not running then error "not_running"
tell application "iTerm"
  repeat with w in windows
    repeat with t in tabs of w
      repeat with s in sessions of t
        if id of s as string is "${shellEscapeAppleScriptString(sid)}" then
          select s
          select t
          set index of w to 1
          activate
          return "found"
        end if
      end repeat
    end repeat
  end repeat
end tell
error "not_found"`;
  return execQuiet(exec, "osascript", ["-e", script]);
}

async function focusITerm2ByTty(tty: string | undefined, exec: ExecFileLike): Promise<boolean> {
  if (!tty) return false;
  const script = `
if application "iTerm" is not running then error "not_running"
tell application "iTerm"
  repeat with w in windows
    repeat with t in tabs of w
      repeat with s in sessions of t
        if (tty of s as string) is "${shellEscapeAppleScriptString(tty)}" then
          select s
          select t
          set index of w to 1
          activate
          return "found"
        end if
      end repeat
    end repeat
  end repeat
end tell
error "not_found"`;
  return execQuiet(exec, "osascript", ["-e", script]);
}

async function focusWezTermPane(target: SessionJumpTarget, exec: ExecFileLike): Promise<boolean> {
  const pane = target.weztermPane;
  if (!pane) return false;
  // `wezterm cli activate-pane --pane-id <id>` brings WezTerm forward and
  // focuses the matching pane. WezTerm itself doesn't get app-activated by
  // this call on macOS, so follow up with osascript to ensure it's frontmost.
  if (!(await execQuiet(exec, "wezterm", ["cli", "activate-pane", "--pane-id", pane]))) {
    return false;
  }
  await execQuiet(exec, "osascript", ["-e", `tell application "WezTerm" to activate`]);
  return true;
}

async function focusKittyWindow(target: SessionJumpTarget, exec: ExecFileLike): Promise<boolean> {
  const id = target.kittyWindow;
  if (!id) return false;
  // Requires `allow_remote_control yes` (or `socket-only`) in the user's
  // kitty.conf — without it the call returns non-zero and we fall through.
  if (!(await execQuiet(exec, "kitten", ["@", "focus-window", "--match", `id:${id}`]))) {
    return false;
  }
  await execQuiet(exec, "osascript", ["-e", `tell application "kitty" to activate`]);
  return true;
}

async function focusGhosttySession(target: SessionJumpTarget, exec: ExecFileLike): Promise<boolean> {
  // Ghostty's AppleScript surface is minimal — it exposes "activate" but no
  // per-tab / per-session selection as of v1.x. Best-effort: bring the app
  // forward. Tab-level selection would require AX APIs and is deferred.
  if (target.appName !== "Ghostty" && target.appName !== "ghostty") return false;
  return execQuiet(exec, "osascript", ["-e", `tell application "Ghostty" to activate`]);
}

async function focusTerminalAppByTty(target: SessionJumpTarget, exec: ExecFileLike): Promise<boolean> {
  const tty = target.tty;
  if (!tty) return false;
  // Find the Terminal.app window/tab whose tty matches, then select and activate it.
  const script = `
if application "Terminal" is not running then error "not_running"
tell application "Terminal"
  repeat with w in windows
    repeat with t in tabs of w
      if (tty of t as string) is "${shellEscapeAppleScriptString(tty)}" then
        set selected of t to true
        set index of w to 1
        activate
        return "found"
      end if
    end repeat
  end repeat
end tell
error "not_found"`;
  return execQuiet(exec, "osascript", ["-e", script]);
}

async function focusCodexThreadDeepLink(
  target: SessionJumpTarget,
  exec: ExecFileLike,
): Promise<boolean> {
  if (target.agent !== "codex") return false;
  const threadId =
    normalizeCodexThreadId(target.conversationId) ??
    normalizeCodexThreadId(target.sessionId);
  if (!threadId) return false;
  return execQuiet(exec, "open", [`codex://threads/${threadId}`]);
}

async function focusTtyAcrossTerminals(
  target: SessionJumpTarget,
  tty: string,
  exec: ExecFileLike,
): Promise<boolean> {
  // 1. Check if the TTY belongs to a tmux pane.
  try {
    const { stdout } = await exec("tmux", ["list-panes", "-a", "-F", "#{pane_tty}\t#{pane_id}"]);
    for (const line of stdout.split(/\r?\n/)) {
      const [paneTty, paneId] = line.split("\t");
      if (paneTty?.trim() === tty && paneId?.trim()) {
        if (await focusTmuxPane({ ...target, tmuxPane: paneId.trim() }, exec)) {
          return true;
        }
      }
    }
  } catch {
    // tmux not running or not installed
  }

  // 2. Match directly in iTerm2 or Terminal.app.
  if (await focusITerm2ByTty(tty, exec)) return true;
  if (await focusTerminalAppByTty({ ...target, tty }, exec)) return true;
  return false;
}

async function focusLiveCliProcessByWorkspace(
  target: SessionJumpTarget,
  exec: ExecFileLike,
): Promise<boolean> {
  const pattern = CLI_AGENT_COMMAND_PATTERNS[target.agent];
  const workspacePath = normalizePathForCompare(target.workspacePath);
  if (!pattern || !workspacePath) return false;

  let psOut = "";
  try {
    const res = await exec("ps", ["-axo", "pid=,tty=,command="]);
    psOut = res.stdout;
  } catch {
    return false;
  }

  const candidates: Array<{ pid: string; tty: string }> = [];
  for (const rawLine of psOut.split(/\r?\n/)) {
    const match = rawLine.trim().match(/^(\d+)\s+(\S+)\s+(.+)$/);
    if (!match) continue;
    const [, pid, rawTty, command] = match;
    const tty = normalizeTtyPath(rawTty);
    if (!tty) continue;
    if (!pattern.test(command)) continue;
    if (/codepal|hook-cli|vitest/i.test(command)) continue;
    candidates.push({ pid, tty });
    if (candidates.length >= 25) break;
  }
  if (candidates.length === 0) return false;

  let lsofOut = "";
  try {
    const res = await exec("lsof", [
      "-a",
      "-d",
      "cwd",
      "-Fn",
      "-p",
      candidates.map((c) => c.pid).join(","),
    ]);
    lsofOut = res.stdout;
  } catch {
    return false;
  }

  const cwdByPid = new Map<string, string>();
  let currentPid: string | null = null;
  for (const line of lsofOut.split(/\r?\n/)) {
    if (line.startsWith("p")) {
      currentPid = line.slice(1).trim();
    } else if (line.startsWith("n") && currentPid) {
      const normalizedCwd = normalizePathForCompare(line.slice(1));
      if (normalizedCwd) {
        cwdByPid.set(currentPid, normalizedCwd);
      }
    }
  }

  const exactMatch = candidates.find((c) => cwdByPid.get(c.pid) === workspacePath);
  const subPathMatch =
    exactMatch ??
    candidates.find((c) => {
      const cwd = cwdByPid.get(c.pid);
      return cwd ? cwd.startsWith(`${workspacePath}/`) : false;
    });
  if (!subPathMatch) return false;

  return focusTtyAcrossTerminals(target, subPathMatch.tty, exec);
}

async function focusAppWindowByTitleHint(
  appName: string,
  titleHint: string,
  exec: ExecFileLike,
): Promise<boolean> {
  const cleanHint = titleHint.trim();
  if (!cleanHint) return false;
  const escapedApp = shellEscapeAppleScriptString(appName);
  const escapedHint = shellEscapeAppleScriptString(cleanHint);
  const script = `
tell application "System Events"
  if not (exists process "${escapedApp}") then error "not_running"
  tell process "${escapedApp}"
    repeat with w in windows
      if (name of w as string) contains "${escapedHint}" then
        perform action "AXRaise" of w
        set frontmost to true
        return "found"
      end if
    end repeat
  end tell
end tell
error "not_found"`;
  return execQuiet(exec, "osascript", ["-e", script]);
}

function buildDefaultFindWindow(exec: ExecFileLike) {
  return async function defaultFindWindow(target: SessionJumpTarget): Promise<boolean> {
    // Priority order: tmux first (hierarchical — the pane lives inside some
    // terminal emulator, so landing the client on the right pane implicitly
    // focuses the outer window), then the emulator-specific strategies, then
    // native desktop deep-links (such as Codex `codex://threads/<uuid>`), then
    // live CLI process TTY discovery for hook-less CLI sessions.
    if (await focusTmuxPane(target, exec)) return true;
    if (await focusWezTermPane(target, exec)) return true;
    if (await focusKittyWindow(target, exec)) return true;
    if (await focusITerm2Session(target, exec)) return true;
    const preferTerminalApp = target.appName?.trim().toLowerCase() === "terminal";
    if (preferTerminalApp) {
      if (await focusTerminalAppByTty(target, exec)) return true;
      if (target.tty && (await focusITerm2ByTty(target.tty, exec))) return true;
    } else {
      if (target.tty && (await focusITerm2ByTty(target.tty, exec))) return true;
      if (await focusTerminalAppByTty(target, exec)) return true;
    }
    if (await focusCodexThreadDeepLink(target, exec)) return true;
    if (await focusLiveCliProcessByWorkspace(target, exec)) return true;
    if (await focusGhosttySession(target, exec)) return true;
    return false;
  };
}

function buildDefaultActivateApp(
  exec: ExecFileLike,
  pathExists: (targetPath: string) => boolean,
) {
  return async function defaultActivateApp(
    appName: string,
    workspacePath?: string,
  ): Promise<boolean> {
    const normalizedApp = appNameForOpen(appName) ?? appName.trim();
    if (!normalizedApp) return false;

    const validWorkspacePath = normalizePathForCompare(workspacePath);
    const hasExistingWorkspace = Boolean(validWorkspacePath && pathExists(validWorkspacePath));
    const candidates = APP_ACTIVATION_ALIASES[normalizedApp.toLowerCase()] ?? [normalizedApp];

    if (normalizedApp.toLowerCase() === "antigravity" && validWorkspacePath) {
      const folderName = path.basename(validWorkspacePath);
      if (folderName && (await focusAppWindowByTitleHint("Antigravity", folderName, exec))) {
        return true;
      }
    }

    for (const candidate of candidates) {
      const acceptsFolder = FOLDER_CAPABLE_APPS.has(candidate.toLowerCase());
      if (acceptsFolder && hasExistingWorkspace && validWorkspacePath) {
        if (await execQuiet(exec, "open", ["-a", candidate, validWorkspacePath])) {
          return true;
        }
      }
      if (await execQuiet(exec, "open", ["-a", candidate])) {
        return true;
      }
    }
    return false;
  };
}

function collectNativeSessionCandidateIds(target: SessionJumpTarget): string[] {
  const candidates = new Set<string>();
  const add = (raw: string | undefined) => {
    const trimmed = raw?.trim();
    if (!trimmed) return;
    candidates.add(trimmed);
    const stripped = trimmed.replace(/^(?:antigravity|claude|codex|cursor|codebuddy|opencode|gemini):/i, "");
    if (stripped && stripped !== trimmed) {
      candidates.add(stripped);
    }
    const codexId = normalizeCodexThreadId(trimmed);
    if (codexId) {
      candidates.add(codexId);
    }
  };
  add(target.conversationId);
  add(target.sessionId);
  return [...candidates];
}

export function lookupOrcaSessionInDb(
  dbPath: string,
  candidateIds: readonly string[],
): OrcaSessionLocation | null {
  if (candidateIds.length === 0 || !fs.existsSync(dbPath)) return null;
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true, allowExtension: false });
    db.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF;");
    const stmt = db.prepare(`
      SELECT session_id AS orcaSessionId,
             json_extract(record_json, '$.location.workspaceId') AS workspaceId,
             json_extract(record_json, '$.location.workspaceKind') AS workspaceKind
      FROM agent_session_records, json_each(record_json, '$.providerHandleChain') h
      WHERE json_valid(record_json)
        AND coalesce(
          json_extract(h.value, '$.handle.threadId'),
          json_extract(h.value, '$.handle.sessionId'),
          json_extract(h.value, '$.handle.nativeId')
        ) = ?
      ORDER BY agent_session_records.rowid DESC
      LIMIT 1
    `);
    for (const id of candidateIds) {
      const row = stmt.get(id) as
        | { orcaSessionId?: unknown; workspaceId?: unknown; workspaceKind?: unknown }
        | undefined;
      if (row && typeof row.orcaSessionId === "string" && row.orcaSessionId.trim()) {
        return {
          orcaSessionId: row.orcaSessionId.trim(),
          ...(typeof row.workspaceId === "string" && row.workspaceId.trim()
            ? { workspaceId: row.workspaceId.trim() }
            : {}),
          ...(typeof row.workspaceKind === "string" && row.workspaceKind.trim()
            ? { workspaceKind: row.workspaceKind.trim() }
            : {}),
        };
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    try {
      db?.close();
    } catch {
      // ignore close errors
    }
  }
}

function defaultResolveOrcaSession(target: SessionJumpTarget): OrcaSessionLocation | null {
  const candidateIds = collectNativeSessionCandidateIds(target);
  if (candidateIds.length === 0) return null;
  const dbPath = path.join(os.homedir(), "Library", "Application Support", "Orca", "agent-session-domain.db");
  return lookupOrcaSessionInDb(dbPath, candidateIds);
}

function resolveOrcaCliPath(pathExists: (targetPath: string) => boolean): string {
  const knownPaths = [
    "/Applications/Orca.app/Contents/Resources/bin/orca",
    "/opt/homebrew/bin/orca",
    "/usr/local/bin/orca",
  ];
  for (const candidate of knownPaths) {
    if (pathExists(candidate)) return candidate;
  }
  return "orca";
}

async function jumpToOrcaSession(
  location: OrcaSessionLocation,
  exec: ExecFileLike,
  pathExists: (targetPath: string) => boolean,
): Promise<SessionJumpResult | null> {
  const workspaceId = location.workspaceId?.trim();
  const isGitWorktree =
    Boolean(workspaceId) &&
    !workspaceId!.startsWith("folder:") &&
    (location.workspaceKind === "git-worktree" || workspaceId!.includes("::"));

  if (isGitWorktree && workspaceId) {
    const orcaBin = resolveOrcaCliPath(pathExists);
    const activatedWorktree = await execQuiet(exec, orcaBin, [
      "worktree",
      "activate",
      "--worktree",
      `id:${workspaceId}`,
      "--json",
    ]);
    const openedApp = await execQuiet(exec, "open", ["-a", "Orca"]);
    if (activatedWorktree && openedApp) {
      return { ok: true, mode: "precise" };
    }
    if (openedApp || activatedWorktree) {
      return { ok: true, mode: "activate_app" };
    }
    return null;
  }

  if (await execQuiet(exec, "open", ["-a", "Orca"])) {
    return { ok: true, mode: "activate_app" };
  }
  return null;
}

export function createSessionJumpService(
  deps: SessionJumpServiceDeps = {},
): SessionJumpService {
  const exec = deps.execFileImpl ?? execFileAsyncDefault;
  const pathExists = deps.pathExists ?? ((targetPath: string) => fs.existsSync(targetPath));
  const findWindow = deps.findWindow ?? buildDefaultFindWindow(exec);
  const activateApp = deps.activateApp ?? buildDefaultActivateApp(exec, pathExists);
  const resolveOrcaSession = deps.resolveOrcaSession ?? defaultResolveOrcaSession;

  return {
    async jumpTo(target: SessionJumpTarget): Promise<SessionJumpResult> {
      const orcaLocation = resolveOrcaSession(target);
      if (orcaLocation) {
        const orcaResult = await jumpToOrcaSession(orcaLocation, exec, pathExists);
        if (orcaResult) {
          return orcaResult;
        }
      }

      if (await findWindow(target)) {
        return { ok: true, mode: "precise" };
      }

      if (target.appName && (await activateApp(target.appName, target.workspacePath))) {
        return { ok: true, mode: "activate_app" };
      }

      return {
        ok: false,
        error: "Unable to locate or activate the original tool",
      };
    },
  };
}
