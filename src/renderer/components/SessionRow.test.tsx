import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../i18n";
import { SessionRow } from "./SessionRow";
import type { MonitorSessionRow } from "../monitorSession";

function baseRow(overrides: Partial<MonitorSessionRow> = {}): MonitorSessionRow {
  return {
    id: "s1",
    tool: "cursor",
    status: "waiting",
    updatedAt: Date.now(),
    titleLabel: "CURSOR · review diff",
    shortId: "s1",
    updatedLabel: "04-02 16:00",
    durationLabel: "0s",
    pendingCount: 0,
    loading: false,
    collapsedSummary: "waiting for approval",
    timelineItems: [],
    activityItems: [],
    hoverSummary: "waiting",
    capabilities: null,
    ...overrides,
  };
}

function renderRow(
  row: MonitorSessionRow,
  options?: { expanded?: boolean; contextPercent?: number; defaultShowRawLog?: boolean },
) {
  return renderToStaticMarkup(
    <I18nProvider locale="en">
      <SessionRow
        session={row}
        expanded={options?.expanded ?? false}
        defaultShowRawLog={options?.defaultShowRawLog ?? (options?.expanded ?? false)}
        deemphasized={false}
        contextPercent={options?.contextPercent}
        onToggleExpanded={vi.fn()}
        onRespond={vi.fn()}
      />
    </I18nProvider>,
  );
}

