import { describe, expect, it } from "vitest";
import type { ActivityItem } from "../../shared/sessionTypes";
import type { PendingAction } from "../../shared/sessionTypes";
import type { TimelineItem } from "../monitorSession";
import {
  buildSessionSummaryText,
  mergeHistoryStatusState,
  mergeSessionTimelineItems,
  shouldPrefetchHistoryPage,
  shouldLoadNextHistoryPageFromWheel,
  shouldStartInitialHistoryLoad,
  shouldLoadNextHistoryPage,
  actionDisplayOptions,
  pendingActionButtonLabel,
  pendingEyebrow,
} from "./sessionTimeline";
import { summarizeSessionFooterUsage } from "./SessionFooterUsage";
import type { MonitorSessionRow } from "../monitorSession";

function timelineItem(overrides: Partial<TimelineItem> & Pick<TimelineItem, "id" | "body">): TimelineItem {
  return {
    id: overrides.id,
    kind: overrides.kind ?? "message",
    source: overrides.source ?? "assistant",
    title: overrides.title ?? overrides.id,
    label: overrides.label ?? overrides.title ?? overrides.id,
    body: overrides.body,
    timestamp: overrides.timestamp ?? 1,
    tone: overrides.tone,
    toolName: overrides.toolName,
    toolPhase: overrides.toolPhase,
    meta: overrides.meta,
  };
}

function activityItem(overrides: Partial<ActivityItem> & Pick<ActivityItem, "id" | "body" | "title">): ActivityItem {
  return {
    id: overrides.id,
    kind: overrides.kind ?? "message",
    source: overrides.source ?? "assistant",
    title: overrides.title,
    body: overrides.body,
    timestamp: overrides.timestamp ?? 1,
    tone: overrides.tone,
    toolName: overrides.toolName,
    toolPhase: overrides.toolPhase,
    meta: overrides.meta,
  };
}

