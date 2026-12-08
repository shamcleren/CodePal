import { describe, expect, it } from "vitest";
import { normalizeGeminiSessionDoc } from "./normalizeGeminiLogEvent";

describe("normalizeGeminiSessionDoc", () => {
  it("normalizes Gemini CLI chat checkpoints into SessionEvent and TokenUsageWrite", () => {
    const result = normalizeGeminiSessionDoc({
      filePath: "/Users/dev/.gemini/tmp/hash1/chats/session-2026-06-01.json",
      projectPath: "/Users/dev/code/webapp",
      nowMs: Date.parse("2026-06-01T10:10:00.000Z"),
      doc: {
        sessionId: "gem-ses-1",
        startTime: "2026-06-01T10:00:00.000Z",
        lastUpdated: "2026-06-01T10:05:00.000Z",
        messages: [
          {
            id: "u1",
            timestamp: "2026-06-01T10:00:00.000Z",
            type: "user",
            content: "Add dark mode support to header",
          },
          {
            id: "g1",
            timestamp: "2026-06-01T10:05:00.000Z",
            type: "gemini",
            model: "gemini-2.5-pro",
            content: "Updated header tokens.",
            tokens: { input: 1200, output: 300, cached: 900, thoughts: 100 },
            toolCalls: [
              {
                id: "tc1",
                name: "replace",
                status: "success",
                resultDisplay: "1 file modified",
                timestamp: "2026-06-01T10:02:00.000Z",
              },
            ],
          },
        ],
      },
    });

    expect(result).not.toBeNull();
    expect(result!.event.tool).toBe("gemini");
    expect(result!.event.status).toBe("completed");
    expect(result!.event.task).toContain("Add dark mode support");
    expect(result!.event.meta?.projectName).toBe("webapp");
    expect(result!.usageSnapshot?.tokens?.total).toBe(2500);
    expect(result!.tokenWrites).toHaveLength(1);
    expect(result!.tokenWrites[0].sourceKey).toBe("gemini:gem-ses-1:g1");
    expect(result!.tokenWrites[0].outputTokens).toBe(400);
  });
});