describe("SessionRow pending action", () => {
  it("does not put a latest tool overview ahead of the expanded chronological transcript", () => {
    const html = renderRow(
      baseRow({
        status: "idle",
        timelineItems: [
          {
            id: "tool-latest",
            kind: "tool",
            source: "tool",
            label: "exec_command",
            title: "exec_command",
            body: "latest tool output should stay inside the transcript",
            timestamp: 300,
            toolName: "exec_command",
            toolPhase: "result",
          },
          {
            id: "assistant-middle",
            kind: "message",
            source: "assistant",
            label: "Assistant",
            title: "Assistant",
            body: "assistant replies after the user",
            timestamp: 200,
          },
          {
            id: "user-first",
            kind: "message",
            source: "user",
            label: "User",
            title: "User",
            body: "user starts the turn",
            timestamp: 100,
          },
        ],
      }),
      { expanded: true },
    );

    expect(html).not.toContain("session-row__overview-artifact");
  });

  it("renders the concrete session model instead of repeating the tool name", () => {
    const html = renderRow(
      baseRow({
        tool: "codex",
        model: "gpt-5.5",
      }),
    );

    expect(html).toContain("session-row__model-name");
    expect(html).toContain("gpt-5.5");
    expect(html).not.toContain("session-row__model-badge");
    expect(html).not.toContain('tool-name tool-name--codex">Codex');
    expect(html).not.toContain("tool-name__model-badge");
    expect(html).not.toContain("(gpt-5.5)");
    expect(html.indexOf("session-row__model-name")).toBeGreaterThan(
      html.indexOf("session-row__title"),
    );
  });

  it("keeps the task title ahead of long model labels", () => {
    const html = renderRow(
      baseRow({
        tool: "codebuddy",
        model: "Claude-Opus-4.8 (1M context)",
        titleLabel: "clear",
      }),
    );

    expect(html).toContain("session-row__headline");
    expect(html).toContain("Claude-Opus-4.8 (1M context)");
    expect(html).toContain("clear");
    expect(html.indexOf("Claude-Opus-4.8 (1M context)")).toBeGreaterThan(
      html.indexOf("clear"),
    );
  });

  it("renders pending action as read-only when pendingActions has one item", () => {
    const html = renderRow(
      baseRow({
          pendingActions: [
            {
              id: "a1",
              type: "approval",
              title: "Proceed?",
              options: ["Approve", "Reject"],
            },
          ],
        }),
      { expanded: true },
    );
    expect(html).toContain("Proceed?");
    expect(html).toContain("Awaiting input");
    expect(html).toContain("CodePal cannot answer this request directly");
    expect(html).not.toContain(">Approve<");
    expect(html).not.toContain(">Reject<");
  });

  it("renders two pending action cards without response buttons when pendingActions has two items", () => {
    const html = renderRow(
      baseRow({
          pendingActions: [
            {
              id: "a1",
              type: "approval",
              title: "First decision",
              options: ["OK", "Cancel"],
            },
            {
              id: "a2",
              type: "single_choice",
              title: "Second decision",
              options: ["A", "B"],
            },
          ],
        }),
      { expanded: true },
    );
    expect(html).toContain("First decision");
    expect(html).toContain("Second decision");
    expect(html).toContain("CodePal cannot answer this request directly");
    expect(html).not.toContain(">OK<");
    expect(html).not.toContain(">Cancel<");
    expect(html).not.toContain(">A<");
    expect(html).not.toContain(">B<");
    const cards = html.match(/class="pending-action pending-action--pending pending-action--readonly"/g);
    expect(cards).toHaveLength(2);
  });

  it("omits pending action UI when pendingActions is absent", () => {
    const html = renderRow(baseRow());
    expect(html).not.toContain("pending-action__title");
    expect(html).not.toContain("session-row__interaction");
  });

  it("omits pending action UI when pendingActions is empty", () => {
    const html = renderRow(baseRow({ pendingActions: [] }));
    expect(html).not.toContain("pending-action__title");
    expect(html).not.toContain("session-row__interaction");
  });

  it("renders latest and recent activity sections in the expanded details panel", () => {
    const html = renderRow(
      baseRow({
          timelineItems: [
            {
              id: "1",
              kind: "tool",
              source: "tool",
              label: "Bash",
              title: "Bash",
              body: "Tool call: Bash",
              timestamp: 1,
              toolName: "Bash",
              toolPhase: "call",
            },
            {
              id: "2",
              kind: "note",
              source: "system",
              label: "System",
              title: "System",
              body: "Notification (permission_prompt): CodeBuddy needs your permission to use Bash",
              timestamp: 2,
            },
          ],
          hoverSummary: "scan repo",
        }),
      { expanded: true },
    );

    expect(html).toContain("session-stream");
    expect(html).not.toContain("session-row__interaction");
    expect(html).not.toContain("session-stream__artifact-kicker");
    expect(html).toContain("latest Bash");
    expect(html).toContain(
      "Notification (permission_prompt): CodeBuddy needs your permission to use Bash",
    );
    expect(html).toContain("session-stream__item--artifact-group");
    expect(html).toContain("session-stream__artifact-group-summary--inline");
  });

  it("renders the collapsed summary line", () => {
    const html = renderRow(
      baseRow({
          titleLabel: "Codex · review diff",
          tool: "codex",
          collapsedSummary: "最后需要你确认是否继续合并？",
          pendingCount: 2,
          durationLabel: "14m",
          shortId: "9af3",
          updatedLabel: "04-02 16:01",
        }),
    );

    expect(html).toContain("Codex · review diff");
    expect(html).toContain("最后需要你确认是否继续合并？");
    expect(html).toContain("2 pending");
    expect(html).not.toContain("#9af3");
    expect(html).toContain("04-02 16:01");
    expect(html).toContain("14m");
  });

  it("keeps context usage in a dedicated metrics rail without the short id", () => {
    const html = renderRow(
      baseRow({
          titleLabel:
            "不要让很长的 Codex 会话标题把右侧状态和上下文 chip 挤到摘要流里面",
          tool: "codex",
          collapsedSummary:
            "这是一段很长的摘要，用来复现主列表在窄宽度里被长文本撑乱的情况。",
          durationLabel: "2s",
          shortId: "2235",
          updatedLabel: "05/25 17:39",
        }),
      { contextPercent: 59 },
    );

    expect(html).toContain("session-row__content");
    expect(html).toContain("session-row__rail");
    expect(html).toContain("session-row__stats");
    expect(html).toContain("Context 59%");
    expect(html).not.toContain("#2235");
    expect(html.indexOf("session-row__summary-text")).toBeLessThan(
      html.indexOf("session-row__rail"),
    );
  });

  it("omits the collapsed summary line when it duplicates the title text", () => {
    const html = renderRow(
      baseRow({
          titleLabel: "这轮已经把 expanded 区从旧的 `event-first` 改成了 `message-first`。",
          collapsedSummary: "Completed: 这轮已经把 expanded 区从旧的 `event-first` 改成了 `message-first`。",
        }),
    );

    expect(html).not.toContain("session-row__summary-text");
  });

  it("does not duplicate tool name inside the title line", () => {
    const html = renderRow(
      baseRow({
          tool: "codex",
          titleLabel: "已经重新拉起来了。",
        }),
    );

    expect(html).toContain(">Codex<");
    expect(html).toContain("已经重新拉起来了。");
    expect(html).not.toContain("Codex</span><span class=\"session-row__title\">Codex");
  });

  it("renders pending actions inside the expanded details container", () => {
    const html = renderRow(
      baseRow({
          timelineItems: [
            {
              id: "1",
              kind: "message",
              source: "assistant",
              label: "Agent",
              title: "Agent",
              body: "Proceed when ready.",
              timestamp: 1,
            },
          ],
          pendingActions: [
            {
              id: "a1",
              type: "approval",
              title: "Proceed?",
              options: ["Yes", "No"],
            },
          ],
        }),
      { expanded: true },
    );

    expect(html).toContain("session-row__details");
    expect(html).toContain("Proceed?");
  });

  it("renders external approval as a read-only card with jump CTA", () => {
    const html = renderRow(
      baseRow({
        externalApproval: {
          kind: "approval_required",
          title: "Approval required in Claude Code",
          message: "Claude needs your approval to use Bash",
          sourceTool: "claude",
          updatedAt: 1,
          jumpTarget: {
            agent: "claude",
            appName: "Terminal",
            fallbackBehavior: "activate_app",
          },
        },
      }),
      { expanded: true },
    );

    expect(html).toContain("Approval required in Claude Code");
    expect(html).toContain("Go to original tool");
    expect(html).toContain("CodePal cannot answer this request directly");
  });

  it("renders footer actions for expanded sessions", () => {
    const html = renderRow(
      baseRow({
        activityItems: [
          {
            id: "user-1",
            kind: "message",
            source: "user",
            title: "User",
            body: "Start",
            timestamp: 1,
          },
          {
            id: "tool-1",
            kind: "tool",
            source: "tool",
            title: "Bash",
            body: "npm test",
            timestamp: 2,
            toolName: "Bash",
            toolPhase: "call",
          },
        ],
        timelineItems: [
          {
            id: "1",
            kind: "message",
            source: "assistant",
            label: "Assistant",
            title: "Assistant",
            body: "Proceed when ready.",
            timestamp: 1,
          },
        ],
      }),
      { expanded: true },
    );

    expect(html).toContain("session-row__details-shell");
    expect(html).toContain("session-row__footer");
    expect(html).toContain("Back to latest");
    expect(html).toContain("Copy summary");
    expect(html).toContain("1 item");
    expect(html).toContain("</div><div class=\"session-row__footer\">");

    const footerHtml = html.slice(html.indexOf("<div class=\"session-row__footer\""));
    expect(footerHtml).not.toContain("User msgs");
    expect(footerHtml).not.toContain("Tool calls");
  });

  it("does not render a session review card above the scrollable timeline", () => {
    const html = renderRow(
      baseRow({
        activityItems: [
          {
            id: "user-1",
            kind: "message",
            source: "user",
            title: "User",
            body: "Review this run",
            timestamp: 1,
          },
        ],
      }),
      { expanded: true },
    );

    expect(html).not.toContain("session-review-card");
    expect(html.indexOf("session-row__footer")).toBeGreaterThan(
      html.indexOf("<div class=\"session-row__details\""),
    );
  });

  it("keeps the compact details header reserved for session actions", () => {
    const html = renderRow(
      baseRow({
        capabilities: {
          jump: { support: "supported", confidence: "high" },
          sendMessage: { support: "unsupported", confidence: "low" },
          openRepo: { support: "unsupported", confidence: "low" },
        },
        activityItems: [
          {
            id: "user-1",
            kind: "message",
            source: "user",
            title: "User",
            body: "Review this run",
            timestamp: 1,
          },
        ],
      }),
      { expanded: true },
    );

    expect(html).toContain("session-row__details-header");
    expect(html.indexOf("session-row__details-header")).toBeLessThan(
      html.indexOf("<div class=\"session-row__details\""),
    );
    expect(html.indexOf("session-action-bar")).toBeGreaterThan(
      html.indexOf("session-row__details-header"),
    );
    expect(html).not.toContain("session-review-card");
  });

  it("marks pending action UI unavailable when pending actions exist", () => {
    const html = renderRow(
      baseRow({
          pendingActions: [
            {
              id: "a1",
              type: "approval",
              title: "Proceed?",
              options: ["Approve", "Reject"],
            },
          ],
        }),
      { expanded: true },
    );

    expect(html).toContain("Awaiting input");
    expect(html).toContain("CodePal cannot answer this request directly");
    expect(html).not.toContain(">Approve<");
    expect(html).toContain("session-row__interaction");
  });

  it("renders inline code and external-style markdown links inside assistant messages", () => {
    const html = renderToStaticMarkup(
      <SessionRow
        session={baseRow({
          timelineItems: [
            {
              id: "1",
              kind: "message",
              source: "assistant",
              label: "Assistant",
              title: "Assistant",
              body:
                "改动在 [`src/adapters/codex/normalizeCodexLogEvent.ts`](/Users/demo/codepal/src/adapters/codex/normalizeCodexLogEvent.ts)，并保留 `activityItems.body` 全文。",
              timestamp: 1,
            },
          ],
        })}
        expanded
        defaultShowRawLog
        onToggleExpanded={vi.fn()}
        onRespond={vi.fn()}
      />,
    );

    expect(html).toContain("session-stream__code");
    expect(html).toContain("session-stream__link");
    expect(html).toContain("src/adapters/codex/normalizeCodexLogEvent.ts");
    expect(html).toContain("activityItems.body");
    expect(html).toContain("target=\"_blank\"");
  });

  it("renders fenced code blocks and strong emphasis inside assistant messages", () => {
    const html = renderToStaticMarkup(
      <SessionRow
        session={baseRow({
          timelineItems: [
            {
              id: "md-1",
              kind: "message",
              source: "assistant",
              label: "Assistant",
              title: "Assistant",
              body:
                "最新日志末尾是：\n\n```text\n[case1] round 2/12 start at 2026-04-03T10:35:00\n[case1] request 1/10 success in 253.202s\n```\n\n另外，目前日志里还**没有**看到 `connection_refused`。",
              timestamp: 1,
            },
          ],
        })}
        expanded
        defaultShowRawLog
        onToggleExpanded={vi.fn()}
        onRespond={vi.fn()}
      />,
    );

    expect(html).toContain("session-stream__codeblock");
    expect(html).toContain("session-stream__codeblock-copy");
    expect(html).toContain("[case1] round 2/12 start at 2026-04-03T10:35:00");
    expect(html).not.toContain("```text");
    expect(html).not.toContain("```</code>");
    expect(html).toContain("<strong class=\"session-stream__strong\">没有</strong>");
    expect(html).toContain("session-stream__codeblock-content");
    expect(html).toContain("session-stream__codeblock-code language-text");
  });

  it("renders known git directives as lightweight chips under assistant prose", () => {
    const html = renderToStaticMarkup(
      <SessionRow
        session={baseRow({
          timelineItems: [
            {
              id: "git-directive-1",
              kind: "message",
              source: "assistant",
              label: "Assistant",
              title: "Assistant",
              body:
                "已提交并推送到 `origin/main`。\n\n::git-stage{cwd=\"/Users/demo/CodePal\"} ::git-commit{cwd=\"/Users/demo/CodePal\"} ::git-push{cwd=\"/Users/demo/CodePal\" branch=\"main\"}",
              timestamp: 1,
            },
          ],
        })}
        expanded
        defaultShowRawLog
        onToggleExpanded={vi.fn()}
        onRespond={vi.fn()}
      />,
    );

    expect(html).toContain("已提交并推送到");
    expect(html).toContain("session-stream__directive-chips");
    expect(html).toContain("session-stream__directive-chip");
    expect(html).toContain("Staged");
    expect(html).toContain("Committed");
    expect(html).toContain("Pushed main");
    expect(html).not.toContain("::git-stage");
    expect(html).not.toContain("::git-commit");
    expect(html).not.toContain("::git-push");
  });

  it("renders directive-only assistant messages without an empty prose block", () => {
    const html = renderToStaticMarkup(
      <SessionRow
        session={baseRow({
          timelineItems: [
            {
              id: "git-directive-only",
              kind: "message",
              source: "assistant",
              label: "Assistant",
              title: "Assistant",
              body:
                "::git-stage{cwd=\"/Users/demo/CodePal\"}\n::git-push{cwd=\"/Users/demo/CodePal\" branch=\"main\"}",
              timestamp: 1,
            },
          ],
        })}
        expanded
        defaultShowRawLog
        onToggleExpanded={vi.fn()}
        onRespond={vi.fn()}
      />,
    );

    expect(html).toContain("session-stream__directive-chips");
    expect(html).toContain("Staged");
    expect(html).toContain("Pushed main");
    expect(html).not.toContain("<p></p>");
  });

  it("renders unknown directives as generic fallback chips", () => {
    const html = renderToStaticMarkup(
      <SessionRow
        session={baseRow({
          timelineItems: [
            {
              id: "unknown-directive-1",
              kind: "message",
              source: "assistant",
              label: "Assistant",
              title: "Assistant",
              body: "保留摘要。\n\n::sync_status{state=\"ok\"}",
              timestamp: 1,
            },
          ],
        })}
        expanded
        defaultShowRawLog
        onToggleExpanded={vi.fn()}
        onRespond={vi.fn()}
      />,
    );

    expect(html).toContain("保留摘要");
    expect(html).toContain("session-stream__directive-chips");
    expect(html).toContain("sync status");
    expect(html).not.toContain("::sync_status");
  });

  it("renders known non-git directives with explicit labels", () => {
    const html = renderToStaticMarkup(
      <SessionRow
        session={baseRow({
          timelineItems: [
            {
              id: "known-directive-2",
              kind: "message",
              source: "assistant",
              label: "Assistant",
              title: "Assistant",
              body:
                "::git-create-branch{branch=\"codex/directive-ui\"} ::git-create-pr{url=\"https://example.test/pr/1\"} ::code-comment{file=\"/tmp/demo.ts\"} ::archive{reason=\"done\"}",
              timestamp: 1,
            },
          ],
        })}
        expanded
        defaultShowRawLog
        onToggleExpanded={vi.fn()}
        onRespond={vi.fn()}
      />,
    );

    expect(html).toContain("Created branch codex/directive-ui");
    expect(html).toContain("Created PR");
    expect(html).toContain("Added comment");
    expect(html).toContain("Archived");
  });

  it("renders automation-update directives with mode-aware labels", () => {
    const html = renderToStaticMarkup(
      <SessionRow
        session={baseRow({
          timelineItems: [
            {
              id: "automation-directive-1",
              kind: "message",
              source: "assistant",
              label: "Assistant",
              title: "Assistant",
              body:
                "::automation-update{mode=\"suggested create\" name=\"Daily report\"} ::automation-update{mode=\"suggested update\" id=\"123\"} ::automation-update{mode=\"view\" id=\"456\"}",
              timestamp: 1,
            },
          ],
        })}
        expanded
        defaultShowRawLog
        onToggleExpanded={vi.fn()}
        onRespond={vi.fn()}
      />,
    );

    expect(html).toContain("Suggested automation");
    expect(html).toContain("Suggested automation update");
    expect(html).toContain("View automation");
  });

  it("shows a typing indicator as the last inline message while a running session already has visible content", () => {
    const html = renderToStaticMarkup(
      <SessionRow
        session={baseRow({
          status: "running",
          timelineItems: [
            {
              id: "1",
              kind: "message",
              source: "assistant",
              label: "Assistant",
              title: "Assistant",
              body: "我先看一下当前实现。",
              timestamp: 1,
            },
          ],
        })}
        expanded
        defaultShowRawLog
        onToggleExpanded={vi.fn()}
        onRespond={vi.fn()}
      />,
    );

    expect(html).toContain("session-stream__typing-indicator");
    expect(html).toContain("session-stream__typing-dots");
    expect(html).toContain("Drafting a reply");
    expect(html).not.toContain("session-stream__section--footer");
  });

  it("renders user and agent messages with distinct role classes", () => {
    const html = renderToStaticMarkup(
      <SessionRow
        session={baseRow({
          timelineItems: [
            {
              id: "1",
              kind: "message",
              source: "user",
              label: "User",
              title: "User",
              body: "请继续优化 UI",
              timestamp: 1,
            },
            {
              id: "2",
              kind: "message",
              source: "assistant",
              label: "Agent",
              title: "Agent",
              body: "我先把消息和工具块拆开。",
              timestamp: 2,
            },
          ],
        })}
        expanded
        defaultShowRawLog
        onToggleExpanded={vi.fn()}
        onRespond={vi.fn()}
      />,
    );

    expect(html).toContain("session-stream__item--message-user");
    expect(html).toContain("session-stream__item--message-agent");
  });

  it("renders a full-context panel with overview, timeline, and interaction slot", () => {
    const html = renderToStaticMarkup(
      <SessionRow
        session={baseRow({
          status: "running",
          collapsedSummary: "最后需要你确认是否继续合并？",
          timelineItems: [
            {
              id: "1",
              kind: "message",
              source: "assistant",
              label: "Agent",
              title: "Agent",
              body: "最后需要你确认是否继续合并？",
              timestamp: 1,
            },
            {
              id: "2",
              kind: "tool",
              source: "tool",
              label: "Bash",
              title: "Bash",
              body: "git diff --stat",
              timestamp: 2,
              toolName: "Bash",
              toolPhase: "call",
            },
            {
              id: "3",
              kind: "note",
              source: "system",
              label: "System",
              title: "System",
              body: "Closed action a1 (consumed_local)",
              timestamp: 3,
            },
          ],
        })}
        expanded
        defaultShowRawLog
        onToggleExpanded={vi.fn()}
        onRespond={vi.fn()}
      />,
    );

    expect(html).toContain("session-stream");
    expect(html).not.toContain("session-row__interaction");
    expect(html).not.toContain("session-row__overview-artifact");
    expect(html).toContain("session-stream__item--artifact-active");
    expect(html).not.toContain("session-stream__artifact-kicker");
    expect(html).toContain("session-stream__item--artifact-group");
    expect(html).toContain("session-stream__artifact-group-summary--inline");
  });

  it("renders result artifacts with a distinct result-state class", () => {
    const html = renderToStaticMarkup(
      <SessionRow
        session={baseRow({
          status: "completed",
          timelineItems: [
            {
              id: "tool-result-1",
              kind: "tool",
              source: "tool",
              label: "Bash",
              title: "Bash",
              body: "PASS src/main/ipc/ipcHub.test.ts",
              timestamp: 2,
              toolName: "Bash",
              toolPhase: "result",
            },
          ],
        })}
        expanded
        defaultShowRawLog
        onToggleExpanded={vi.fn()}
        onRespond={vi.fn()}
      />,
    );

    expect(html).toContain("session-stream__item--artifact-group");
    expect(html).toContain("1 result · 1 tool · latest Bash");
    expect(html).not.toContain("1 tool call");
  });

  it("renders tool artifacts with a collapsible body shell when content is long", () => {
    const html = renderToStaticMarkup(
      <SessionRow
        session={baseRow({
          status: "running",
          timelineItems: [
            {
              id: "tool-long-1",
              kind: "tool",
              source: "tool",
              label: "Tool",
              title: "Tool",
              body:
                "renjinming 67781 18.2 0.0 410663008 8576 ?? Ss 10:40AM 0:00.09 /bin/zsh -c snap=$(command cat <&3); builtin unsetopt aliases 2>/dev/null; builtin unalias -m '*' 2>/dev/null || true; builtin eval \"$snap\"",
              timestamp: 2,
              toolName: "Tool",
              toolPhase: "result",
            },
          ],
        })}
        expanded
        defaultShowRawLog
        onToggleExpanded={vi.fn()}
        onRespond={vi.fn()}
      />,
    );

    expect(html).toContain("session-stream__item--artifact-group");
    expect(html).toContain("session-stream__artifact-group-summary");
    expect(html).toContain("session-stream__artifact-toggle");
    expect(html).not.toContain("session-stream__plaintext");
  });

  it("keeps collapsed tool groups to a single compact row", () => {
    const html = renderToStaticMarkup(
      <SessionRow
        session={baseRow({
          status: "completed",
          timelineItems: [
            {
              id: "tool-compact-1",
              kind: "tool",
              source: "tool",
              label: "Bash",
              title: "Bash",
              body: "npm test -- src/renderer/components/SessionRow.test.tsx",
              timestamp: 2,
              toolName: "Bash",
              toolPhase: "call",
            },
            {
              id: "tool-compact-2",
              kind: "tool",
              source: "tool",
              label: "Bash",
              title: "Bash",
              body: "PASS src/renderer/components/SessionRow.test.tsx",
              timestamp: 3,
              toolName: "Bash",
              toolPhase: "result",
            },
          ],
        })}
        expanded
        defaultShowRawLog
        onToggleExpanded={vi.fn()}
        onRespond={vi.fn()}
      />,
    );

    expect(html).toContain("session-stream__artifact-group-summary--inline");
    expect(html).not.toContain("session-stream__body");
    expect(html).not.toContain("npm test -- src/renderer/components/SessionRow.test.tsx");
    expect(html).not.toContain("PASS src/renderer/components/SessionRow.test.tsx");
  });

  it("attaches tool groups to the preceding assistant message as a small marker", () => {
    const html = renderToStaticMarkup(
      <SessionRow
        session={baseRow({
          status: "completed",
          timelineItems: [
            {
              id: "tool-attached-1",
              kind: "tool",
              source: "tool",
              label: "Bash",
              title: "Bash",
              body: "git diff --stat",
              timestamp: 2,
              toolName: "Bash",
              toolPhase: "call",
            },
            {
              id: "assistant-before-tool",
              kind: "message",
              source: "assistant",
              label: "Assistant",
              title: "Assistant",
              body: "我先看一下 diff。",
              timestamp: 1,
            },
          ],
        })}
        expanded
        defaultShowRawLog
        onToggleExpanded={vi.fn()}
        onRespond={vi.fn()}
      />,
    );

    expect(html).toContain("session-stream__item--message-assistant");
    expect(html).toContain("session-stream__tool-marker");
    expect(html).toContain('aria-label="Expand 1 tool call, latest Bash"');
    expect(html).toContain('title="1 tool call · 1 tool · latest Bash"');
    expect(html).not.toContain("session-stream__item--artifact-group");
    expect(html).not.toContain("1 calls");
    expect(html).not.toContain("git diff --stat");
  });

  it("renders tool artifacts as plain text instead of markdown blocks", () => {
    const html = renderToStaticMarkup(
      <SessionRow
        session={baseRow({
          status: "completed",
          timelineItems: [
            {
              id: "tool-diff-1",
              kind: "tool",
              source: "tool",
              label: "Tool",
              title: "Tool",
              body: "diff --git a/README.md b/README.md\n--- a/README.md\n+++ /dev/null\n-# Heading",
              timestamp: 2,
              toolName: "Tool",
              toolPhase: "result",
            },
          ],
        })}
        expanded
        defaultShowRawLog
        onToggleExpanded={vi.fn()}
        onRespond={vi.fn()}
      />,
    );

    expect(html).toContain("session-stream__artifact-group-summary");
    expect(html).not.toContain("session-stream__plaintext--diff");
    expect(html).not.toContain("session-stream__richtext");
    expect(html).not.toContain("session-stream__strong");
  });

  it("renders json tool artifacts with a dedicated plaintext json class", () => {
    const html = renderToStaticMarkup(
      <SessionRow
        session={baseRow({
          status: "completed",
          timelineItems: [
            {
              id: "tool-json-1",
              kind: "tool",
              source: "tool",
              label: "Tool",
              title: "Tool",
              body: "{\"status\":\"ok\",\"count\":2}",
              timestamp: 2,
              toolName: "Tool",
              toolPhase: "result",
            },
          ],
        })}
        expanded
        defaultShowRawLog
        onToggleExpanded={vi.fn()}
        onRespond={vi.fn()}
      />,
    );

    expect(html).toContain("session-stream__artifact-group-summary");
    expect(html).toContain("session-stream__artifact-group-summary-text");
  });

  it("omits a single low-information terminal note when top-level status already covers it", () => {
    const html = renderToStaticMarkup(
      <SessionRow
        session={baseRow({
          status: "completed",
          timelineItems: [
            {
              id: "1",
              kind: "message",
              source: "assistant",
              label: "Assistant",
              title: "Assistant",
              body: "内容已经整理好了。",
              timestamp: 1,
            },
            {
              id: "2",
              kind: "note",
              source: "system",
              label: "Completed",
              title: "Completed",
              body: "Completed",
              timestamp: 2,
              tone: "completed",
            },
          ],
        })}
        expanded
        defaultShowRawLog
        onToggleExpanded={vi.fn()}
        onRespond={vi.fn()}
      />,
    );

    expect(html).not.toContain("session-stream__status-rail");
    expect(html).not.toContain("session-stream__section--notes");
    expect(html).not.toContain(">Completed<");
  });

  it("omits low-signal file edit system events from the expanded timeline", () => {
    const html = renderToStaticMarkup(
      <SessionRow
        session={baseRow({
          tool: "cursor",
          timelineItems: [
            {
              id: "1",
              kind: "message",
              source: "assistant",
              label: "Assistant",
              title: "Assistant",
              body: "我已经改好了。",
              timestamp: 1,
            },
            {
              id: "2",
              kind: "system",
              source: "system",
              label: "File Edit",
              title: "File Edit",
              body: "File edited",
              timestamp: 2,
            },
          ],
        })}
        expanded
        defaultShowRawLog
        onToggleExpanded={vi.fn()}
        onRespond={vi.fn()}
      />,
    );

    expect(html).not.toContain("File edited");
    expect(html).not.toContain("session-stream__section--notes");
  });

  it("does not repeat collapsed title or summary inside the expanded overview", () => {
    const html = renderToStaticMarkup(
      <SessionRow
        session={baseRow({
          titleLabel: "这两个问题已经收掉了。",
          collapsedSummary: "最后需要你确认是否继续合并？",
          timelineItems: [
            {
              id: "1",
              kind: "message",
              source: "assistant",
              label: "Agent",
              title: "Agent",
              body: "最后需要你确认是否继续合并？",
              timestamp: 1,
            },
          ],
        })}
        expanded
        defaultShowRawLog
        onToggleExpanded={vi.fn()}
        onRespond={vi.fn()}
      />,
    );

    expect(html).not.toContain("session-row__overview-summary");
    expect(html).not.toContain("session-row__overview-title");
    expect(html).not.toContain("session-row__overview-rail");
    expect(html).not.toContain("session-row__overview-artifact");
  });

  it("renders tool-specific marker classes for codex, cursor, codebuddy, goland, and pycharm", () => {
    const codexHtml = renderToStaticMarkup(
      <SessionRow
        session={baseRow({ tool: "codex" })}
        expanded={false}
        onToggleExpanded={vi.fn()}
        onRespond={vi.fn()}
      />,
    );
    const cursorHtml = renderToStaticMarkup(
      <SessionRow
        session={baseRow({ tool: "cursor" })}
        expanded={false}
        onToggleExpanded={vi.fn()}
        onRespond={vi.fn()}
      />,
    );
    const codebuddyHtml = renderToStaticMarkup(
      <SessionRow
        session={baseRow({ tool: "codebuddy" })}
        expanded={false}
        onToggleExpanded={vi.fn()}
        onRespond={vi.fn()}
      />,
    );
    const golandHtml = renderToStaticMarkup(
      <SessionRow
        session={baseRow({ tool: "goland" })}
        expanded={false}
        onToggleExpanded={vi.fn()}
        onRespond={vi.fn()}
      />,
    );
    const pycharmHtml = renderToStaticMarkup(
      <SessionRow
        session={baseRow({ tool: "pycharm" })}
        expanded={false}
        onToggleExpanded={vi.fn()}
        onRespond={vi.fn()}
      />,
    );

    expect(codexHtml).toContain("tool-icon--codex");
    expect(cursorHtml).toContain("tool-icon--cursor");
    expect(codebuddyHtml).toContain("tool-icon--codebuddy");
    expect(codebuddyHtml).toContain("codebuddy-app-icon");
    expect(golandHtml).toContain("GoLand");
    expect(golandHtml).toContain("tool-icon--goland");
    expect(golandHtml).toContain("tool-name--goland");
    expect(golandHtml).toContain("jetbrains-app-icon");
    expect(pycharmHtml).toContain("PyCharm");
    expect(pycharmHtml).toContain("tool-icon--pycharm");
    expect(pycharmHtml).toContain("tool-name--pycharm");
    expect(pycharmHtml).toContain("pycharm-app-icon");
  });

  it("renders a loading panel while running with no renderable primary content", () => {
    const html = renderToStaticMarkup(
      <SessionRow
        session={baseRow({
          tool: "codex",
          status: "running",
          loading: false,
          collapsedSummary: "正在读取…",
          timelineItems: [
            {
              id: "1",
              kind: "note",
              source: "system",
              label: "Running",
              title: "Running",
              body: "Working",
              timestamp: 1,
              tone: "running",
            },
          ],
        })}
        expanded
        defaultShowRawLog
        onToggleExpanded={vi.fn()}
        onRespond={vi.fn()}
      />,
    );

    expect(html).toContain("session-row__loading");
    expect(html).toContain("session-row__loading-bubble");
    expect(html).toContain("session-row__loading-label");
    expect(html).toContain("session-row__loading-dots");
    expect(html).toContain("Drafting a reply");
    expect(html).not.toContain("Working");
  });

  it("renders summary briefing and multi-agent timeline by default with raw log collapsed", () => {
    const html = renderRow(
      baseRow({
        tool: "antigravity",
        status: "completed",
        titleLabel: "Analyze project outlook",
        activityItems: [
          {
            id: "u1",
            kind: "message",
            source: "user",
            title: "User",
            body: "Analyze project outlook and verify AI Studio pricing",
            timestamp: 1_000,
          },
          {
            id: "antigravity-subagent:sub-1",
            kind: "note",
            source: "system",
            title: "[Subagent:browser]",
            body: "Verified Pro tier pricing on AI Studio.",
            timestamp: 5_000,
            meta: {
              subagent: {
                id: "sub-1",
                role: "browser",
                model: "gemini-4-hydrogen-tiered-high",
                prompt: "Check AI Studio pricing page",
                result: "Verified Pro tier pricing on AI Studio.",
                startedAt: 2_000,
                completedAt: 5_000,
                status: "completed",
                toolCalls: 6,
              },
            },
          },
          {
            id: "a1",
            kind: "message",
            source: "assistant",
            title: "Assistant",
            body: "Project looks promising; pricing confirmed.",
            timestamp: 6_000,
          },
        ],
        timelineItems: [
          {
            id: "a1",
            kind: "message",
            source: "assistant",
            label: "Assistant",
            title: "Assistant",
            body: "Project looks promising; pricing confirmed.",
            timestamp: 6_000,
          },
        ],
      }),
      { expanded: true, defaultShowRawLog: false },
    );

    expect(html).toContain("session-briefing");
    expect(html).toContain("subagent-timeline");
    expect(html).toContain("Check AI Studio pricing page");
    expect(html).toContain("Verified Pro tier pricing on AI Studio.");
    expect(html).toContain("Project looks promising; pricing confirmed.");
    expect(html).toContain("View raw log (1)");
    expect(html).not.toContain("session-stream__item--message");
    expect(html).not.toContain("Back to latest");
    expect(html).not.toContain("Older history is available");
  });
});
