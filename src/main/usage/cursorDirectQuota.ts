import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import type { AccountQuotaReading, AccountQuotaWindow } from "../../shared/accountQuotaTypes";
import { record } from "./accountQuotaParsers";

const quotaEndpoint = "https://api2.cursor.sh/aiserver.v1.DashboardService/GetCurrentPeriodUsage";
const run = promisify(execFile);
const empty = (status: AccountQuotaReading["status"]): AccountQuotaReading => ({ status, windows: [] });

function toMillis(value: unknown): number | undefined {
  if (typeof value !== "string" && typeof value !== "number") return;
  const timestamp = /^\d+$/.test(String(value)) ? Number(value) : Date.parse(String(value));
  return Number.isFinite(timestamp) && timestamp > 1e12 && timestamp < 1e14 ? timestamp : undefined;
}

export function parseCursorPeriodQuota(value: unknown, now = Date.now()): AccountQuotaReading {
  const response = record(value);
  const plan = record(response.planUsage);
  const resetAt = toMillis(response.billingCycleEnd);
  if (response.enabled === false || resetAt === undefined || resetAt <= now) return empty("unavailable");
  const startAt = toMillis(response.billingCycleStart);
  // The unified weekly pool has no separate paid other-model allowance in this response.
  // Don't treat a zero from an auxiliary field as an available pool.
  const isWeekly = startAt !== undefined && resetAt - startAt >= 6*86_400_000 && resetAt - startAt <= 8*86_400_000;
  const definitions = isWeekly
    ? [["weekly", "Weekly", "totalPercentUsed"]]
    : [
        ["cursor-models", "Cursor Models", "autoPercentUsed"],
        ["other-models", "Other Models", "apiPercentUsed"],
        ["included-total", "Total", "totalPercentUsed"],
      ];
  const windows = definitions.flatMap(([id, label, key]): AccountQuotaWindow[] => {
    const used = plan[key];
    return typeof used === "number" && Number.isFinite(used) && used >= 0 && used <= 100
      ? [{ id, label, remainingPercent: 100 - used, resetAt }] : [];
  });
  return windows.length ? { status: "ready", windows, checkedAt: now } : empty("unavailable");
}

function jwtMetadata(token: string) {
  try {
    const part = token.split(".")[1];
    return part ? record(JSON.parse(Buffer.from(part, "base64url").toString("utf8"))) : {};
  } catch { return {}; }
}

async function nativeKeychainToken() {
  if (process.platform !== "darwin") return "";
  const { stdout } = await run("/usr/bin/security", [
    "find-generic-password", "-s", "cursor-access-token", "-a", "cursor-user", "-w",
  ], { timeout: 20_000, maxBuffer: 32*1024 });
  return stdout.trim();
}

async function readNativeTeam(subject: unknown): Promise<number | undefined> {
  if (typeof subject !== "string" || !subject) return;
  const custom = process.env.CURSOR_CONFIG_DIR?.trim();
  const xdg = process.env.XDG_CONFIG_HOME?.trim();
  const dir = custom && isAbsolute(custom) ? custom : xdg && isAbsolute(xdg) ? join(xdg, "cursor") : join(homedir(), ".cursor");
  try {
    const file = record(JSON.parse(await readFile(join(dir, "cli-config.json"), "utf8")));
    const info = record(file.authInfo);
    const id = info.activeTeamId;
    if (info.authId === subject && typeof id === "number" && Number.isSafeInteger(id) && id > 0) return id;
  } catch { /* default personal context */ }
}

export function createCursorDirectQuotaReader(options: {
  fetchImpl?: typeof fetch;
  readToken?: () => Promise<string>;
  readTeam?: (subject: unknown) => Promise<number | undefined>;
  now?: () => number;
} = {}) {
  const clock = options.now ?? Date.now;
  let authRetryAt = 0;
  return {
    allowRetry() { authRetryAt = 0; },
    async read(signal?: AbortSignal): Promise<AccountQuotaReading> {
      if (signal?.aborted) return empty("official-dashboard");
      if (clock() < authRetryAt) return empty("cursor-auth-required");
      let token: string;
      try {
        token = await (options.readToken ?? nativeKeychainToken)();
      } catch {
        authRetryAt = clock() + 10*60_000;
        return empty("cursor-auth-required");
      }
      const metadata = jwtMetadata(token);
      if (!/^[A-Za-z0-9._~-]{20,20000}$/.test(token)
          || (typeof metadata.exp === "number" && metadata.exp*1000 <= clock())) {
        authRetryAt = clock() + 10*60_000;
        return empty("cursor-auth-required");
      }

      try {
        const team = await (options.readTeam ?? readNativeTeam)(metadata.sub);
        if (signal?.aborted) return empty("official-dashboard");
        const timeout = AbortSignal.timeout(15_000);
        const response = await (options.fetchImpl ?? fetch)(quotaEndpoint, {
          method: "POST", body: "{}", redirect: "error", cache: "no-store", credentials: "omit",
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
          headers: {
            authorization: `Bearer ${token}`, "content-type": "application/json", "connect-protocol-version": "1",
            ...(team ? { "x-cursor-team-id": String(team) } : {}),
          },
        });
        if (response.status === 401 || response.status === 403) {
          authRetryAt = clock() + 10*60_000;
          return empty("cursor-auth-required");
        }
        return response.ok ? parseCursorPeriodQuota(await response.json(), clock()) : empty("unavailable");
      } catch {
        return empty("unavailable");
      }
    },
  };
}