describe("mergeSessionTimelineItems", () => {
  it("returns newest-first merged history while keeping live items for duplicate ids", () => {
    const merged = mergeSessionTimelineItems(
      [
        timelineItem({
          id: "live-1",
          title: "Live 1",
          label: "Live 1",
          body: "latest",
          timestamp: 300,
        }),
        timelineItem({
          id: "shared",
          title: "Shared live",
          label: "Shared live",
          body: "live version",
          timestamp: 250,
        }),
      ],
      [
        activityItem({
          id: "shared",
          title: "Shared persisted",
          body: "persisted version",
          timestamp: 250,
        }),
        activityItem({
          id: "older",
          title: "Older persisted",
          body: "older",
          timestamp: 100,
        }),
      ],
    );

    expect(merged.map((item) => item.id)).toEqual(["live-1", "shared", "older"]);
    expect(merged[2]).toMatchObject({
      label: "Older persisted",
      body: "older",
    });
    expect(merged[1]).toMatchObject({
      body: "live version",
    });
  });

  it("orders live and persisted messages together by timestamp so the rendered transcript starts with the first user message", () => {
    const merged = mergeSessionTimelineItems(
      [
        timelineItem({
          id: "live-user-first",
          kind: "message",
          source: "user",
          title: "User",
          label: "User",
          body: "用 gongfeng mcp 把当前 mr 重新提一个新的 mr",
          timestamp: 100,
        }),
      ],
      [
        activityItem({
          id: "history-assistant-reply",
          kind: "message",
          source: "assistant",
          title: "Assistant",
          body: "我会先读取 MR 382 的元信息和分支。",
          timestamp: 200,
        }),
        activityItem({
          id: "history-tool-result",
          kind: "tool",
          source: "tool",
          title: "exec_command",
          body: "Chunk ID: 81ef08 Wall time: 0.0000 seconds",
          timestamp: 150,
          toolName: "exec_command",
          toolPhase: "result",
        }),
      ],
    );

    expect(merged.map((item) => item.id)).toEqual([
      "history-assistant-reply",
      "history-tool-result",
      "live-user-first",
    ]);
  });

  it("returns the live list unchanged when there is no persisted history", () => {
    const live = [
      timelineItem({
        id: "live-only",
        title: "Live only",
        label: "Live only",
        body: "current",
        timestamp: 1,
      }),
    ];

    expect(mergeSessionTimelineItems(live, [])).toBe(live);
  });

  it("normalizes long live output once while merging a full history page", () => {
    const body = "Tool output with several words and spaces.\n".repeat(400);
    let liveBodyReads = 0;
    const live = timelineItem({ id: "live-tool", body, kind: "tool", source: "tool", timestamp: 50_000 });
    Object.defineProperty(live, "body", { get() { liveBodyReads += 1; return body; } });
    const history = Array.from({ length: 100 }, (_, index) => activityItem({
      id: `history-${index}`,
      title: "Tool",
      kind: "tool",
      source: "tool",
      timestamp: index,
      body: index === 0 ? body : `History output ${index}`,
    }));

    const merged = mergeSessionTimelineItems([live], history);

    expect(merged).toHaveLength(100);
    expect(merged[0]).toBe(live);
    expect(liveBodyReads).toBe(1);
  });

  it("filters low-value Claude lifecycle notes from expanded history while keeping real content", () => {
    const merged = mergeSessionTimelineItems(
      [
        timelineItem({
          id: "assistant-1",
          title: "Assistant",
          label: "Assistant",
          body: "还是你有其他想法？",
          timestamp: 300,
        }),
      ],
      [
        activityItem({
          id: "claude-stop-1",
          kind: "system",
          source: "system",
          title: "Claude request finished",
          body: "Claude request finished",
          timestamp: 250,
          tone: "completed",
        }),
        activityItem({
          id: "claude-start-1",
          kind: "system",
          source: "system",
          title: "Session started",
          body: "Claude session started",
          timestamp: 200,
        }),
        activityItem({
          id: "user-1",
          kind: "message",
          source: "user",
          title: "User",
          body: "帮我整理一下这里的状态",
          timestamp: 150,
        }),
      ],
    );

    expect(merged.map((item) => item.id)).toEqual(["assistant-1", "user-1"]);
  });

  it("deduplicates persisted items when the same user message already exists in live history", () => {
    const merged = mergeSessionTimelineItems(
      [
        timelineItem({
          id: "live-user-1",
          kind: "message",
          source: "user",
          title: "User",
          label: "User",
          body: "帮我看下这个 session 为什么卡住了",
          timestamp: 300,
        }),
      ],
      [
        activityItem({
          id: "persisted-user-1",
          kind: "message",
          source: "user",
          title: "User",
          body: "帮我看下这个 session 为什么卡住了",
          timestamp: 299,
        }),
      ],
    );

    expect(merged.map((item) => item.id)).toEqual(["live-user-1"]);
  });

  it("filters low-value CodeBuddy lifecycle notes from expanded history", () => {
    const merged = mergeSessionTimelineItems(
      [
        timelineItem({
          id: "assistant-1",
          title: "Assistant",
          label: "Assistant",
          body: "已经帮你整理好了变更建议。",
          timestamp: 300,
        }),
      ],
      [
        activityItem({
          id: "codebuddy-finished-1",
          kind: "system",
          source: "system",
          title: "Request finished",
          body: "CodeBuddy request finished",
          timestamp: 250,
          tone: "completed",
        }),
        activityItem({
          id: "codebuddy-started-1",
          kind: "system",
          source: "system",
          title: "Request started",
          body: "CodeBuddy request started",
          timestamp: 240,
          tone: "running",
        }),
      ],
    );

    expect(merged.map((item) => item.id)).toEqual(["assistant-1"]);
  });

  it("filters low-value Codex lifecycle notes from expanded history", () => {
    const merged = mergeSessionTimelineItems(
      [
        timelineItem({
          id: "assistant-1",
          title: "Assistant",
          label: "Assistant",
          body: "Done, all tests pass.",
          timestamp: 400,
        }),
      ],
      [
        activityItem({
          id: "codex-task-started",
          kind: "note",
          source: "system",
          title: "Running",
          body: "Working",
          timestamp: 350,
          tone: "running",
        }),
        activityItem({
          id: "codex-context-compacted",
          kind: "system",
          source: "system",
          title: "Context compacted",
          body: "Context compacted",
          timestamp: 300,
          tone: "idle",
        }),
        activityItem({
          id: "codex-turn-aborted",
          kind: "system",
          source: "system",
          title: "Turn aborted",
          body: "Turn aborted",
          timestamp: 250,
          tone: "idle",
        }),
        activityItem({
          id: "user-1",
          kind: "message",
          source: "user",
          title: "User",
          body: "Fix the failing test",
          timestamp: 200,
        }),
      ],
    );

    expect(merged.map((item) => item.id)).toEqual(["assistant-1", "user-1"]);
  });
});

