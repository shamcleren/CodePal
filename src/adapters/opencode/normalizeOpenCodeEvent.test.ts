import { describe, expect, it } from "vitest";
import { normalizeOpenCodeSession } from "./normalizeOpenCodeEvent";

describe("normalizeOpenCodeSession", () => {
  it("normalizes session, tool calls, and token usage writes", () => {
    const result = normalizeOpenCodeSession({
      session: {
        id: "ses_abc123",
        directory: "/Users/dev/code/acme",
        title: "Refactor auth middleware",
        time: { created: 1000, updated: 5000 },
      },
      messages: [
        {
          id: "msg_1",
          sessionID: "ses_abc123",
          role: "user",
          time: { created: 1100 },
        },
        {
          id: "msg_2",
          sessionID: "ses_abc123",
          role: "assistant",
          providerID: "anthropic",
          modelID: "claude-sonnet-4-5",
          cost: 0.042,
          time: { created: 1200, completed: 4800 },
          tokens: { input: 2000, output: 500, reasoning: 100, cache: { read: 1500, write: 200 } },
        },
      ],
      partsByMessageId: new Map([
        ["msg_1", [{ id: "p1", type: "text", text: "Please refactor auth middleware" }]],
        [
          "msg_2",
          [
            {
              id: "p2",
              type: "tool",
              tool: "bash",
              callID: "call_1",
              state: { status: "completed", title: "npm test", output: "ok", time: { start: 1500, end: 2500 } },
            },
            { id: "p3", type: "text", text: "Refactored and tests pass." },
          ],
        ],
      ]),
      nowMs: 10_000,
    });

    expect(result).not.toBeNull();
    expect(result!.event.tool).toBe("opencode");
    expect(result!.event.status).toBe("completed");
    expect(result!.event.task).toBe("Refactor auth middleware");
    expect(result!.event.meta?.projectName).toBe("acme");
    expect(result!.event.activityItems?.some((i) => i.kind === "tool" && i.toolPhase === "result")).toBe(true);
    expect(result!.usageSnapshot?.tokens?.total).toBe(4100);
    expect(result!.usageSnapshot?.cost?.reported).toBeCloseTo(0.042);
    expect(result!.tokenWrites).toHaveLength(1);
    expect(result!.tokenWrites[0].sourceKey).toBe("opencode:ses_abc123:msg_2");
    expect(result!.tokenWrites[0].outputTokens).toBe(600);
  });

  it("marks running when a tool call is still in progress", () => {
    const result = normalizeOpenCodeSession({
      session: { id: "ses_run", time: { updated: 9500 } },
      messages: [{ id: "m1", role: "assistant", time: { created: 9000 } }],
      partsByMessageId: new Map([
        ["m1", [{ id: "p1", type: "tool", tool: "read", state: { status: "running" } }]],
      ]),
      nowMs: 10_000,
    });
    expect(result?.event.status).toBe("running");
  });
});
