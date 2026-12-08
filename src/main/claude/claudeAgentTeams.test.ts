import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyClaudeSubagentFolding,
  loadClaudeTeamRegistry,
  resolveClaudeSubagentContext,
} from "./claudeAgentTeams";

describe("claudeAgentTeams", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("loads ~/.claude/teams/*/config.json and folds subagent JSONL events into parent session", () => {
    const teamsRoot = mkdtempSync(path.join(os.tmpdir(), "codepal-claude-teams-"));
    dirs.push(teamsRoot);
    mkdirSync(path.join(teamsRoot, "auth-refactor"), { recursive: true });
    writeFileSync(
      path.join(teamsRoot, "auth-refactor", "config.json"),
      JSON.stringify({
        name: "auth-refactor",
        members: [{ name: "reviewer", agentId: "ag-42", agentType: "code-reviewer" }],
      }),
    );

    const registry = loadClaudeTeamRegistry(teamsRoot);
    expect(registry.get("ag-42")?.teamName).toBe("auth-refactor");

    const ctx = resolveClaudeSubagentContext(
      { isSidechain: true, agentId: "ag-42", sessionId: "sub-ses-42" },
      "/Users/dev/.claude/projects/-Users-dev-app/parent-ses-1/subagents/agent-ag-42.jsonl",
      registry,
    );
    expect(ctx.isSubagent).toBe(true);
    expect(ctx.foldIntoSessionId).toBe("parent-ses-1");
    expect(ctx.teamName).toBe("auth-refactor");
    expect(ctx.memberName).toBe("reviewer");

    const tracker = new Map<string, Set<string>>();
    const folded = applyClaudeSubagentFolding(
      {
        sessionId: "sub-ses-42",
        tool: "claude",
        status: "running",
        task: "Inspect token refresh",
        timestamp: 1000,
        activityItems: [
          { id: "a1", kind: "tool", source: "tool", toolName: "Read", toolPhase: "call", title: "Read auth.ts", body: "", timestamp: 1000 },
        ],
      },
      ctx,
      tracker,
    );

    expect(folded.sessionId).toBe("parent-ses-1");
    expect(folded.meta?.teamName).toBe("auth-refactor");
    expect(folded.meta?.subagentCount).toBe(1);
    expect(folded.activityItems?.[0].title).toBe("[Team:auth-refactor/reviewer] Read auth.ts");
  });

  it("leaves regular non-subagent Claude sessions untouched", () => {
    const ctx = resolveClaudeSubagentContext(
      { sessionId: "main-1" },
      "/Users/dev/.claude/projects/-Users-dev-app/main-1.jsonl",
      new Map(),
    );
    expect(ctx.isSubagent).toBe(false);
    const event = { sessionId: "main-1", tool: "claude", status: "running" as const, timestamp: 100 };
    expect(applyClaudeSubagentFolding(event, ctx)).toBe(event);
  });
});