describe("summarizeSessionFooterUsage", () => {
  it("aggregates persisted session usage for footer stats", () => {
    const summary = summarizeSessionFooterUsage({
      persisted: [
        {
          sessionId: "s1",
          title: "Run tests",
          agent: "codex",
          model: "gpt-5.5",
          inputTokens: 1_000_000,
          outputTokens: 500_000,
          cacheReadTokens: 100_000,
          cacheCreationTokens: 10_000,
          totalTokens: 1_610_000,
          requestCount: 7,
          firstSeenAt: 1,
          lastSeenAt: 2,
        },
      ],
      pricing: [
        {
          modelId: "gpt-5.5",
          displayName: "GPT-5.5",
          inputPerMillion: "5",
          outputPerMillion: "25",
          cacheReadPerMillion: "0.5",
          cacheCreationPerMillion: "6.25",
        },
      ],
    });

    expect(summary).toEqual({
      requestCount: 7,
      inputTokens: 1_000_000,
      outputTokens: 500_000,
      cacheTokens: 110_000,
      cost: 17.6125,
      costKind: "estimated",
      costCurrency: "USD",
    });
  });

  it("uses live token data without inventing a review confidence label", () => {
    const summary = summarizeSessionFooterUsage({
      persisted: [],
      live: {
        completeness: "partial",
        tokens: {
          input: 12_000,
          output: 4_500,
          cachedInput: 2_000,
        },
        cost: { estimated: 0.42 },
      },
      pricing: [],
    });

    expect(summary).toEqual({
      requestCount: 1,
      inputTokens: 12_000,
      outputTokens: 4_500,
      cacheTokens: 2_000,
      cost: 0.42,
      costKind: "estimated",
    });
  });

  it("includes live context pressure in footer stats", () => {
    const summary = summarizeSessionFooterUsage({
      persisted: [],
      live: {
        completeness: "partial",
        context: {
          used: 227_392,
          max: 258_400,
          percent: 88,
        },
      },
      pricing: [],
    });

    expect(summary).toEqual({
      requestCount: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheTokens: 0,
      context: {
        used: 227_392,
        max: 258_400,
        percent: 88,
      },
      cost: null,
    });
  });

  it("keeps live context tokens when a source reports used tokens without a window size", () => {
    const summary = summarizeSessionFooterUsage({
      persisted: [],
      live: {
        completeness: "partial",
        context: {
          used: 48_042,
        },
      },
      pricing: [],
    });

    expect(summary).toEqual({
      requestCount: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheTokens: 0,
      context: {
        used: 48_042,
      },
      cost: null,
    });
  });
});

describe("shouldLoadNextHistoryPage", () => {
  it("loads only near the top edge when more history is available", () => {
    expect(
      shouldLoadNextHistoryPage({
        scrollTop: 12,
        hasMore: true,
        loading: false,
      }),
    ).toBe(true);
    expect(
      shouldLoadNextHistoryPage({
        scrollTop: 120,
        hasMore: true,
        loading: false,
      }),
    ).toBe(false);
    expect(
      shouldLoadNextHistoryPage({
        scrollTop: 12,
        hasMore: false,
        loading: false,
      }),
    ).toBe(false);
    expect(
      shouldLoadNextHistoryPage({
        scrollTop: 12,
        hasMore: true,
        loading: true,
      }),
    ).toBe(false);
  });
});

describe("shouldLoadNextHistoryPageFromWheel", () => {
  it("loads when the user keeps wheeling upward at the top edge", () => {
    expect(
      shouldLoadNextHistoryPageFromWheel({
        deltaY: -80,
        scrollTop: 0,
        hasMore: true,
        loading: false,
      }),
    ).toBe(true);
    expect(
      shouldLoadNextHistoryPageFromWheel({
        deltaY: 80,
        scrollTop: 0,
        hasMore: true,
        loading: false,
      }),
    ).toBe(false);
    expect(
      shouldLoadNextHistoryPageFromWheel({
        deltaY: -80,
        scrollTop: 120,
        hasMore: true,
        loading: false,
      }),
    ).toBe(false);
  });
});

