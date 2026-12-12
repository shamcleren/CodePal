import { describe, expect, it } from "vitest";
import type { ActivityItem } from "./sessionTypes";
import { buildSessionBriefing, mergeBriefingItems } from "./sessionBriefing";

describe("buildSessionBriefing", () => {
  it("keeps newer live replies when loading reverse-ordered pages and reconciles shared event ids", () => {
    const user: ActivityItem = { id: "1", timestamp: 1, kind: "message", source: "user", title: "User", body: "Initial request" };
    const old: ActivityItem = { ...user, id: "2", timestamp: 2, source: "assistant", body: "Not finished" };
    const current = { ...old, id: "3", timestamp: 3, body: "Tests passed" };
    const merged = mergeBriefingItems([old, user], [current, { ...old, body: "Testing…" }]);
    expect(merged.map((item) => item.body)).toEqual(["Initial request", "Testing…", "Tests passed"]);
    expect(buildSessionBriefing({ status: "completed" }, merged)).toMatchObject({
      objective: "Initial request", latestOutcome: "Tests passed", assistantTurnCount: 2,
    });
    expect(buildSessionBriefing({ status: "running", task: "Preparing database" }, [])).toMatchObject({
      latestOutcome: "Preparing database",
    });
  });

  it("extracts objective, latest outcome, and merges Antigravity invoke_subagent with folded subagent summaries", () => {
    const items: ActivityItem[] = [
      {
        id: "u1",
        kind: "message",
        source: "user",
        title: "User",
        body: "Check AI Studio pricing and generate 8 voice clips",
        timestamp: 1_000,
      },
      {
        id: "call-1",
        kind: "tool",
        source: "tool",
        title: "invoke_subagent",
        toolName: "invoke_subagent",
        toolPhase: "call",
        body: JSON.stringify({
          TypeName: "browser",
          Role: "AI Studio Operator",
          Prompt: "Generate 8 Mandarin voice clips on aistudio.google.com",
        }),
        timestamp: 2_000,
        meta: { callId: "c1" },
      },
      {
        id: "res-1",
        kind: "tool",
        source: "tool",
        title: "invoke_subagent",
        toolName: "invoke_subagent",
        toolPhase: "result",
        body: JSON.stringify({ conversationId: "sub-123" }),
        timestamp: 2_200,
        meta: { callId: "c1" },
      },
      {
        id: "antigravity-subagent:sub-123",
        kind: "note",
        source: "system",
        title: "[Subagent:browser]",
        body: "Completed generating all 8 voice clips and 3 BGM tracks.",
        timestamp: 12_000,
        meta: {
          subagent: {
            id: "sub-123",
            role: "browser",
            model: "gemini-4-hydrogen-tiered-high",
            prompt: "Generate 8 Mandarin voice clips on aistudio.google.com",
            result: "Completed generating all 8 voice clips and 3 BGM tracks.",
            startedAt: 2_100,
            completedAt: 12_000,
            status: "completed",
            toolCalls: 14,
          },
        },
      },
      {
        id: "a1",
        kind: "message",
        source: "assistant",
        title: "Assistant",
        body: "All audio assets have been downloaded and mapped into assets/audio/.",
        timestamp: 15_000,
      },
    ];

    const briefing = buildSessionBriefing(
      { status: "completed", title: "Check AI Studio pricing", task: "Showing lines 1-50 of 200" },
      items,
    );

    expect(briefing.objective).toBe("Check AI Studio pricing and generate 8 voice clips");
    expect(briefing.latestOutcome).toBe("All audio assets have been downloaded and mapped into assets/audio/.");
    expect(briefing.subagentTimeline).toHaveLength(1);
    expect(briefing.subagentTimeline[0]).toMatchObject({
      id: "sub-123",
      agentLabel: "AI Studio Operator",
      model: "gemini-4-hydrogen-tiered-high",
      status: "completed",
      question: "Generate 8 Mandarin voice clips on aistudio.google.com",
      result: "Completed generating all 8 voice clips and 3 BGM tracks.",
      durationMs: 10_000,
      toolCallCount: 14,
    });
    expect(briefing.toolSummary.callCount).toBe(1);
  });

  it("groups folded Claude Agent Teams / Codex subagent items into a multi-agent timeline", () => {
    const items: ActivityItem[] = [
      {
        id: "u1",
        kind: "message",
        source: "user",
        title: "User",
        body: "Review PR #42",
        timestamp: 1_000,
      },
      {
        id: "t1",
        kind: "message",
        source: "user",
        title: "[Team:review/security] User",
        body: "Audit auth token handling",
        timestamp: 2_000,
      },
      {
        id: "t2",
        kind: "message",
        source: "assistant",
        title: "[Team:review/security] Assistant",
        body: "No token leaks found; refresh path is safe.",
        timestamp: 6_000,
      },
    ];

    const briefing = buildSessionBriefing({ status: "completed", title: "Review PR #42" }, items);
    expect(briefing.subagentTimeline).toEqual([
      expect.objectContaining({
        agentLabel: "Team · review/security",
        status: "completed",
        question: "Audit auth token handling",
        result: "No token leaks found; refresh path is safe.",
        durationMs: 4_000,
      }),
    ]);
  });

  it("ignores raw tool output noise when selecting latestOutcome", () => {
    const briefing = buildSessionBriefing(
      {
        status: "running",
        title: "Investigate project",
        task: "Showing lines 1120-1175 of 1497 1120: self.connectionTestMessage = true",
      },
      [],
    );
    expect(briefing.latestOutcome).toBeUndefined();
  });
});
