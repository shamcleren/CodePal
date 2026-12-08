import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createHistoryStore } from "../history/historyStore";
import { runCodepalCli } from "../../../scripts/codepal-cli.mjs";

describe("codepal companion CLI", () => {
  const dirs: string[] = [];

  function makeSeededUserDataDir(): { userDataDir: string; now: number } {
    const userDataDir = mkdtempSync(path.join(os.tmpdir(), "codepal-cli-test-"));
    dirs.push(userDataDir);
    const now = Date.now();
    const store = createHistoryStore({ dbPath: path.join(userDataDir, "history.sqlite") });

    store.writeSessionEvent({
      session: {
        id: "ses-claude-1",
        tool: "claude",
        status: "waiting",
        title: "Auth middleware refactor",
        latestTask: "Waiting for approval on JWT refresh fix",
        model: "claude-sonnet-4-6",
        updatedAt: now - 30_000,
        hasPendingActions: true,
        projectPath: "/Users/dev/code/acme",
        projectName: "acme",
      },
      activityItems: [
        {
          id: "act-1",
          kind: "message",
          source: "user",
          title: "Fix refresh token race condition",
          body: "Fix refresh token race condition in auth/jwt.ts",
          timestamp: now - 40_000,
        },
      ],
    });

    store.writeTokenUsage({
      sessionId: "ses-claude-1",
      agent: "claude",
      model: "claude-sonnet-4-6",
      timestamp: now - 25_000,
      inputTokens: 3000,
      outputTokens: 600,
      cacheReadTokens: 2000,
      cacheCreationTokens: 0,
      projectPath: "/Users/dev/code/acme",
      projectName: "acme",
    });

    store.writeQuotaSamples([
      {
        provider: "claude",
        windowId: "5h",
        label: "5h window",
        remainingPercent: 64,
        resetAt: now + 3_600_000,
        sampledAt: now - 10_000,
      },
    ]);

    store.close();
    return { userDataDir, now };
  }

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("supports status, quota, digest, and FTS5 search subcommands", () => {
    const { userDataDir, now } = makeSeededUserDataDir();

    const statusRes = runCodepalCli(["status", "--json"], { userDataDir, nowMs: now });
    expect(statusRes.code).toBe(0);
    const statusJson = JSON.parse(statusRes.stdout!);
    expect(statusJson.summary.attention).toBe(1);
    expect(statusJson.sessions[0].id).toBe("ses-claude-1");

    const quotaRes = runCodepalCli(["quota"], { userDataDir, nowMs: now });
    expect(quotaRes.code).toBe(0);
    expect(quotaRes.stdout).toContain("claude");
    expect(quotaRes.stdout).toContain("64%");

    const digestRes = runCodepalCli(["digest", "--days", "1", "--zh"], { userDataDir, nowMs: now });
    expect(digestRes.code).toBe(0);
    expect(digestRes.stdout).toContain("## acme");
    expect(digestRes.stdout).toContain("JWT refresh fix");

    const searchRes = runCodepalCli(["search", "refresh token", "--json"], { userDataDir, nowMs: now });
    expect(searchRes.code).toBe(0);
    const searchJson = JSON.parse(searchRes.stdout!);
    expect(searchJson.hits.length).toBeGreaterThanOrEqual(1);
    expect(searchJson.hits[0].session_id).toBe("ses-claude-1");
  });

  it("prints help cleanly and reports missing database gracefully", () => {
    const helpRes = runCodepalCli(["--help"]);
    expect(helpRes.code).toBe(0);
    expect(helpRes.stdout).toContain("codepal status");

    const missingRes = runCodepalCli(["status"], {
      userDataDir: path.join(os.tmpdir(), "nonexistent-codepal-dir-999"),
    });
    expect(missingRes.code).toBe(1);
    expect(missingRes.stderr).toContain("not found");
  });
});
