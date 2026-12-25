import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildDataSourceCoverage,
  discoverAntigravityRoots,
  discoverClaudeProjectsRoots,
  discoverCodexSessionsRoots,
} from "./dataSourceRegistry";

describe("dataSourceRegistry", () => {
  let tmpDir: string | null = null;

  afterEach(() => {
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
    tmpDir = null;
  });

  it("discovers global Antigravity roots plus Orca isolated agy-sessions and env extra roots", () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "codepal-sources-"));
    const orcaAgy = path.join(tmpDir, "Library", "Application Support", "orca", "agy-sessions");
    const sessionA = path.join(orcaAgy, "aaa11111");
    const sessionB = path.join(orcaAgy, "bbb22222");
    const emptySession = path.join(orcaAgy, "empty333");
    const extraRoot = path.join(tmpDir, "custom-agy");

    fs.mkdirSync(path.join(sessionA, "conversations"), { recursive: true });
    fs.mkdirSync(path.join(sessionB, "brain", "conv-b", ".system_generated", "logs"), { recursive: true });
    fs.mkdirSync(emptySession, { recursive: true });
    fs.mkdirSync(path.join(extraRoot, "conversations"), { recursive: true });

    const roots = discoverAntigravityRoots({
      homeDir: tmpDir,
      platform: "darwin",
      env: { CODEPAL_ANTIGRAVITY_EXTRA_ROOTS: extraRoot },
    });

    const byHost = roots.map((r) => [r.host, r.path]);
    expect(byHost).toContainEqual(["global", path.join(tmpDir, ".gemini", "antigravity")]);
    expect(byHost).toContainEqual(["global", path.join(tmpDir, ".gemini", "antigravity-cli")]);
    expect(byHost).toContainEqual(["orca", sessionA]);
    expect(byHost).toContainEqual(["orca", sessionB]);
    expect(byHost).toContainEqual(["env", extraRoot]);
    expect(roots.some((r) => r.path === emptySession)).toBe(false);
  });

  it("discovers Claude and Codex roots including env overrides and Orca runtime paths", () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "codepal-sources-cc-"));
    const customClaude = path.join(tmpDir, "alt-claude");
    const customCodex = path.join(tmpDir, "alt-codex");
    const orcaCodex = path.join(
      tmpDir,
      "Library",
      "Application Support",
      "orca",
      "codex-runtime-home",
      "home",
      "sessions",
    );
    fs.mkdirSync(path.join(customClaude, "projects"), { recursive: true });
    fs.mkdirSync(path.join(customCodex, "sessions"), { recursive: true });
    fs.mkdirSync(orcaCodex, { recursive: true });

    const claudeRoots = discoverClaudeProjectsRoots({
      homeDir: tmpDir,
      platform: "darwin",
      env: { CLAUDE_CONFIG_DIR: customClaude },
    });
    expect(claudeRoots.map((r) => r.path)).toEqual([
      path.join(tmpDir, ".claude", "projects"),
      path.join(customClaude, "projects"),
    ]);

    const codexRoots = discoverCodexSessionsRoots({
      homeDir: tmpDir,
      platform: "darwin",
      env: { CODEX_HOME: customCodex },
    });
    expect(codexRoots.map((r) => r.path)).toEqual([
      path.join(tmpDir, ".codex", "sessions"),
      path.join(customCodex, "sessions"),
      orcaCodex,
    ]);
  });

  it("summarizes Orca isolated directories and overridden hooks in coverage audit", () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "codepal-coverage-"));
    const orcaSession = path.join(
      tmpDir,
      "Library",
      "Application Support",
      "orca",
      "agy-sessions",
      "deadbeef",
    );
    fs.mkdirSync(path.join(orcaSession, "conversations"), { recursive: true });
    fs.writeFileSync(path.join(orcaSession, "conversations", "c1.db"), "fake");
    fs.mkdirSync(path.join(orcaSession, "brain", "c1", ".system_generated", "logs"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(orcaSession, "brain", "c1", ".system_generated", "logs", "transcript.jsonl"),
      "{}\n",
    );
    fs.writeFileSync(
      path.join(orcaSession, "settings.json"),
      JSON.stringify({ title: { command: "/Users/test/.orca/agent-hooks/antigravity.sh" } }),
    );

    const coverage = buildDataSourceCoverage({
      homeDir: tmpDir,
      platform: "darwin",
      persisted: {
        sessionsByAgent: { antigravity: { count: 12, lastUpdatedAt: 1_700_000_000_000 } },
        tokensByAgent: { antigravity: { rows: 340, lastTimestamp: 1_700_000_005_000 } },
        magpieRows: 0,
        magpieLastTimestamp: null,
      },
    });

    const orcaEntry = coverage.find((entry) => entry.id === "antigravity:orca:agy-sessions");
    expect(orcaEntry).toBeDefined();
    expect(orcaEntry).toMatchObject({
      agentId: "antigravity",
      host: "orca",
      exists: true,
      directoryCount: 1,
      conversationFileCount: 1,
      transcriptFileCount: 1,
      syncMode: "watcher",
      hookStatus: "overridden",
      syncedSessionCount: 12,
      syncedTokenRows: 340,
    });
    expect(orcaEntry?.note).toContain("watcher");
  });
});