describe("shouldPrefetchHistoryPage", () => {
  it("starts background prefetch before the user fully reaches the top", () => {
    expect(
      shouldPrefetchHistoryPage({
        scrollTop: 180,
        hasMore: true,
        loading: false,
      }),
    ).toBe(true);

    expect(
      shouldPrefetchHistoryPage({
        scrollTop: 260,
        hasMore: true,
        loading: false,
      }),
    ).toBe(false);
  });

  it("does not prefetch when loading is already in flight", () => {
    expect(
      shouldPrefetchHistoryPage({
        scrollTop: 120,
        hasMore: true,
        loading: true,
      }),
    ).toBe(false);
  });
});

describe("shouldStartInitialHistoryLoad", () => {
  it("does not auto-retry while an error banner is already visible", () => {
    expect(
      shouldStartInitialHistoryLoad({
        expanded: true,
        initialLoadDone: false,
        loading: false,
        historyError: "boom",
      }),
    ).toBe(false);

    expect(
      shouldStartInitialHistoryLoad({
        expanded: true,
        initialLoadDone: false,
        loading: false,
        historyError: null,
      }),
    ).toBe(true);
  });
});

describe("mergeHistoryStatusState", () => {
  it("surfaces a stronger affordance when more persisted history can be loaded", () => {
    expect(
      mergeHistoryStatusState({
        historyError: null,
        historyLoading: false,
        persistedCount: 20,
        historyHasMore: true,
      }),
    ).toEqual({
      kind: "hint",
      textKey: "session.history.moreAvailable",
    });

    expect(
      mergeHistoryStatusState({
        historyError: null,
        historyLoading: true,
        persistedCount: 20,
        historyHasMore: true,
      }),
    ).toEqual({
      kind: "loading-more",
      textKey: "session.history.loadingMore",
    });
  });
});

describe("actionDisplayOptions", () => {
  it("returns the action options for non-approval actions", () => {
    const action: PendingAction = {
      id: "a2",
      type: "single_choice",
      title: "Pick one",
      options: ["Option A", "Option B", "Option C"],
    };
    expect(actionDisplayOptions(action)).toEqual(["Option A", "Option B", "Option C"]);
  });

  it("calls onRespond with correct option — uses the last option for deny", () => {
    const action: PendingAction = {
      id: "a1",
      type: "single_choice",
      title: "Pick",
      options: ["Yes", "Maybe", "No"],
    };
    const opts = actionDisplayOptions(action);
    // Deny All uses opts[opts.length - 1]
    expect(opts[opts.length - 1]).toBe("No");
  });
});

describe("pendingEyebrow", () => {
  const t = (key: string) => {
    const map: Record<string, string> = {
      "session.pending.single_choice": "Awaiting selection",
      "session.pending.multi_choice": "Awaiting selections",
      "session.pending.default": "Awaiting input",
    };
    return map[key] ?? key;
  };

  it("returns the correct eyebrow label for single_choice actions", () => {
    expect(pendingEyebrow("single_choice", t)).toBe("Awaiting selection");
  });

  it("returns the correct eyebrow label for multi_choice actions", () => {
    expect(pendingEyebrow("multi_choice", t)).toBe("Awaiting selections");
  });

  it("returns the default eyebrow label for unknown action types", () => {
    expect(pendingEyebrow("unknown_type", t)).toBe("Awaiting input");
  });
});

describe("pendingActionButtonLabel", () => {
  const t = (key: string) => {
    const map: Record<string, string> = {
      "pendingAction.sending": "Sending…",
    };
    return map[key] ?? key;
  };

  it("shows Sending only for the selected option while a response is in flight", () => {
    expect(pendingActionButtonLabel("Allow", "sending", true, t)).toBe("Sending…");
    expect(pendingActionButtonLabel("Deny", "sending", false, t)).toBe("Deny");
  });

  it("keeps labels unchanged outside the sending state", () => {
    expect(pendingActionButtonLabel("Allow", "pending", true, t)).toBe("Allow");
    expect(pendingActionButtonLabel("Allow", "error", true, t)).toBe("Allow");
  });
});

