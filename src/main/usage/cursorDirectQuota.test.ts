import { describe, expect, it, vi } from "vitest";
import { createCursorDirectQuotaReader, parseCursorPeriodQuota } from "./cursorDirectQuota";

const now = Date.parse("2026-12-02T03:00:00Z");
const monthly = {
  billingCycleStart: "1796054400000",
  billingCycleEnd: "1798646400000",
  planUsage: { autoPercentUsed: 0.05, apiPercentUsed: 36, totalPercentUsed: 5 },
  spendLimitUsage: { pooledRemaining: 0 },
};

describe("read-only Cursor quota", () => {
  it("reports separate included percentages and ignores on-demand limits", () => {
    expect(parseCursorPeriodQuota(monthly, now).windows.map(({ id, remainingPercent }) => [id, remainingPercent])).toEqual([
      ["cursor-models", 99.95], ["other-models", 64], ["included-total", 95],
    ]);
    expect(parseCursorPeriodQuota({ ...monthly, planUsage: { apiPercentUsed: 100 } }, now).windows[0].remainingPercent).toBe(0);
    expect(parseCursorPeriodQuota({ ...monthly, planUsage: undefined }, now).status).toBe("unavailable");
  });

  it("renders a single window for a weekly period instead of a fake API allowance", () => {
    const end = now + 4*86_400_000;
    const data = parseCursorPeriodQuota({ ...monthly, billingCycleStart: String(end - 7*86_400_000), billingCycleEnd: String(end) }, now);
    expect(data.windows.map((w) => w.id)).toEqual(["weekly"]);
  });

  it("uses the fixed Cursor host with no redirects or token exposure in output", async () => {
    const token = "this-is-a-test-token-only";
    const fetchImpl = vi.fn(async () => Response.json(monthly));
    const reader = createCursorDirectQuotaReader({ fetchImpl, readToken: async () => token, readTeam: async () => undefined, now: () => now });
    const result = await reader.read();
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://api2.cursor.sh/aiserver.v1.DashboardService/GetCurrentPeriodUsage",
      expect.objectContaining({ method: "POST", body: "{}", redirect: "error", credentials: "omit" }),
    );
    expect(result.status).toBe("ready");
    expect(JSON.stringify(result)).not.toContain(token);
  });

  it("never makes a network request for an aborted read", async () => {
    const fetchImpl = vi.fn();
    const ctl = new AbortController();
    const reader = createCursorDirectQuotaReader({
      fetchImpl, readToken: async () => { ctl.abort(); return "this-is-a-test-token-only"; }, readTeam: async () => undefined,
    });
    expect((await reader.read(ctl.signal)).status).toBe("official-dashboard");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
