import { execFile, spawn } from "node:child_process";
import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import type { AccountQuotaReading, AccountQuotaWindow } from "../../shared/accountQuotaTypes";
import { parseAntigravityQuota, parseCodexQuota, record } from "./accountQuotaParsers";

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

async function findCli(name: string): Promise<string | undefined> {
  for (const path of paths) {
    const candidate = join(path, name);
    try { await access(candidate, constants.X_OK); return candidate; } catch { /* next directory */ }
  }
}

export function quotaReading(windows: AccountQuotaWindow[]): AccountQuotaReading {
  return windows.length ? { status: "ready", windows, checkedAt: Date.now() } : { status: "unavailable", windows: [] };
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
    const { stdout } = await run(binary, ["-p", "/usage", "--output-format", "json"], processOptions);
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
    child.on("exit", () => finish(new Error("Codex app-server exited")));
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

export async function readCodexQuota(): Promise<AccountQuotaReading> {
  const binary = await findCli("codex");
  if (!binary) return { status: "install", windows: [] };
  try {
    return quotaReading(parseCodexQuota(await codexRateLimits(binary)));
  } catch {
    return { status: "unavailable", windows: [] };
  }
}
