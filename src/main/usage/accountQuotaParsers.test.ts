import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { agySupportsReadOnlyUsage, readCodexQuota } from "./accountQuotaCli";
import { parseAntigravityQuota, parseCodexQuota } from "./accountQuotaParsers";

describe("subscription quota readers", () => {
  const renewal = "2027-01-01T00:00:00Z";

  it("keeps Antigravity model pools separate and preserves a real zero", () => {
    const fixture = {
      status: "SUCCESS", num_turns: 0, command: { name: "usage", data: { groups: [
        { name: "Gemini Models", buckets: [
          { id: "gemini-weekly", remaining_fraction: 0.75, reset_time: renewal },
          { id: "gemini-disabled", remaining_fraction: 1, disabled: true },
        ] },
        { name: "Claude and GPT", buckets: [
          { id: "3p-weekly", remaining_fraction: 0 },
          { id: "invalid", remaining_fraction: "0.5" },
        ] },
      ] } },
    };
    expect(parseAntigravityQuota(fixture)).toEqual([
      { id: "gemini-weekly", label: "Gemini Models · gemini-weekly", remainingPercent: 75, resetAt: Date.parse(renewal) },
      { id: "3p-weekly", label: "Claude and GPT · 3p-weekly", remainingPercent: 0, resetAt: undefined },
    ]);
    expect(parseAntigravityQuota({ ...fixture, num_turns: 1 })).toEqual([]);
  });

  it("does not send the print command to an unverified old agy release", () => {
    expect(["1.2.6", "unknown", "1.2.7-dev"].map(agySupportsReadOnlyUsage)).toEqual([false, false, false]);
    expect(["1.2.7", "agy v1.5.12", "2.0.0"].map(agySupportsReadOnlyUsage)).toEqual([true, true, true]);
  });

  it("converts Codex account usage once and deduplicates the default pool", () => {
    const rateLimits = {
      limitId: "codex",
      primary: { usedPercent: 12, resetsAt: Date.parse(renewal) / 1000, windowDurationMins: 300 },
      secondary: { usedPercent: 100, windowDurationMins: 10080 },
    };
    expect(parseCodexQuota({ rateLimits, rateLimitsByLimitId: { codex: rateLimits } })).toEqual([
      { id: "codex:primary", label: "Codex · 5h", remainingPercent: 88, resetAt: Date.parse(renewal) },
      { id: "codex:secondary", label: "Codex · 7d", remainingPercent: 0, resetAt: undefined },
    ]);
  });

  it.skipIf(process.platform === "win32")("tries the next Codex CLI when the first executable exits before initializing", async () => {
    const root = mkdtempSync(join(tmpdir(), "codepal-codex-quota-"));
    try {
      const shim = join(root, "shim");
      const working = join(root, "working");
      mkdirSync(shim);
      mkdirSync(working);
      writeFileSync(join(shim, "codex"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
      writeFileSync(join(working, "codex"), [
        "#!/bin/sh",
        "while IFS= read -r line; do",
        '  case "$line" in',
        `    *'"method":"initialize"'*) echo '{"id":1,"result":{}}' ;;`,
        `    *'account/rateLimits/read'*) echo '{"id":2,"result":{"rateLimits":{"limitId":"codex","primary":{"usedPercent":12}}}}'; exit 0 ;;`,
        "  esac",
        "done",
      ].join("\n"), { mode: 0o755 });

      await expect(readCodexQuota([shim])).resolves.toMatchObject({ status: "unavailable" });
      await expect(readCodexQuota([shim, working])).resolves.toMatchObject({
        status: "ready",
        windows: [expect.objectContaining({ remainingPercent: 88 })],
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

});
