import { describe, expect, it } from "vitest";
import { buildCrossAgentHandoffPack, redactSensitiveText } from "./handoffPack";

describe("handoffPack", () => {
  it("redacts API keys, bearer tokens, and home directory paths", () => {
    const raw = "Using sk-ant-secret123456789012345 and Bearer abcdefghijklmnopqrst at /Users/alice/code/app";
    const redacted = redactSensitiveText(raw, "/Users/alice");
    expect(redacted).not.toContain("sk-ant-secret123456789012345");
    expect(redacted).not.toContain("abcdefghijklmnopqrst");
    expect(redacted).toContain("~/code/app");
    expect(redacted).toContain("[REDACTED]");
  });

  it("builds a concise bilingual handoff brief with objective, progress, files, and errors", () => {
    const md = buildCrossAgentHandoffPack({
      session: {
        id: "s1",
        tool: "claude",
        status: "waiting",
        title: "Refactor quota runtime",
        model: "claude-sonnet-4-6",
        projectPath: "/Users/alice/code/CodePal",
        projectName: "CodePal",
      },
      items: [
        {
          id: "1",
          kind: "message",
          source: "user",
          timestamp: 1000,
          title: "User",
          body: "Unify Claude quota into the dashboard and add burn rate pacing.",
        },
        {
          id: "2",
          kind: "tool",
          toolPhase: "call",
          source: "tool",
          timestamp: 2000,
          title: "Edit",
          body: "Editing src/shared/quotaPacing.ts",
          toolName: "Edit",
        },
        {
          id: "3",
          kind: "tool",
          toolPhase: "result",
          source: "tool",
          timestamp: 3000,
          title: "Bash",
          body: "Error: test failed in src/shared/quotaPacing.test.ts with token=supersecretvalue123",
          toolName: "Bash",
          tone: "error",
        },
        {
          id: "4",
          kind: "message",
          source: "assistant",
          timestamp: 4000,
          title: "Assistant",
          body: "Implemented burn-rate calculation; fixing one edge case around reset jumps.",
        },
      ],
      branch: "feat/quota-pacing",
      contextPercent: 88,
      homeDir: "/Users/alice",
      locale: "en",
    });

    expect(md).toContain("# Cross-Agent Task Handoff");
    expect(md).toContain("`feat/quota-pacing`");
    expect(md).toContain("`src/shared/quotaPacing.ts`");
    expect(md).toContain("Implemented burn-rate calculation");
    expect(md).toContain("token=[REDACTED]");
    expect(md).not.toContain("supersecretvalue123");
    expect(md).toContain("~/code/CodePal");
  });

  it("includes folded multi-agent subagent outcomes in the handoff pack", () => {
    const md = buildCrossAgentHandoffPack({
      session: {
        id: "ag-1",
        tool: "antigravity",
        status: "completed",
        title: "Verify jump accuracy",
        projectPath: "/Users/alice/code/CodePal",
      },
      items: [
        {
          id: "sub-1",
          kind: "note",
          source: "system",
          timestamp: 5000,
          title: "[Subagent:Codebase Researcher]",
          body: "Found all jump targets",
          meta: {
            subagent: {
              id: "child-1",
              role: "Codebase Researcher",
              prompt: "Audit all jump handlers",
              result: "Identified CodeBuddy CN alias and tmux foreground activation gaps.",
            },
          },
        },
      ],
      locale: "zh-CN",
    });

    expect(md).toContain("## 多 Agent 协作结果");
    expect(md).toContain("**Codebase Researcher**");
    expect(md).toContain("Audit all jump handlers");
    expect(md).toContain("Identified CodeBuddy CN alias");
  });
});
