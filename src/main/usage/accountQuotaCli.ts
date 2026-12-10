import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import type { AccountQuotaReading, AccountQuotaWindow } from "../../shared/accountQuotaTypes";
import { parseAntigravityQuota, parseCodexQuota, record } from "./accountQuotaParsers";
import { readCursorUsageScreen } from "./cursorCliQuota";

const run = promisify(execFile);
const home = homedir();
// Finder launches do not inherit terminal startup files, and Codex may be a Node shim.
const paths = [...new Set([
  ...((process.env.PATH ?? "").split(delimiter).filter(isAbsolute)),
  join(home, ".local/bin"), join(home, ".agy/bin"), join(home, "npm-global/bin"),
  "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin",
])];
const env = { ...process.env, PATH: paths.join(delimiter) };
const processOptions = { env, cwd: home, timeout: 8_000, maxBuffer: 256 * 1024, windowsHide: true };

async function* cliCandidates(name: string, searchPaths: readonly string[]) {
  for (const path of searchPaths) {
    const candidate = join(path, name);
    try { await access(candidate, constants.X_OK); } catch { continue; }
    yield candidate;
  }
}

async function findCli(name: string): Promise<string | undefined> {
  for await (const candidate of cliCandidates(name, paths)) return candidate;
}

export function quotaReading(windows: AccountQuotaWindow[]): AccountQuotaReading {
  return windows.length ? { status: "ready", windows, checkedAt: Date.now() } : { status: "unavailable", windows: [] };
}

export type CursorQuotaResult = AccountQuotaReading & { accountKey?: string };

export async function readCursorQuota(workspace: string, signal?: AbortSignal, locate = findCli): Promise<CursorQuotaResult> {
  if (process.platform !== "darwin") return { status: "official-dashboard", windows: [] };
  const binary = await locate("cursor-agent") ?? await locate("agent");
  if (!binary) return { status: "install", windows: [] };
  const options = {
    ...processOptions,
    env: { ...env, CODEPAL_CURSOR_QUOTA_LOOKUP: "1" },
    timeout: 20_000,
    signal,
  };
  let accountKey: string | undefined;
  try {
    const { stdout: help } = await run(binary, ["--help"], options);
    if (!help.includes("Start the Cursor Agent")) return { status: "install", windows: [] };
    if (!/^\s+status(?:\|whoami)?\s/m.test(help)) return { status: "upgrade", windows: [] };
    const { stdout } = await run(binary, ["status", "--format", "json"], options);
    const { isAuthenticated, userInfo } = record(JSON.parse(stdout));
    if (isAuthenticated !== true) return { status: isAuthenticated === false ? "sign-in" : "unavailable", windows: [] };
    const identity = record(userInfo);
    const { userId, teamId } = identity;
    // Only the main process uses this in-memory key to match a previous reading to the same account and team.
    if (Object.hasOwn(identity, "teamId") && ((typeof userId === "string" && userId) || typeof userId === "number")) {
      accountKey = createHash("sha256").update(JSON.stringify([userId, teamId])).digest("hex");
    }
    return { ...await readCursorUsageScreen(binary, workspace, env, signal), accountKey };
  } catch (error) {
    const { code, stdout, stderr } = record(error);
    if (code === 3 || (typeof stdout === "string" && /"isAuthenticated"\s*:\s*false/.test(stdout))) {
      return { status: "sign-in", windows: [] };
    }
    if (code === 4 || (typeof stderr === "string" && /unknown option.*--format/i.test(stderr))) {
      return { status: "upgrade", windows: [] };
    }
    return { status: "unavailable", windows: [], accountKey };
  }
}

export function agySupportsReadOnlyUsage(version: string): boolean {
  const match = version.trim().match(/^(?:agy\s+)?v?(\d+)\.(\d+)\.(\d+)(?:\+\S+)?$/i);
  if (!match) return false;
  const [, major, minor, patch] = match.map(Number);
  // The no-agent JSON command is confirmed on 1.2.7; never pass it as a prompt to older builds.
  return major > 1 || (major === 1 && (minor > 2 || (minor === 2 && patch >= 7)));
}

export async function readAntigravityQuota(): Promise<AccountQuotaReading> {
  const binary = await findCli("agy");
  if (!binary) return { status: "install", windows: [] };
  try {
    const { stdout: version } = await run(binary, ["--version"], processOptions);
    if (!agySupportsReadOnlyUsage(version)) return { status: "upgrade", windows: [] };
    // Explicitly enable built-in slash commands even if headless prompts normally bypass them.
    // An incompatible CLI must fail on the option; never retry in ordinary prompt mode.
    const { stdout } = await run(
      binary,
      ["--disable-slash-commands=false", "-p", "/usage", "--output-format", "json"],
      { ...processOptions, timeout: 20_000 },
    );
    return quotaReading(parseAntigravityQuota(JSON.parse(stdout.replace(/^\uFEFF/, ""))));
  } catch (error) {
    const stderr = record(error).stderr;
    const signIn = typeof stderr === "string" && /authentication required|not authenticated|sign in|log in/i.test(stderr);
    return { status: signIn ? "sign-in" : "unavailable", windows: [] };
  }
}

async function codexRateLimits(binary: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, ["app-server", "--listen", "stdio://"], {
      env, cwd: home, stdio: ["pipe", "pipe", "ignore"], windowsHide: true,
    });
    const lines = createInterface({ input: child.stdout });
    let finished = false;
    let initialized = false;
    const timer = setTimeout(() => finish(new Error("Codex quota lookup timed out")), 8_000);
    function finish(error?: Error, result?: unknown) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      lines.close();
      child.stdin.destroy();
      child.kill();
      if (error) reject(error);
      else resolve(result);
    }
    function send(message: object) {
      if (!finished) child.stdin.write(JSON.stringify(message) + "\n");
    }
    child.on("error", finish);
    child.stdin.on("error", finish);
    child.on("close", () => finish(new Error("Codex app-server exited")));
    lines.on("line", (line) => {
      let message: Record<string, unknown>;
      try { message = record(JSON.parse(line)); } catch { return; }
      if (message.id === 1 && !initialized) {
        if (message.error) return finish(new Error("Codex initialization rejected"));
        initialized = true;
        send({ method: "initialized" });
        send({ id: 2, method: "account/rateLimits/read" });
      } else if (message.id === 2 && initialized) {
        if (message.error) finish(new Error("Codex quota unavailable"));
        else finish(undefined, message.result);
      }
    });
    send({ id: 1, method: "initialize", params: {
      clientInfo: { name: "codepal", version: "1" },
      capabilities: { optOutNotificationMethods: ["account/rateLimits/updated"] },
    } });
  });
}

export async function readCodexQuota(searchPaths: readonly string[] = [
  ...paths,
  "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS",
]): Promise<AccountQuotaReading> {
  let found = false;
  for await (const binary of cliCandidates("codex", searchPaths)) {
    found = true;
    try {
      return quotaReading(parseCodexQuota(await codexRateLimits(binary)));
    } catch {
      // An npm shim can exist on PATH even when its platform binary is missing.
    }
  }
  return { status: found ? "unavailable" : "install", windows: [] };
}
