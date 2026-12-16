import { describe, expect, it, vi } from "vitest";
import {
  createGitContextService,
  parseGitLogNumstat,
  parsePorcelainStatus,
} from "./gitContextService";

describe("gitContextService", () => {
  it("parses porcelain branch headers and dirty file lists", () => {
    const parsed = parsePorcelainStatus([
      "## feat/mission-control...origin/main [ahead 2]",
      " M src/renderer/App.tsx",
      "?? src/shared/quotaPacing.ts",
      "R  old.ts -> src/new.ts",
    ].join("\n"));

    expect(parsed.branch).toBe("feat/mission-control");
    expect(parsed.dirtyCount).toBe(3);
    expect(parsed.dirtyFiles).toEqual([
      "src/renderer/App.tsx",
      "src/shared/quotaPacing.ts",
      "src/new.ts",
    ]);
  });

  it("parses git log --numstat output into per-day project commit summaries", () => {
    const ts = Math.floor(new Date(2026, 5, 10, 14, 0, 0).getTime() / 1000);
    const out = [
      `COMMIT\t${ts}\tAdd burn-rate pacing`,
      "45\t5\tsrc/shared/quotaPacing.ts",
      "12\t0\tsrc/shared/quotaPacing.test.ts",
      `COMMIT\t${ts - 600}\tUnify Claude quota`,
      "10\t2\tsrc/shared/quotaPacing.ts",
      "30\t4\tsrc/main/usage/claudeAccountQuota.ts",
    ].join("\n");

    const rows = parseGitLogNumstat("/repo/CodePal", out);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      projectPath: "/repo/CodePal",
      dayKey: "2026-06-10",
      commitCount: 2,
      filesChanged: 3,
      insertions: 97,
      deletions: 11,
      latestSubjects: ["Add burn-rate pacing", "Unify Claude quota"],
    });
  });

  it("caches statuses per projectPath and detects git worktrees", async () => {
    let clock = 10_000;
    const execGit = vi.fn(async (_cwd: string, args: string[]) => {
      if (args[0] === "status") return "## feat/wt-1\n M a.ts\n";
      return "/repo/.git/worktrees/wt-1\n/repo/.git\n";
    });
    const service = createGitContextService({
      execGit,
      now: () => clock,
      existsSync: () => true,
    });

    const first = await service.getProjectGitStatuses(["/repo-wt-1"]);
    expect(first["/repo-wt-1"]).toMatchObject({
      isGitRepo: true,
      branch: "feat/wt-1",
      isWorktree: true,
      dirtyCount: 1,
      dirtyFiles: ["a.ts"],
    });
    expect(execGit).toHaveBeenCalledTimes(2);

    // Within TTL should reuse cache
    clock += 5_000;
    await service.getProjectGitStatuses(["/repo-wt-1"]);
    expect(execGit).toHaveBeenCalledTimes(2);

    // After status TTL expires (but within worktree TTL), only git status runs — rev-parse is cached
    clock += 16_000;
    await service.getProjectGitStatuses(["/repo-wt-1"]);
    expect(execGit).toHaveBeenCalledTimes(3);
    expect(execGit.mock.calls[2]?.[1]?.[0]).toBe("status");
  });

  it("limits concurrent git status probes instead of spawning unbounded processes", async () => {
    let active = 0;
    let maxActive = 0;
    const execGit = vi.fn(async (_cwd: string, args: string[]) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
      return args[0] === "status" ? "## main\n" : ".git\n.git\n";
    });
    const service = createGitContextService({
      execGit,
      existsSync: () => true,
    });

    const repos = Array.from({ length: 12 }, (_, i) => `/repo-${i}`);
    const statuses = await service.getProjectGitStatuses(repos);

    expect(Object.keys(statuses)).toHaveLength(12);
    // At most 4 repos in flight simultaneously (2 commands each on cold worktree cache -> <= 8).
    expect(maxActive).toBeLessThanOrEqual(8);
  });
});