describe("buildSessionSummaryText", () => {
  it("copies the newest ten messages in reading order even when storage returns newest first", () => {
    const items = Array.from({ length: 12 }, (_, i) =>
      timelineItem({ id: String(i), body: `Reply #${i}.`, timestamp: i }),
    ).reverse();
    const summary = buildSessionSummaryText({
      tool: "codex", status: "completed", titleLabel: "Build", updatedLabel: "Now", pendingCount: 0,
    }, items);
    expect(summary).not.toContain("Reply #1.");
    expect(summary).toContain("Reply #2.");
    expect(summary.indexOf("Reply #11.")).toBeGreaterThan(summary.indexOf("Reply #2."));
  });

  it("builds a compact summary from the current session and high-signal items", () => {
    const session = {
      id: "session-1",
      tool: "cursor",
      status: "waiting",
      titleLabel: "Review flaky history loading",
      updatedLabel: "04-14 16:20",
      pendingActions: [
        {
          id: "pending-1",
          type: "approval" as const,
          title: "Approve the fix?",
          options: ["Allow", "Deny"],
        },
      ],
    } as Pick<
      MonitorSessionRow,
      "id" | "tool" | "status" | "titleLabel" | "updatedLabel" | "pendingActions" | "pendingCount"
    >;

    const summary = buildSessionSummaryText(session, [
      timelineItem({
        id: "assistant-1",
        kind: "message",
        source: "assistant",
        title: "Assistant",
        label: "Assistant",
        body: "I found the pagination threshold issue.",
        timestamp: 3,
      }),
      timelineItem({
        id: "tool-1",
        kind: "tool",
        source: "tool",
        title: "terminal",
        label: "terminal",
        body: "npx playwright test -c playwright.e2e.config.ts",
        timestamp: 2,
        toolName: "terminal",
        toolPhase: "result",
      }),
    ]);

    expect(summary).toContain("Review flaky history loading");
    expect(summary).toContain("- Tool: Cursor");
    expect(summary).toContain("- Status: WAITING");
    expect(summary).toContain("- Updated: 04-14 16:20");
    expect(summary).toContain("Pending decisions");
    expect(summary).toContain("- Approve the fix?");
    expect(summary).toContain("Copied message scope");
    expect(summary).toContain("- Last 10 User/Assistant messages are included when available.");
    expect(summary).toContain("Recent User/Assistant messages copied (1 of 1 available)");
    expect(summary).toContain("- Assistant: I found the pagination threshold issue.");
    expect(summary).toContain("Tool activity summary");
    expect(summary).toContain("- Omitted tool details: 1 item");
    expect(summary).not.toContain("npx playwright test -c playwright.e2e.config.ts");
  });

  it("keeps enough recent message context while omitting verbose tool bodies", () => {
    const session = {
      id: "session-1",
      tool: "claude",
      status: "running",
      titleLabel: "Fix session copy summary",
      updatedLabel: "04-14 17:30",
      pendingCount: 2,
      pendingActions: [],
    } as Pick<
      MonitorSessionRow,
      "id" | "tool" | "status" | "titleLabel" | "updatedLabel" | "pendingCount" | "pendingActions"
    >;
    const longAssistantMessage = `Long assistant context ${"detail ".repeat(180)}`;
    const items = [
      timelineItem({
        id: "tool-1",
        kind: "tool",
        source: "tool",
        title: "Bash",
        label: "Bash",
        body: "npm run test:e2e -- --very-verbose-output-that-should-not-be-copied",
        timestamp: 20,
      }),
      ...Array.from({ length: 10 }, (_value, index) =>
        timelineItem({
          id: `msg-${index}`,
          kind: "message",
          source: index % 2 === 0 ? "user" : "assistant",
          title: index % 2 === 0 ? "User" : "Assistant",
          label: index % 2 === 0 ? "User" : "Assistant",
          body: index === 9 ? longAssistantMessage : `Message context ${index}`,
          timestamp: 10 - index,
        }),
      ),
    ];

    const summary = buildSessionSummaryText(session, items);

    expect(summary).toContain("Session facts");
    expect(summary).toContain("- Tool: Claude");
    expect(summary).toContain("- Status: RUNNING");
    expect(summary).toContain("- Pending count: 2");
    expect(summary).toContain("- Timeline items considered: 11");
    expect(summary).toContain("Recent User/Assistant messages copied (10 of 10 available)");
    expect(summary).toContain("Message context 0");
    expect(summary).toContain("Message context 1");
    expect(summary).toContain(longAssistantMessage.trim());
    expect(summary).toContain("Tool activity summary");
    expect(summary).toContain("- Omitted tool details: 1 item");
    expect(summary).not.toContain("very-verbose-output-that-should-not-be-copied");
  });
});
