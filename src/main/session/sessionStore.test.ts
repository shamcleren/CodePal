import os from "node:os";
import { describe, expect, it, vi } from "vitest";
import { lineToSessionEvent } from "../ingress/hookIngress";
import type { SessionStatus } from "./sessionTypes";
import {
  ACTIVE_SESSION_STALENESS_MS,
  ACTIVE_SESSION_IDLE_TIMEOUT_MS,
  COMPLETED_SESSION_RETENTION_MS,
  ERROR_SESSION_RETENTION_MS,
  createSessionStore,
} from "./sessionStore";

describe("createSessionStore", () => {
  it("updates a session from incoming event envelopes", () => {
    const store = createSessionStore();

    store.applyEvent({
      type: "status_change",
      sessionId: "s1",
      tool: "cursor",
      status: "running",
      title: "Fix auth bug",
      task: "fix auth bug",
      timestamp: 1,
    });

    expect(store.getSessions()[0]).toMatchObject({
      id: "s1",
      tool: "cursor",
      status: "running",
      title: "Fix auth bug",
      task: "fix auth bug",
      activityItems: [
        {
          kind: "note",
          source: "system",
          title: "Running",
          body: "fix auth bug",
          tone: "running",
        },
      ],
    });
  });

  it("exposes a concrete model from incoming event metadata", () => {
    const store = createSessionStore();

    store.applyEvent({
      type: "status_change",
      sessionId: "s1",
      tool: "codex",
      status: "running",
      task: "inspect current session",
      timestamp: 1,
      meta: { model: "gpt-5.5" },
    });

    expect(store.getSession("s1")).toMatchObject({
      model: "gpt-5.5",
      modelSource: "event-meta",
    });
  });

  it("uses the latest model metadata for an existing session", () => {
    const store = createSessionStore();

    store.applyEvent({
      type: "status_change",
      sessionId: "s1",
      tool: "codex",
      status: "running",
      task: "start session",
      timestamp: 1,
      meta: { model: "gpt-5.4" },
    });
    store.applyEvent({
      type: "status_change",
      sessionId: "s1",
      tool: "codex",
      status: "running",
      task: "continue session",
      timestamp: 2,
      meta: { model: "gpt-5.5" },
    });

    expect(store.getSession("s1")?.model).toBe("gpt-5.5");
  });

  it("keeps the first resolved project attribution for an existing session", () => {
    const store = createSessionStore();

    store.applyEvent({
      type: "status_change",
      sessionId: "s1",
      tool: "codex",
      status: "running",
      timestamp: 1,
      projectPath: "/repo/first-project",
      projectName: "first-project",
    });
    store.applyEvent({
      type: "status_change",
      sessionId: "s1",
      tool: "codex",
      status: "running",
      timestamp: 2,
      projectPath: "/repo/later-project",
      projectName: "later-project",
    });

    expect(store.getSession("s1")).toMatchObject({
      projectPath: "/repo/first-project",
      projectName: "first-project",
    });
  });

  it("fills project attribution later when the session started without one", () => {
    const store = createSessionStore();

    store.applyEvent({
      type: "status_change",
      sessionId: "s1",
      tool: "codex",
      status: "running",
      timestamp: 1,
    });
    store.applyEvent({
      type: "status_change",
      sessionId: "s1",
      tool: "codex",
      status: "running",
      timestamp: 2,
      projectPath: "/repo/found-project",
      projectName: "found-project",
    });

    expect(store.getSession("s1")).toMatchObject({
      projectPath: "/repo/found-project",
      projectName: "found-project",
    });
  });

  it.each(["unknown", os.homedir()])(
    "corrects restored sessions with %s as the previous project",
    (projectPath) => {
      const store = createSessionStore();

      store.seedFromHistory({
        id: "s1",
        tool: "codex",
        status: "completed",
        updatedAt: 1,
        projectPath,
        projectName: "unknown",
      });
      expect(store.getSession("s1")?.projectPath).toBeUndefined();
      store.applyEvent({
        type: "status_change",
        sessionId: "s1",
        tool: "codex",
        status: "running",
        timestamp: 2,
        projectPath: "/repo/found-project",
        projectName: "found-project",
      });

      expect(store.getSession("s1")).toMatchObject({
        projectPath: "/repo/found-project",
        projectName: "found-project",
      });
    },
  );

  it("keeps the first tool owner for an existing session id", () => {
    const store = createSessionStore();

    store.applyEvent({
      type: "status_change",
      sessionId: "cursor-owner",
      tool: "cursor",
      status: "running",
      task: "Cursor session starts",
      timestamp: 1,
    });
    store.applyEvent({
      type: "status_change",
      sessionId: "cursor-owner",
      tool: "claude",
      status: "completed",
      task: "Provider completion arrived later",
      timestamp: 2,
      meta: { model: "claude-opus-4-8" },
    });

    expect(store.getSession("cursor-owner")).toMatchObject({
      id: "cursor-owner",
      tool: "cursor",
      status: "completed",
      task: "Provider completion arrived later",
      model: "claude-opus-4-8",
    });
  });

  it("tracks session and running durations independently from the truncated activity preview", () => {
    const store = createSessionStore();

    store.applyEvent({
      type: "status_change",
      sessionId: "s1",
      tool: "codex",
      status: "running",
      title: "Long running task",
      task: "start",
      timestamp: 1_000,
    });

    for (let index = 0; index < 8; index++) {
      store.applyEvent({
        type: "status_change",
        sessionId: "s1",
        tool: "codex",
        status: "running",
        title: "Long running task",
        task: `tick ${index}`,
        timestamp: 2_000 + index * 1_000,
      });
    }

    const session = store.getSession("s1");

    expect(session?.activityItems?.length).toBe(6);
    expect(session).toMatchObject({
      startedAt: 1_000,
      latestRunningStartedAt: 1_000,
    });

    store.applyEvent({
      type: "status_change",
      sessionId: "s1",
      tool: "codex",
      status: "completed",
      title: "Long running task",
      task: "done",
      timestamp: 12_000,
    });

    expect(store.getSession("s1")).toMatchObject({
      startedAt: 1_000,
      latestRunningDurationMs: 11_000,
      sessionDurationMs: 11_000,
    });
  });

  it("accumulates total session duration from concrete running intervals", () => {
    const store = createSessionStore();

    store.applyEvent({
      type: "status_change",
      sessionId: "s1",
      tool: "codex",
      status: "running",
      task: "first run",
      timestamp: 1_000,
    });
    store.applyEvent({
      type: "status_change",
      sessionId: "s1",
      tool: "codex",
      status: "waiting",
      task: "approval",
      timestamp: 4_000,
    });
    store.applyEvent({
      type: "status_change",
      sessionId: "s1",
      tool: "codex",
      status: "running",
      task: "second run",
      timestamp: 10_000,
    });
    store.applyEvent({
      type: "status_change",
      sessionId: "s1",
      tool: "codex",
      status: "completed",
      task: "done",
      timestamp: 12_000,
    });

    expect(store.getSession("s1")).toMatchObject({
      startedAt: 1_000,
      latestRunningDurationMs: 2_000,
      sessionDurationMs: 5_000,
    });
  });

  it("preserves session title from incoming event payloads", () => {
    const store = createSessionStore();

    store.applyEvent({
      type: "status_change",
      sessionId: "s1",
      tool: "codex",
      status: "running",
      title: "Repo audit",
      task: "scan files",
      timestamp: 10,
    });

    expect(store.getSessions()[0]).toMatchObject({
      id: "s1",
      title: "Repo audit",
    });
  });

  it("freezes the first meaningful user prompt as the session title", () => {
    const store = createSessionStore();

    store.applyEvent({
      type: "status_change",
      sessionId: "stable-title",
      tool: "codex",
      status: "running",
      title: "startup",
      task: "实现稳定的 session 标题",
      timestamp: 10,
      meta: {
        codex_event_type: "user_message",
      },
    });
    store.applyEvent({
      type: "status_change",
      sessionId: "stable-title",
      tool: "codex",
      status: "running",
      title: "latest user title",
      task: "再把副标题更新成最新进展",
      timestamp: 20,
      meta: {
        codex_event_type: "user_message",
      },
    });

    expect(store.getSession("stable-title")).toMatchObject({
      title: "实现稳定的 session 标题",
      firstUserPrompt: "实现稳定的 session 标题",
    });
  });

  it("skips short confirmation prompts before freezing the session title", () => {
    const store = createSessionStore();

    store.applyEvent({
      sessionId: "meaningful-title",
      tool: "codex",
      status: "running",
      task: "可以",
      timestamp: 10,
      meta: {
        codex_event_type: "user_message",
      },
    });
    store.applyEvent({
      sessionId: "meaningful-title",
      tool: "codex",
      status: "running",
      task: "把主标题固定成第一条有意义 prompt",
      timestamp: 20,
      meta: {
        codex_event_type: "user_message",
      },
    });

    expect(store.getSession("meaningful-title")).toMatchObject({
      title: "把主标题固定成第一条有意义 prompt",
      firstUserPrompt: "把主标题固定成第一条有意义 prompt",
    });
  });

  it("freezes hook user prompt tasks even when no activity item is provided", () => {
    const store = createSessionStore();

    store.applyEvent({
      sessionId: "hook-title",
      tool: "cursor",
      status: "running",
      task: "检查并修复 session 标题漂移",
      timestamp: 10,
      meta: {
        hook_event_name: "UserPromptSubmit",
      },
    });

    expect(store.getSession("hook-title")).toMatchObject({
      title: "检查并修复 session 标题漂移",
      firstUserPrompt: "检查并修复 session 标题漂移",
    });
  });

  it("returns sessions ordered by lastUserMessageAt then updatedAt, falling back to updatedAt when no user message", () => {
    const store = createSessionStore();

    store.applyEvent({
      type: "status_change",
      sessionId: "fallback-newer",
      tool: "codex",
      status: "running",
      task: "fallback-newer",
      timestamp: 10,
    });
    store.applyEvent({
      type: "status_change",
      sessionId: "fallback-newer",
      tool: "codex",
      status: "running",
      task: "fallback-newer update",
      timestamp: 30,
    });
    store.applyEvent({
      type: "status_change",
      sessionId: "user-newest",
      tool: "codex",
      status: "running",
      task: "latest user turn",
      timestamp: 20,
      meta: {
        codex_event_type: "user_message",
      },
    });
    store.applyEvent({
      type: "status_change",
      sessionId: "user-older",
      tool: "codex",
      status: "running",
      task: "older user turn",
      timestamp: 15,
      meta: {
        codex_event_type: "user_message",
      },
    });

    expect(store.getSessions().map((session) => session.id)).toEqual([
      "fallback-newer",
      "user-newest",
      "user-older",
    ]);
  });

  it("hides JetBrains noise sessions that only contain lifecycle placeholders", () => {
    const store = createSessionStore();

    store.applyEvent({
      sessionId: "jb-noise",
      tool: "pycharm",
      status: "running",
      title: "bk-aidev",
      timestamp: 100,
      activityItems: [
        {
          id: "jb-noise:start",
          kind: "system",
          source: "system",
          title: "Request started",
          body: "CodeBuddy request started",
          timestamp: 100,
        },
      ],
    });

    store.applyEvent({
      sessionId: "jb-noise",
      tool: "pycharm",
      status: "running",
      title: "bk-aidev",
      timestamp: 101,
      activityItems: [
        {
          id: "jb-noise:placeholder",
          kind: "message",
          source: "assistant",
          title: "Assistant",
          body: "正在整理回复",
          timestamp: 101,
        },
      ],
    });

    expect(store.getSessions()).toEqual([]);
  });

  it("hides JetBrains noise sessions that only contain transient connection errors", () => {
    const store = createSessionStore();

    store.applyEvent({
      sessionId: "jb-transport-noise",
      tool: "pycharm",
      status: "error",
      title: "p2-cmdb",
      timestamp: 100,
      meta: {
        jetbrains_event_type: "accept stream failed",
        jetbrains_status_source: "lifecycle",
      },
      activityItems: [
        {
          id: "jb-transport-noise:closed-pipe",
          kind: "note",
          source: "system",
          title: "Connection error",
          body: "accept stream failed: io: read/write on closed pipe",
          tone: "error",
          timestamp: 100,
        },
      ],
    });

    store.applyEvent({
      sessionId: "jb-transport-noise",
      tool: "pycharm",
      status: "error",
      title: "p2-cmdb",
      timestamp: 102,
      meta: {
        jetbrains_event_type: "accept stream failed",
        jetbrains_status_source: "lifecycle",
      },
      activityItems: [
        {
          id: "jb-transport-noise:reset",
          kind: "note",
          source: "system",
          title: "Connection error",
          body: "accept stream failed: read tcp 192.168.255.10:64896->21.34.11.236:443: read: connection reset by peer",
          tone: "error",
          timestamp: 102,
        },
      ],
    });

    expect(store.getSessions()).toEqual([]);
  });

  it("keeps a Claude startup hidden until a real user prompt arrives", () => {
    const store = createSessionStore();
    store.applyEvent({
      sessionId: "claude-startup",
      tool: "claude",
      status: "running",
      task: "Claude session started",
      timestamp: 100,
      meta: { hook_event_name: "SessionStart", cwd: "/repo" },
    });
    expect(store.getSessions()).toEqual([]);

    store.applyEvent({
      sessionId: "claude-startup",
      tool: "claude",
      status: "running",
      task: "Fix project grouping",
      timestamp: 110,
      meta: { hook_event_name: "UserPromptSubmit" },
    });
    expect(store.getSessions()).toEqual([expect.objectContaining({
      id: "claude-startup", status: "running", title: "Fix project grouping", projectPath: "/repo",
    })]);
  });

  it("hides Claude sessions that only contain lifecycle placeholders", () => {
    const store = createSessionStore();

    store.applyEvent({
      sessionId: "claude-lifecycle-only",
      tool: "claude",
      status: "idle",
      task: "Claude session ended",
      timestamp: 100,
      activityItems: [
        {
          id: "claude-lifecycle-only:session-end",
          kind: "system",
          source: "system",
          title: "Claude session ended",
          body: "Claude session ended",
          tone: "idle",
          timestamp: 100,
        },
      ],
    });

    expect(store.getSessions()).toEqual([]);
  });

  it("keeps JetBrains sessions visible once the user prompt arrives", () => {
    const store = createSessionStore();

    store.applyEvent({
      sessionId: "jb-real",
      tool: "goland",
      status: "running",
      title: "bk-monitor",
      timestamp: 100,
      activityItems: [
        {
          id: "jb-real:start",
          kind: "system",
          source: "system",
          title: "Request started",
          body: "CodeBuddy request started",
          timestamp: 100,
        },
      ],
    });

    store.applyEvent({
      sessionId: "jb-real",
      tool: "goland",
      status: "running",
      title: "bk-monitor",
      timestamp: 101,
      activityItems: [
        {
          id: "jb-real:user",
          kind: "message",
          source: "user",
          title: "User",
          body: "直接回复我 hello，world",
          timestamp: 101,
        },
      ],
    });

    expect(store.getSessions()[0]).toMatchObject({
      id: "jb-real",
      lastUserMessageAt: 101,
    });
  });

  it("hides CodeBuddy hook shells once a richer app session with the same user prompt appears", () => {
    const store = createSessionStore();

    store.applyEvent({
      sessionId: "cb-hook-shell",
      tool: "codebuddy",
      status: "running",
      task: "startup",
      timestamp: 100,
      activityItems: [
        {
          id: "cb-hook-shell:user",
          kind: "message",
          source: "user",
          title: "User",
          body: "给我一句话",
          timestamp: 100,
        },
        {
          id: "cb-hook-shell:placeholder",
          kind: "message",
          source: "assistant",
          title: "Assistant",
          body: "正在整理回复...",
          timestamp: 101,
        },
      ],
    });

    store.applyEvent({
      sessionId: "codebuddy-ui:1759217450870",
      tool: "codebuddy",
      status: "completed",
      task: "你好！",
      timestamp: 102,
      activityItems: [
        {
          id: "codebuddy-ui:1759217450870:user",
          kind: "message",
          source: "user",
          title: "User",
          body: "给我一句话",
          timestamp: 100,
        },
        {
          id: "codebuddy-ui:1759217450870:assistant",
          kind: "message",
          source: "assistant",
          title: "Assistant",
          body: "你好！",
          timestamp: 102,
        },
      ],
    });

    expect(store.getSessions()).toMatchObject([
      {
        id: "codebuddy-ui:1759217450870",
        task: "你好！",
      },
    ]);
  });

  it("hides CodeBuddy completed shells that have no meaningful activity", () => {
    const store = createSessionStore();

    store.applyEvent({
      sessionId: "cb-empty-complete",
      tool: "codebuddy",
      status: "completed",
      timestamp: 100,
    });

    expect(store.getSessions()).toEqual([]);
  });

  it("keeps CodeBuddy history sessions visible once the restored user prompt exists", () => {
    const store = createSessionStore();

    store.applyEvent({
      sessionId: "cb-history-real",
      tool: "codebuddy",
      status: "running",
      task: "欢迎使用 CodePal",
      timestamp: 100,
      activityItems: [
        {
          id: "cb-history-real:user",
          kind: "message",
          source: "user",
          title: "User",
          body: "欢迎使用 CodePal",
          timestamp: 100,
        },
      ],
    });

    store.applyEvent({
      sessionId: "cb-history-real",
      tool: "codebuddy",
      status: "completed",
      task: "谢谢！我是CodePal，很高兴为您服务。请问有什么可以帮您的？",
      timestamp: 101,
      activityItems: [
        {
          id: "cb-history-real:assistant",
          kind: "message",
          source: "assistant",
          title: "Assistant",
          body: "谢谢！我是CodePal，很高兴为您服务。请问有什么可以帮您的？",
          timestamp: 101,
        },
      ],
    });

    expect(store.getSessions()).toMatchObject([
      {
        id: "cb-history-real",
        lastUserMessageAt: 100,
        task: "谢谢！我是CodePal，很高兴为您服务。请问有什么可以帮您的？",
      },
    ]);
  });

  it("merges cursor generation-only events into an existing stable session from the same cwd", () => {
    const store = createSessionStore();

    store.applyEvent({
      sessionId: "cursor-conv-1",
      tool: "cursor",
      status: "running",
      task: "ship it",
      timestamp: 100,
      meta: {
        cwd: "/tmp/demo",
        cursor_session_id_source: "conversation",
      },
      activityItems: [
        {
          id: "cursor-conv-1:user",
          kind: "message",
          source: "user",
          title: "User",
          body: "ship it",
          timestamp: 100,
        },
      ],
    });

    store.applyEvent({
      sessionId: "cursor-gen-1",
      tool: "cursor",
      status: "running",
      task: "done",
      timestamp: 101,
      meta: {
        cwd: "/tmp/demo",
        cursor_session_id_source: "generation",
      },
      activityItems: [
        {
          id: "cursor-gen-1:assistant",
          kind: "message",
          source: "assistant",
          title: "Assistant",
          body: "done",
          timestamp: 101,
        },
      ],
    });

    expect(store.getSessions()).toMatchObject([
      {
        id: "cursor-conv-1",
        task: "done",
        lastUserMessageAt: 100,
        activityItems: [
          expect.objectContaining({
            source: "assistant",
            body: "done",
          }),
          expect.objectContaining({
            source: "user",
            body: "ship it",
          }),
        ],
      },
    ]);
  });

  it("promotes a later stable cursor session id and absorbs the earlier generation-only shell", () => {
    const store = createSessionStore();

    store.applyEvent({
      sessionId: "cursor-gen-1",
      tool: "cursor",
      status: "running",
      task: "done",
      timestamp: 100,
      meta: {
        cwd: "/tmp/demo",
        cursor_session_id_source: "generation",
      },
      activityItems: [
        {
          id: "cursor-gen-1:assistant",
          kind: "message",
          source: "assistant",
          title: "Assistant",
          body: "done",
          timestamp: 100,
        },
      ],
    });

    store.applyEvent({
      sessionId: "cursor-conv-1",
      tool: "cursor",
      status: "running",
      task: "ship it",
      timestamp: 101,
      meta: {
        cwd: "/tmp/demo",
        cursor_session_id_source: "conversation",
      },
      activityItems: [
        {
          id: "cursor-conv-1:user",
          kind: "message",
          source: "user",
          title: "User",
          body: "ship it",
          timestamp: 101,
        },
      ],
    });

    expect(store.getSessions()).toMatchObject([
      {
        id: "cursor-conv-1",
        lastUserMessageAt: 101,
        activityItems: [
          expect.objectContaining({
            source: "user",
            body: "ship it",
          }),
          expect.objectContaining({
            source: "assistant",
            body: "done",
          }),
        ],
      },
    ]);
  });

  it("preserves lastUserMessageAt across non-user follow-up events", () => {
    const store = createSessionStore();

    store.applyEvent({
      type: "status_change",
      sessionId: "codex-followup",
      tool: "codex",
      status: "running",
      task: "请继续",
      timestamp: 100,
      meta: {
        codex_event_type: "user_message",
      },
    });
    store.applyEvent({
      type: "status_change",
      sessionId: "codex-followup",
      tool: "codex",
      status: "completed",
      task: "已经完成。",
      timestamp: 200,
      meta: {
        codex_event_type: "task_complete",
      },
    });

    expect(store.getSessions()[0]).toMatchObject({
      id: "codex-followup",
      updatedAt: 200,
      lastUserMessageAt: 100,
    });
  });

  it("updates a running Codex session to idle when an interrupted turn aborts", () => {
    const store = createSessionStore();

    store.applyEvent({
      type: "status_change",
      sessionId: "codex-1",
      tool: "codex",
      status: "running",
      task: "Working",
      timestamp: 10,
    });
    store.applyEvent({
      type: "status_change",
      sessionId: "codex-1",
      tool: "codex",
      status: "idle",
      task: "Turn aborted",
      timestamp: 11,
      meta: {
        codex_event_type: "turn_aborted",
      },
    });

    expect(store.getSessions()[0]).toMatchObject({
      id: "codex-1",
      status: "idle",
      task: "Turn aborted",
    });
  });

  it("merges Codex subexecution events marked by subagent kind into an existing user session in the same cwd", () => {
    const store = createSessionStore();

    store.applyEvent({
      type: "status_change",
      sessionId: "codex-user",
      tool: "codex",
      status: "running",
      task: "检查当前实现",
      timestamp: 100,
      meta: {
        cwd: "/tmp/codepal",
        codex_thread_source: "user",
        event_type: "session_meta",
      },
      activityItems: [
        {
          id: "codex-user:user",
          kind: "message",
          source: "user",
          title: "User",
          body: "检查当前实现",
          timestamp: 100,
        },
      ],
    });

    store.applyEvent({
      type: "status_change",
      sessionId: "codex-guardian",
      tool: "codex",
      status: "running",
      task: "guardian finished",
      timestamp: 110,
      meta: {
        cwd: "/tmp/codepal",
        codex_subagent_kind: "guardian",
        source: "subagent:guardian",
        event_type: "session_meta",
      },
      activityItems: [
        {
          id: "codex-guardian:result",
          kind: "tool",
          source: "tool",
          title: "guardian",
          body: "guardian finished",
          timestamp: 110,
          toolName: "guardian",
          toolPhase: "result",
        },
      ],
    });

    expect(store.getSessions()).toMatchObject([
      {
        id: "codex-user",
        lastUserMessageAt: 100,
        activityItems: [
          expect.objectContaining({
            kind: "tool",
            body: "guardian finished",
          }),
          expect.objectContaining({
            source: "user",
            body: "检查当前实现",
          }),
        ],
      },
    ]);
  });

  it("absorbs an earlier Codex source.subagent shell when the user session arrives later", () => {
    const store = createSessionStore();

    store.applyEvent({
      type: "status_change",
      sessionId: "codex-sandbox",
      tool: "codex",
      status: "running",
      task: "sandbox check",
      timestamp: 100,
      meta: {
        cwd: "/tmp/codepal",
        source: "subagent:sandbox",
        event_type: "session_meta",
      },
      activityItems: [
        {
          id: "codex-sandbox:result",
          kind: "tool",
          source: "tool",
          title: "sandbox",
          body: "sandbox check",
          timestamp: 100,
          toolName: "sandbox",
          toolPhase: "result",
        },
      ],
    });

    store.applyEvent({
      type: "status_change",
      sessionId: "codex-user",
      tool: "codex",
      status: "running",
      task: "继续实现归并",
      timestamp: 110,
      meta: {
        cwd: "/tmp/codepal",
        codex_thread_source: "user",
        event_type: "session_meta",
      },
      activityItems: [
        {
          id: "codex-user:user",
          kind: "message",
          source: "user",
          title: "User",
          body: "继续实现归并",
          timestamp: 110,
        },
      ],
    });

    expect(store.getSessions()).toMatchObject([
      {
        id: "codex-user",
        activityItems: [
          expect.objectContaining({
            source: "user",
            body: "继续实现归并",
          }),
          expect.objectContaining({
            kind: "tool",
            body: "sandbox check",
          }),
        ],
      },
    ]);
  });

  it("keeps follow-up Codex subexecution output merged after the subagent session_meta was assigned to a parent", () => {
    const store = createSessionStore();
    const chunkOutput = [
      "Chunk ID: ccc62d",
      "Wall time: 0.0002 seconds",
      "Process exited with code 0",
      "Original token count: 1305",
      "Output:",
      "PASS src/main/session/sessionStore.test.ts",
    ].join("\n");

    store.applyEvent({
      type: "status_change",
      sessionId: "codex-user",
      tool: "codex",
      status: "running",
      task: "跑测试",
      timestamp: 100,
      meta: {
        cwd: "/tmp/codepal",
        codex_thread_source: "user",
        event_type: "session_meta",
      },
      activityItems: [
        {
          id: "codex-user:user",
          kind: "message",
          source: "user",
          title: "User",
          body: "跑测试",
          timestamp: 100,
        },
      ],
    });

    store.applyEvent({
      type: "status_change",
      sessionId: "codex-guardian",
      tool: "codex",
      status: "running",
      task: "Codex session: codepal",
      timestamp: 105,
      meta: {
        cwd: "/tmp/codepal",
        codex_thread_source: "subagent",
        codex_subagent_kind: "guardian",
        source: "subagent:guardian",
        event_type: "session_meta",
      },
    });

    store.applyEvent({
      type: "status_change",
      sessionId: "codex-guardian",
      tool: "codex",
      status: "running",
      task: "Chunk ID: ccc62d",
      timestamp: 110,
      meta: {
        event_type: "response_item",
        item_type: "function_call_output",
      },
      activityItems: [
        {
          id: "codex-guardian:tool-output",
          kind: "tool",
          source: "tool",
          title: "exec_command",
          body: chunkOutput,
          timestamp: 110,
          toolName: "exec_command",
          toolPhase: "result",
        },
      ],
    });

    const sessions = store.getSessions();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      id: "codex-user",
      activityItems: expect.arrayContaining([
        expect.objectContaining({
          kind: "tool",
          title: "exec_command",
          body: chunkOutput,
        }),
        expect.objectContaining({
          source: "user",
          body: "跑测试",
        }),
      ]),
    });
  });

  it("uses a Codex child's reported parent even with a newer unrelated session in the same cwd", () => {
    const store = createSessionStore();
    const meta = { cwd: "/tmp/codepal", codex_thread_source: "user" };
    store.applyEvent({
      sessionId: "parent", tool: "codex", status: "running", timestamp: 100, meta,
    });
    store.applyEvent({
      sessionId: "unrelated", tool: "codex", status: "running", timestamp: 200, meta,
    });
    store.applyEvent({
      sessionId: "child", tool: "codex", status: "completed", timestamp: 201,
      task: "Child completed", meta: { ...meta, codex_thread_source: "subagent", codex_parent_session_id: "parent" },
    });
    store.applyEvent({
      sessionId: "orphan", tool: "codex", status: "completed", timestamp: 202,
      task: "Child completed", meta: { ...meta, codex_thread_source: "subagent", codex_parent_session_id: "absent" },
    });

    expect(store.getSessions().map(({ id, status }) => ({ id, status }))).toEqual([
      { id: "parent", status: "running" },
      { id: "unrelated", status: "running" },
    ]);
    expect(store.getSession("parent")?.activityItems?.[0].body).toBe("Child completed");
    expect(store.getSession("unrelated")?.activityItems?.[0].body).toBe("Running");
  });

  it("does not merge Codex subexecution sessions from a different cwd or outside the 30 minute window", () => {
    const store = createSessionStore();

    store.applyEvent({
      type: "status_change",
      sessionId: "codex-user",
      tool: "codex",
      status: "running",
      task: "主会话",
      timestamp: 100,
      meta: {
        cwd: "/tmp/codepal",
        codex_thread_source: "user",
      },
      activityItems: [
        {
          id: "codex-user:user",
          kind: "message",
          source: "user",
          title: "User",
          body: "主会话",
          timestamp: 100,
        },
      ],
    });

    store.applyEvent({
      type: "status_change",
      sessionId: "codex-other-cwd",
      tool: "codex",
      status: "running",
      task: "other cwd",
      timestamp: 110,
      meta: {
        cwd: "/tmp/other",
        source: "subagent:guardian",
      },
    });

    store.applyEvent({
      type: "status_change",
      sessionId: "codex-too-late",
      tool: "codex",
      status: "running",
      task: "too late",
      timestamp: 100 + 31 * 60 * 1000,
      meta: {
        cwd: "/tmp/codepal",
        codex_thread_source: "subagent",
      },
    });

    expect(store.getSessions().map((session) => session.id)).toEqual([
      "codex-too-late",
      "codex-other-cwd",
      "codex-user",
    ]);
  });

  it("hides Codex auto-review sessions without hiding other unmatched subexecutions", () => {
    const store = createSessionStore();

    store.applyEvent({
      type: "status_change",
      sessionId: "codex-auto-review-session",
      tool: "codex",
      status: "completed",
      task: '{"outcome":"allow"}',
      timestamp: 100,
      meta: {
        cwd: "/tmp/review-root",
        model: "codex-auto-review",
        codex_thread_source: "subagent",
        codex_subagent_kind: "guardian",
        source: "subagent:guardian",
      },
      activityItems: [
        {
          id: "codex-auto-review:user",
          kind: "message",
          source: "user",
          title: "User",
          body: "The following is the Codex agent history whose request action you are assessing.",
          timestamp: 99,
        },
        {
          id: "codex-auto-review:assistant",
          kind: "message",
          source: "assistant",
          title: "Assistant",
          body: '{"outcome":"allow"}',
          timestamp: 100,
        },
      ],
    });

    store.applyEvent({
      type: "status_change",
      sessionId: "codex-unmatched-subexecution",
      tool: "codex",
      status: "running",
      task: "sandbox check",
      timestamp: 110,
      meta: {
        cwd: "/tmp/other-root",
        source: "subagent:sandbox",
      },
    });

    expect(store.getSessions().map((session) => session.id)).toEqual([
      "codex-unmatched-subexecution",
    ]);
    expect(store.getSession("codex-auto-review-session")).not.toBeNull();
  });

  it("keeps restored Codex auto-review sessions out of the live session list", () => {
    const restoredStore = createSessionStore();
    restoredStore.seedFromHistory({
      id: "restored-codex-auto-review-session",
      tool: "codex",
      status: "completed",
      title: "The following is the Codex agent history whose request action you are assessing.",
      latestTask: '{"outcome":"allow"}',
      model: "codex-auto-review",
      updatedAt: 100,
      lastUserMessageAt: 99,
    });

    expect(restoredStore.getSessions()).toEqual([]);
  });

  it("keeps recent activity lines in reverse chronological order", () => {
    const store = createSessionStore();

    store.applyEvent({
      type: "status_change",
      sessionId: "s1",
      tool: "cursor",
      status: "running",
      task: "scan repo",
      timestamp: 1,
    });
    store.applyEvent({
      type: "status_change",
      sessionId: "s1",
      tool: "cursor",
      status: "waiting",
      task: "request approval",
      timestamp: 2,
      pendingAction: {
        id: "a1",
        type: "approval",
        title: "Continue?",
        options: ["Yes", "No"],
      },
    });
    store.applyEvent({
      type: "status_change",
      sessionId: "s1",
      tool: "cursor",
      status: "running",
      task: "resumed work",
      timestamp: 3,
      pendingClosed: {
        actionId: "a1",
        reason: "consumed_local",
      },
    });

    expect(store.getSessions()[0].activityItems?.map((item) => item.body)).toEqual([
      "resumed work",
      "Closed action a1 (consumed_local)",
      "request approval",
      "Continue?",
      "scan repo",
    ]);
  });

  it("orders activity items by their own timestamps, not just arrival order", () => {
    const store = createSessionStore();

    store.applyEvent({
      sessionId: "jb-ordered",
      tool: "pycharm",
      status: "running",
      timestamp: 300,
      activityItems: [
        {
          id: "late-arrival-old-item",
          kind: "message",
          source: "assistant",
          title: "Assistant",
          body: "older assistant text",
          timestamp: 100,
        },
      ],
      meta: {
        jetbrains_status_source: "activity",
      },
    });
    store.applyEvent({
      sessionId: "jb-ordered",
      tool: "pycharm",
      status: "completed",
      timestamp: 200,
      activityItems: [
        {
          id: "newer-finish",
          kind: "system",
          source: "system",
          title: "Request finished",
          body: "CodeBuddy request finished",
          timestamp: 200,
          tone: "completed",
        },
      ],
      meta: {
        jetbrains_status_source: "lifecycle",
      },
    });

    expect(store.getSessions()[0].activityItems?.map((item) => item.body)).toEqual([
      "CodeBuddy request finished",
      "older assistant text",
    ]);
  });

  it("does not let late activity-only events reopen a completed JetBrains session", () => {
    const store = createSessionStore();

    store.applyEvent({
      sessionId: "jb-finished",
      tool: "pycharm",
      status: "completed",
      timestamp: 200,
      task: "PyCharm · demo",
      activityItems: [
        {
          id: "finished",
          kind: "system",
          source: "system",
          title: "Request finished",
          body: "CodeBuddy request finished",
          timestamp: 200,
          tone: "completed",
        },
      ],
      meta: {
        jetbrains_status_source: "lifecycle",
      },
    });
    store.applyEvent({
      sessionId: "jb-finished",
      tool: "pycharm",
      status: "running",
      timestamp: 300,
      task: "PyCharm · demo",
      activityItems: [
        {
          id: "assistant-late",
          kind: "message",
          source: "assistant",
          title: "Assistant",
          body: "hello, world",
          timestamp: 300,
        },
      ],
      meta: {
        jetbrains_status_source: "activity",
      },
    });

    expect(store.getSessions()[0]).toMatchObject({
      id: "jb-finished",
      status: "completed",
      updatedAt: 300,
      activityItems: [
        expect.objectContaining({
          kind: "system",
          meta: expect.objectContaining({ inferred: true }),
        }),
        expect.objectContaining({
          body: "hello, world",
        }),
        expect.objectContaining({
          body: "CodeBuddy request finished",
        }),
      ],
    });
  });

  it("does not let later Claude idle notifications downgrade a completed session", () => {
    const store = createSessionStore();

    store.applyEvent({
      sessionId: "claude-finished",
      tool: "claude",
      status: "completed",
      timestamp: 200,
      task: "completed",
      activityItems: [
        {
          id: "stop",
          kind: "system",
          source: "system",
          title: "Session ended",
          body: "Claude request finished",
          timestamp: 200,
          tone: "completed",
        },
      ],
    });
    store.applyEvent({
      sessionId: "claude-finished",
      tool: "claude",
      status: "idle",
      timestamp: 250,
      task: "session ended",
      meta: { hook_event_name: "Notification", notification_type: "idle_prompt" },
      activityItems: [
        {
          id: "idle",
          kind: "system",
          source: "system",
          title: "Session ended",
          body: "Claude session ended",
          timestamp: 250,
          tone: "idle",
        },
      ],
    });

    const session = store.getSession("claude-finished");
    expect(session?.status).toBe("completed");
    expect(session?.activityItems?.map((item) => item.id)).toEqual([
      expect.stringContaining(":outcome:"),
      "stop",
    ]);
  });

  it("uses event meta to produce richer activity descriptions", () => {
    const store = createSessionStore();

    store.applyEvent({
      type: "status_change",
      sessionId: "cb-1",
      tool: "codebuddy",
      status: "waiting",
      task: "CodeBuddy needs your permission to use Bash",
      timestamp: 10,
      meta: {
        hook_event_name: "Notification",
        notification_type: "permission_prompt",
        tool_name: "Bash",
      },
    });

    store.applyEvent({
      type: "status_change",
      sessionId: "cb-1",
      tool: "codebuddy",
      status: "running",
      task: "Bash",
      timestamp: 11,
      meta: {
        hook_event_name: "PreToolUse",
        tool_name: "Bash",
      },
    });

    expect(store.getSessions()[0].activityItems).toEqual([
      expect.objectContaining({
        kind: "tool",
        title: "Bash",
        toolName: "Bash",
        toolPhase: "call",
      }),
      expect.objectContaining({
        kind: "note",
        title: "Notification",
        tone: "waiting",
      }),
    ]);
  });

  it("backfills codex tool result names from the earlier call when function_call_output only has call_id", () => {
    const store = createSessionStore();

    store.applyEvent({
      type: "status_change",
      sessionId: "codex-tools",
      tool: "codex",
      status: "running",
      task: "shell",
      timestamp: 10,
      activityItems: [
        {
          id: "call-item",
          kind: "tool",
          source: "tool",
          title: "shell",
          body: "{\"command\":\"npm test\"}",
          timestamp: 10,
          toolName: "shell",
          toolPhase: "call",
          meta: {
            callId: "call_123",
          },
        },
      ],
      meta: {
        event_type: "response_item",
        item_type: "function_call",
      },
    });

    store.applyEvent({
      type: "status_change",
      sessionId: "codex-tools",
      tool: "codex",
      status: "running",
      task: "PASS npm test",
      timestamp: 11,
      activityItems: [
        {
          id: "result-item",
          kind: "tool",
          source: "tool",
          title: "Tool",
          body: "PASS npm test",
          timestamp: 11,
          toolName: "Tool",
          toolPhase: "result",
          meta: {
            callId: "call_123",
          },
        },
      ],
      meta: {
        event_type: "response_item",
        item_type: "function_call_output",
      },
    });

    expect(store.getSessions()[0].activityItems).toEqual([
      expect.objectContaining({
        kind: "tool",
        title: "shell",
        toolName: "shell",
        toolPhase: "result",
        body: "PASS npm test",
      }),
      expect.objectContaining({
        kind: "tool",
        title: "shell",
        toolName: "shell",
        toolPhase: "call",
        body: "{\"command\":\"npm test\"}",
      }),
    ]);
  });

  it("keeps codex user and agent messages distinguishable in activity lines", () => {
    const store = createSessionStore();

    store.applyEvent({
      type: "status_change",
      sessionId: "codex-roles",
      tool: "codex",
      status: "running",
      task: "请继续优化 UI",
      timestamp: 1,
      meta: {
        codex_event_type: "user_message",
      },
    });

    store.applyEvent({
      type: "status_change",
      sessionId: "codex-roles",
      tool: "codex",
      status: "completed",
      task: "我先把消息和工具块拆开。",
      timestamp: 2,
      meta: {
        codex_event_type: "task_complete",
      },
    });

    expect(store.getSessions()[0].activityItems).toEqual([
      expect.objectContaining({
        kind: "system",
        source: "system",
        body: "Auto-inferred: success",
      }),
      expect.objectContaining({
        kind: "message",
        source: "assistant",
        body: "我先把消息和工具块拆开。",
      }),
      expect.objectContaining({
        kind: "message",
        source: "user",
        body: "请继续优化 UI",
      }),
    ]);
  });

  it("surfaces unsupported cursor actions as visible degraded activities", () => {
    const store = createSessionStore();

    store.applyEvent({
      type: "status_change",
      sessionId: "cursor-unsupported",
      tool: "cursor",
      status: "waiting",
      task: "Unsupported Cursor action: text_input",
      timestamp: 20,
      meta: {
        hook_event_name: "Notification",
        unsupported_action_type: "text_input",
      },
      pendingAction: null,
    });

    expect(store.getSessions()[0].activityItems).toEqual([
      expect.objectContaining({
        kind: "system",
        body: "Unsupported Cursor action: text_input",
      }),
    ]);
  });

  it("does not persist sessions when status is not a known enum value", () => {
    const store = createSessionStore();

    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "bogus" as SessionStatus,
      timestamp: 1,
    });

    expect(store.getSessions()).toHaveLength(0);
  });

  it("expires completed history sessions after the dashboard retention window", () => {
    const store = createSessionStore();

    store.applyEvent({
      sessionId: "done-1",
      tool: "cursor",
      status: "completed",
      timestamp: 1,
    });
    store.applyEvent({
      sessionId: "live-1",
      tool: "cursor",
      status: "running",
      timestamp: 1 + COMPLETED_SESSION_RETENTION_MS,
    });

    expect(store.expireStaleSessions(1 + COMPLETED_SESSION_RETENTION_MS + 1)).toBe(true);
    expect(store.getSessions().map((session) => session.id)).toEqual(["live-1"]);
  });

  it("keeps error sessions longer than completed history before expiring them", () => {
    const store = createSessionStore();

    store.applyEvent({
      sessionId: "error-1",
      tool: "cursor",
      status: "error",
      timestamp: 100,
    });

    expect(store.expireStaleSessions(100 + COMPLETED_SESSION_RETENTION_MS + 1)).toBe(false);
    expect(store.getSessions().map((session) => session.id)).toEqual(["error-1"]);

    expect(store.expireStaleSessions(100 + ERROR_SESSION_RETENTION_MS + 1)).toBe(true);
    expect(store.getSessions()).toEqual([]);
  });

  it("expires stale waiting sessions after the active-session freshness window", () => {
    const store = createSessionStore();

    store.applyEvent({
      sessionId: "wait-1",
      tool: "cursor",
      status: "waiting",
      timestamp: 10,
    });

    expect(store.expireStaleSessions(10 + ACTIVE_SESSION_STALENESS_MS + 1)).toBe(true);
    expect(store.getSessions()).toEqual([]);
  });

  it("demotes stale running Claude sessions to offline before retention cleanup", () => {
    const store = createSessionStore();

    store.applyEvent({
      sessionId: "stale-running",
      tool: "claude",
      status: "running",
      timestamp: 10,
      task: "Working",
    });

    expect(store.demoteStaleActiveSessions(10 + ACTIVE_SESSION_IDLE_TIMEOUT_MS - 1)).toBe(false);
    expect(store.getSessions()[0]?.status).toBe("running");

    expect(store.demoteStaleActiveSessions(10 + ACTIVE_SESSION_IDLE_TIMEOUT_MS + 1)).toBe(true);
    expect(store.getSessions()[0]).toMatchObject({
      id: "stale-running",
      status: "offline",
      updatedAt: 10,
    });
  });

  it("trims history to the newest retained sessions without dropping current sessions", () => {
    const store = createSessionStore();

    for (let index = 0; index < 152; index += 1) {
      store.applyEvent({
        sessionId: `history-${index}`,
        tool: "codex",
        status: "completed",
        timestamp: 1_000 + index,
      });
    }

    store.applyEvent({
      sessionId: "live-1",
      tool: "cursor",
      status: "waiting",
      timestamp: 999_999,
    });

    expect(store.expireStaleSessions(999_999)).toBe(true);

    const ids = store.getSessions().map((session) => session.id);
    expect(ids).toContain("live-1");
    expect(ids).toContain("history-151");
    expect(ids).toContain("history-2");
    expect(ids).not.toContain("history-1");
    expect(ids).not.toContain("history-0");
    expect(ids).toHaveLength(151);
  });

  it("clears retained history sessions without removing running or waiting sessions", () => {
    const store = createSessionStore();

    store.applyEvent({
      sessionId: "running-1",
      tool: "cursor",
      status: "running",
      timestamp: 100,
    });
    store.applyEvent({
      sessionId: "waiting-1",
      tool: "claude",
      status: "waiting",
      timestamp: 110,
    });
    store.applyEvent({
      sessionId: "completed-1",
      tool: "codex",
      status: "completed",
      timestamp: 120,
    });
    store.applyEvent({
      sessionId: "idle-1",
      tool: "codebuddy",
      status: "idle",
      timestamp: 130,
    });
    store.applyEvent({
      sessionId: "error-1",
      tool: "cursor",
      status: "error",
      timestamp: 140,
    });

    expect(store.clearHistorySessions()).toBe(true);
    expect(store.getSessions().map((session) => session.id)).toEqual(["waiting-1", "running-1"]);
  });

  it("stores pendingAction from status_change envelope as pendingActions", () => {
    const store = createSessionStore();
    const pendingAction = {
      id: "a1",
      type: "approval" as const,
      title: "Continue?",
      options: ["Yes", "No"],
    };

    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "waiting",
      timestamp: 1,
      pendingAction,
    });

    expect(store.getSessions()[0]).toMatchObject({
      id: "s1",
      pendingActions: [pendingAction],
    });
    expect(store.getSessions()[0]).not.toHaveProperty("responseTarget");
  });

  it("stores externalApproval on session records", () => {
    const store = createSessionStore();

    store.applyEvent({
      sessionId: "s-external",
      tool: "claude",
      status: "waiting",
      timestamp: 10,
      externalApproval: {
        kind: "approval_required",
        title: "Claude permission required",
        message: "Approve in Terminal",
        sourceTool: "claude",
        updatedAt: 10,
      },
    });

    expect(store.getSessions()[0].externalApproval).toEqual(
      expect.objectContaining({
        title: "Claude permission required",
        sourceTool: "claude",
      }),
    );
  });

  it("clears externalApproval when a later event sends null", () => {
    const store = createSessionStore();

    store.applyEvent({
      sessionId: "s-external",
      tool: "claude",
      status: "waiting",
      timestamp: 10,
      externalApproval: {
        kind: "approval_required",
        title: "Claude permission required",
        message: "Approve in Terminal",
        sourceTool: "claude",
        updatedAt: 10,
      },
    });
    store.applyEvent({
      sessionId: "s-external",
      tool: "claude",
      status: "running",
      timestamp: 11,
      externalApproval: null,
    });

    expect(store.getSessions()[0]).not.toHaveProperty("externalApproval");
  });

  it("clears externalApproval when a later non-waiting event omits externalApproval", () => {
    const store = createSessionStore();

    store.applyEvent({
      sessionId: "s-external",
      tool: "claude",
      status: "waiting",
      timestamp: 10,
      externalApproval: {
        kind: "approval_required",
        title: "Claude permission required",
        message: "Approve in Terminal",
        sourceTool: "claude",
        updatedAt: 10,
      },
    });
    store.applyEvent({
      sessionId: "s-external",
      tool: "claude",
      status: "running",
      timestamp: 11,
    });

    expect(store.getSessions()[0]).not.toHaveProperty("externalApproval");
  });

  it("clears externalApproval when a later tool-progress event omits externalApproval", () => {
    const store = createSessionStore();

    store.applyEvent({
      sessionId: "s-external",
      tool: "claude",
      status: "waiting",
      timestamp: 10,
      externalApproval: {
        kind: "approval_required",
        title: "Claude permission required",
        message: "Approve in Terminal",
        sourceTool: "claude",
        updatedAt: 10,
      },
    });
    store.applyEvent({
      sessionId: "s-external",
      tool: "claude",
      status: "waiting",
      task: "Bash",
      timestamp: 11,
      meta: {
        hook_event_name: "PostToolUse",
        tool_name: "Bash",
      },
      activityItems: [
        {
          id: "claude:11:tool-result",
          kind: "tool",
          source: "tool",
          title: "Bash",
          body: "done",
          timestamp: 11,
          toolName: "Bash",
          toolPhase: "result",
        },
      ],
    });

    expect(store.getSessions()[0]).not.toHaveProperty("externalApproval");
  });

  it("accumulates two different actionIds on the same session in pendingActions", () => {
    const store = createSessionStore();
    const a1 = {
      id: "a1",
      type: "approval" as const,
      title: "First",
      options: ["OK"],
    };
    const a2 = {
      id: "a2",
      type: "single_choice" as const,
      title: "Second",
      options: ["X", "Y"],
    };
    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "waiting",
      timestamp: 1,
      pendingAction: a1,
    });
    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "waiting",
      timestamp: 2,
      pendingAction: a2,
    });
    const rec = store.getSessions()[0];
    expect(rec.pendingActions).toHaveLength(2);
    expect(rec.pendingActions).toEqual(expect.arrayContaining([a1, a2]));
  });

  it("keeps pendingActions unchanged when a later event omits pendingAction", () => {
    const store = createSessionStore();
    const a1 = {
      id: "a1",
      type: "approval" as const,
      title: "First",
      options: ["OK"],
    };
    const a2 = {
      id: "a2",
      type: "single_choice" as const,
      title: "Second",
      options: ["X"],
    };
    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "waiting",
      timestamp: 1,
      pendingAction: a1,
    });
    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "waiting",
      timestamp: 2,
      pendingAction: a2,
    });
    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "running",
      task: "still going",
      timestamp: 3,
    });
    const rec = store.getSessions()[0];
    expect(rec.status).toBe("running");
    expect(rec.task).toBe("still going");
    expect(rec.updatedAt).toBe(3);
    expect(rec.pendingActions).toHaveLength(2);
    expect(rec.pendingActions).toEqual(expect.arrayContaining([a1, a2]));
  });

  it("upserts same actionId and replaces action fields; retains responseTarget when follow-up omits it", () => {
    const store = createSessionStore();
    const t1 = { mode: "socket" as const, socketPath: "/a.sock" };
    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "waiting",
      timestamp: 1,
      pendingAction: { id: "x", type: "approval", title: "Old", options: ["Allow", "Deny"] },
      responseTarget: t1,
    });
    const updated = {
      id: "x",
      type: "approval" as const,
      title: "NewTitle",
      options: ["Allow", "Deny"],
    };
    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "waiting",
      timestamp: 2,
      pendingAction: updated,
    });
    expect(store.getSessions()[0].pendingActions).toEqual([updated]);
    expect(store.preparePendingActionResponse("s1", "x", "Allow")).toMatchObject({
      responseTarget: t1,
    });
  });

  it("upserts same actionId and overwrites responseTarget when follow-up includes responseTarget", () => {
    const store = createSessionStore();
    const t1 = { mode: "socket" as const, socketPath: "/old.sock" };
    const t2 = { mode: "socket" as const, socketPath: "/new.sock" };
    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "waiting",
      timestamp: 1,
      pendingAction: { id: "x", type: "approval", title: "T", options: ["Allow", "Deny"] },
      responseTarget: t1,
    });
    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "waiting",
      timestamp: 2,
      pendingAction: { id: "x", type: "approval", title: "T", options: ["Allow", "Deny"] },
      responseTarget: t2,
    });
    expect(store.preparePendingActionResponse("s1", "x", "Allow")).toMatchObject({
      responseTarget: t2,
    });
  });

  it("preparePendingActionResponse returns line and responseTarget for matching action", () => {
    const store = createSessionStore();
    const target = { mode: "socket" as const, socketPath: "/tmp/x.sock", timeoutMs: 500 };
    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "waiting",
      timestamp: 1,
      pendingAction: {
        id: "act-x",
        type: "approval",
        title: "T",
        options: ["Allow", "Deny"],
      },
      responseTarget: target,
    });
    const prep = store.preparePendingActionResponse("s1", "act-x", "Allow");
    expect(prep).toEqual({
      line: JSON.stringify({
        type: "action_response",
        sessionId: "s1",
        actionId: "act-x",
        response: { kind: "approval", decision: "allow" },
      }),
      responseTarget: target,
    });
    expect(store.getSessions()[0].pendingActions).toHaveLength(1);
  });

  it("rejects approval responses outside the allowed decision set", () => {
    const store = createSessionStore();
    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "waiting",
      timestamp: 1,
      pendingAction: {
        id: "act-x",
        type: "approval",
        title: "T",
        options: ["Allow", "Deny"],
      },
    });

    expect(() => store.preparePendingActionResponse("s1", "act-x", "Later")).toThrow(
      "invalid approval option",
    );
    expect(store.getSessions()[0].pendingActions).toHaveLength(1);
  });

  it("completePendingActionResponse removes only the given actionId", () => {
    const store = createSessionStore();
    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "waiting",
      timestamp: 1,
      pendingAction: {
        id: "keep-me",
        type: "approval",
        title: "K",
        options: ["OK"],
      },
    });
    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "waiting",
      timestamp: 2,
      pendingAction: {
        id: "remove-me",
        type: "approval",
        title: "R",
        options: ["OK"],
      },
    });
    store.completePendingActionResponse("s1", "remove-me");
    const rec = store.getSessions()[0];
    expect(rec.pendingActions).toEqual([
      expect.objectContaining({ id: "keep-me" }),
    ]);
    expect(rec.activities?.[0]).toBe("Closed action remove-me (consumed_local)");
    expect(store.isPendingActionClosed("s1", "remove-me")).toBe(true);
    expect(store.preparePendingActionResponse("s1", "remove-me", "OK")).toBeNull();
  });

  it("clears all pending when envelope sends pendingAction null", () => {
    const store = createSessionStore();
    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "waiting",
      timestamp: 1,
      pendingAction: {
        id: "a1",
        type: "approval",
        title: "T",
        options: ["OK"],
      },
    });
    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "waiting",
      timestamp: 2,
      pendingAction: {
        id: "a2",
        type: "approval",
        title: "T2",
        options: ["OK"],
      },
    });
    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "running",
      timestamp: 3,
      pendingAction: null,
    });
    expect(store.getSessions()[0].pendingActions).toBeUndefined();
    expect(store.isPendingActionClosed("s1", "a1")).toBe(true);
    expect(store.isPendingActionClosed("s1", "a2")).toBe(true);
  });

  it("respondToPendingAction clears pending and returns action_response JSON", () => {
    const store = createSessionStore();
    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "waiting",
      timestamp: 1,
      pendingAction: {
        id: "act-1",
        type: "single_choice",
        title: "Pick",
        options: ["A", "B"],
      },
    });

    const line = store.respondToPendingAction("s1", "act-1", "A");
    expect(line).toBe(
      JSON.stringify({
        type: "action_response",
        sessionId: "s1",
        actionId: "act-1",
        response: { kind: "option", value: "A" },
      }),
    );
    expect(store.getSessions()[0].pendingActions).toBeUndefined();
  });

  it("clears stale pending when raw hook sends invalid pendingAction (hookIngress + store)", () => {
    const store = createSessionStore();
    store.applyEvent({
      sessionId: "c3",
      tool: "cursor",
      status: "waiting",
      timestamp: 1,
      pendingAction: {
        id: "old",
        type: "approval",
        title: "Old",
        options: ["OK"],
      },
    });
    const ev = lineToSessionEvent(
      JSON.stringify({
        hook_event_name: "StatusChange",
        session_id: "c3",
        status: "running",
        pendingAction: { id: "bad", type: "nope", title: "t", options: [] },
      }),
    );
    expect(ev?.pendingAction).toBeNull();
    expect(ev).not.toBeNull();
    store.applyEvent(ev!);
    expect(store.getSessions()[0].pendingActions).toBeUndefined();
    expect(store.getSessions()[0].status).toBe("running");
  });

  it("respondToPendingAction refreshes updatedAt on success", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1000);
      const store = createSessionStore();
      store.applyEvent({
        sessionId: "s1",
        tool: "cursor",
        status: "waiting",
        timestamp: 1000,
        pendingAction: {
          id: "act-1",
          type: "approval",
          title: "T",
          options: ["Allow", "Deny"],
        },
      });
      vi.setSystemTime(5000);
      store.respondToPendingAction("s1", "act-1", "Allow");
      expect(store.getSessions()[0].updatedAt).toBe(5000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("closePendingAction removes only the matching action", () => {
    const store = createSessionStore();
    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "waiting",
      timestamp: 1,
      pendingAction: {
        id: "a1",
        type: "approval",
        title: "First",
        options: ["OK"],
      },
    });
    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "waiting",
      timestamp: 2,
      pendingAction: {
        id: "a2",
        type: "approval",
        title: "Second",
        options: ["OK"],
      },
    });
    store.closePendingAction("s1", "a1", "cancelled");
    const rec = store.getSessions()[0];
    expect(rec.pendingActions).toEqual([expect.objectContaining({ id: "a2" })]);
    expect(rec.activities?.[0]).toBe("Closed action a1 (cancelled)");
    expect(store.isPendingActionClosed("s1", "a1")).toBe(true);
    expect(store.isPendingActionClosed("s1", "a2")).toBe(false);
  });

  it("pendingClosed on an event removes only that action when pendingAction is omitted", () => {
    const store = createSessionStore();
    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "waiting",
      timestamp: 1,
      pendingAction: {
        id: "a1",
        type: "approval",
        title: "First",
        options: ["OK"],
      },
    });
    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "waiting",
      timestamp: 2,
      pendingAction: {
        id: "a2",
        type: "approval",
        title: "Second",
        options: ["OK"],
      },
    });
    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "waiting",
      timestamp: 3,
      pendingClosed: { actionId: "a1", reason: "consumed_remote" },
    });
    const rec = store.getSessions()[0];
    expect(rec.pendingActions).toHaveLength(1);
    expect(rec.pendingActions).toEqual([expect.objectContaining({ id: "a2" })]);
    expect(store.isPendingActionClosed("s1", "a1")).toBe(true);
  });

  it("records pendingClosed even when the action is not currently pending", () => {
    const store = createSessionStore();
    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "waiting",
      timestamp: 1,
      pendingAction: {
        id: "a1",
        type: "approval",
        title: "First",
        options: ["OK"],
      },
    });
    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "running",
      timestamp: 2,
      pendingClosed: { actionId: "missing-action", reason: "consumed_remote" },
    });
    expect(store.isPendingActionClosed("s1", "missing-action")).toBe(true);
    expect(store.getSessions()[0].pendingActions).toEqual([
      expect.objectContaining({ id: "a1" }),
    ]);
  });

  it("expireStalePendingActions removes expired pendings and marks them closed", () => {
    const store = createSessionStore();
    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "waiting",
      timestamp: 1_000,
      pendingAction: {
        id: "stale",
        type: "approval",
        title: "Old",
        options: ["OK"],
      },
      pendingLifetimeMs: 100,
    });
    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "waiting",
      timestamp: 1_000,
      pendingAction: {
        id: "fresh",
        type: "approval",
        title: "New",
        options: ["OK"],
      },
      pendingLifetimeMs: 10_000,
    });
    expect(store.expireStalePendingActions(1_500)).toBe(true);
    const rec = store.getSessions()[0];
    expect(rec.pendingActions?.map((a) => a.id)).toEqual(["fresh"]);
    expect(rec.activities?.[0]).toBe("Closed action stale (expired)");
    expect(store.isPendingActionClosed("s1", "stale")).toBe(true);
    expect(store.isPendingActionClosed("s1", "fresh")).toBe(false);
    expect(store.preparePendingActionResponse("s1", "stale", "OK")).toBeNull();
  });

  it("expireStalePendingActions returns false when nothing expires", () => {
    const store = createSessionStore();
    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "waiting",
      timestamp: 1_000,
      pendingAction: {
        id: "fresh",
        type: "approval",
        title: "New",
        options: ["OK"],
      },
      pendingLifetimeMs: 10_000,
    });

    expect(store.expireStalePendingActions(1_500)).toBe(false);
    expect(store.getSessions()[0].pendingActions?.map((a) => a.id)).toEqual(["fresh"]);
  });

  it("ignores responseTarget.timeoutMs for pending expiry (decoupled from socket write timeout)", () => {
    const store = createSessionStore();
    store.applyEvent({
      sessionId: "s1",
      tool: "claude",
      status: "waiting",
      timestamp: 1_000,
      pendingAction: {
        id: "a1",
        type: "approval",
        title: "approve?",
        options: ["Allow", "Deny"],
      },
      // socket write timeout is short (10s) but that must NOT drive pending
      // lifetime — pending should live the default DEFAULT_PENDING_LIFECYCLE_TIMEOUT_MS
      // (2min) when pendingLifetimeMs is not explicitly supplied.
      responseTarget: { mode: "socket", socketPath: "/a.sock", timeoutMs: 10_000 },
    });
    // 15s later — would have expired under the old bug, should NOT expire now.
    expect(store.expireStalePendingActions(16_000)).toBe(false);
    expect(store.getSessions()[0].pendingActions?.map((a) => a.id)).toEqual(["a1"]);
  });

  it("preparePendingActionResponse returns null after closePendingAction (duplicate prep)", () => {
    const store = createSessionStore();
    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "waiting",
      timestamp: 1,
      pendingAction: {
        id: "x",
        type: "approval",
        title: "T",
        options: ["Allow", "Deny"],
      },
    });
    expect(store.preparePendingActionResponse("s1", "x", "Allow")).not.toBeNull();
    store.closePendingAction("s1", "x", "cancelled");
    expect(store.preparePendingActionResponse("s1", "x", "Allow")).toBeNull();
  });

  it("re-upsert after close clears closed ledger and allows prepare again", () => {
    const store = createSessionStore();
    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "waiting",
      timestamp: 1,
      pendingAction: {
        id: "x",
        type: "approval",
        title: "T",
        options: ["Allow", "Deny"],
      },
    });
    store.closePendingAction("s1", "x", "cancelled");
    expect(store.isPendingActionClosed("s1", "x")).toBe(true);
    store.applyEvent({
      sessionId: "s1",
      tool: "cursor",
      status: "waiting",
      timestamp: 2,
      pendingAction: {
        id: "x",
        type: "approval",
        title: "Again",
        options: ["Allow", "Deny"],
      },
    });
    expect(store.isPendingActionClosed("s1", "x")).toBe(false);
    expect(store.preparePendingActionResponse("s1", "x", "Allow")).not.toBeNull();
  });

  describe("onStatusChange callback", () => {
    it("fires when session status changes", () => {
      const onChange = vi.fn();
      const store = createSessionStore({ onStatusChange: onChange });

      store.applyEvent({
        sessionId: "s1",
        tool: "cursor",
        status: "running",
        title: "Fix bug",
        timestamp: 1,
      });

      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith(
        expect.objectContaining({
          sessionId: "s1",
          tool: "cursor",
          prevStatus: undefined,
          nextStatus: "running",
        }),
      );
    });

    it("does not fire when status stays the same", () => {
      const onChange = vi.fn();
      const store = createSessionStore({ onStatusChange: onChange });

      store.applyEvent({
        sessionId: "s1",
        tool: "cursor",
        status: "running",
        timestamp: 1,
      });
      onChange.mockClear();

      store.applyEvent({
        sessionId: "s1",
        tool: "cursor",
        status: "running",
        timestamp: 2,
      });

      expect(onChange).not.toHaveBeenCalled();
    });

    it("does not complete an active session from a pending action close event", () => {
      const onChange = vi.fn();
      const store = createSessionStore({ onStatusChange: onChange });

      store.applyEvent({
        sessionId: "s1",
        tool: "cursor",
        status: "running",
        timestamp: 1,
      });
      onChange.mockClear();

      store.applyEvent({
        sessionId: "s1",
        tool: "cursor",
        status: "completed",
        timestamp: 2,
        pendingClosed: { actionId: "act-1", reason: "consumed_remote" },
      });

      expect(store.getSession("s1")!.status).toBe("running");
      expect(onChange).not.toHaveBeenCalled();
    });

    it("does not complete an active session from a tool result event", () => {
      const onChange = vi.fn();
      const store = createSessionStore({ onStatusChange: onChange });

      store.applyEvent({
        sessionId: "s1",
        tool: "codex",
        status: "running",
        timestamp: 1,
      });
      onChange.mockClear();

      store.applyEvent({
        sessionId: "s1",
        tool: "codex",
        status: "completed",
        timestamp: 2,
        activityItems: [
          {
            id: "tool-1",
            kind: "tool",
            source: "tool",
            title: "exec_command",
            body: "PASS",
            timestamp: 2,
            toolName: "exec_command",
            toolPhase: "result",
          },
        ],
      });

      expect(store.getSession("s1")!.status).toBe("running");
      expect(store.getSession("s1")!.activityItems).toEqual([
        expect.objectContaining({ kind: "tool", body: "PASS" }),
        expect.objectContaining({ body: "Running" }),
      ]);
      expect(onChange).not.toHaveBeenCalled();
    });

    it("does not complete a Codex parent session from a subexecution completion", () => {
      const onChange = vi.fn();
      const store = createSessionStore({ onStatusChange: onChange });

      store.applyEvent({
        sessionId: "codex-user",
        tool: "codex",
        status: "running",
        timestamp: 100,
        meta: {
          cwd: "/tmp/codepal",
          codex_thread_source: "user",
        },
      });
      onChange.mockClear();

      store.applyEvent({
        sessionId: "codex-subagent",
        tool: "codex",
        status: "completed",
        task: "subagent done",
        timestamp: 110,
        meta: {
          cwd: "/tmp/codepal",
          codex_thread_source: "subagent",
          codex_subagent_kind: "guardian",
          source: "subagent:guardian",
        },
        activityItems: [
          {
            id: "subagent-result",
            kind: "tool",
            source: "tool",
            title: "guardian",
            body: "subagent done",
            timestamp: 110,
            toolName: "guardian",
            toolPhase: "result",
          },
        ],
      });

      expect(store.getSessions()).toHaveLength(1);
      expect(store.getSession("codex-user")!.status).toBe("running");
      expect(store.getSession("codex-user")!.activityItems).toEqual([
        expect.objectContaining({ body: "subagent done" }),
        expect.objectContaining({ body: "Running" }),
      ]);
      expect(onChange).not.toHaveBeenCalled();
    });

    it("includes lastUserMessage from activity items", () => {
      const onChange = vi.fn();
      const store = createSessionStore({ onStatusChange: onChange });

      store.applyEvent({
        sessionId: "s1",
        tool: "cursor",
        status: "running",
        timestamp: 1,
        activityItems: [
          {
            id: "u1",
            kind: "message",
            source: "user",
            title: "User",
            body: "帮我修登录页面",
            timestamp: 1,
          },
        ],
      });
      onChange.mockClear();

      store.applyEvent({
        sessionId: "s1",
        tool: "cursor",
        status: "completed",
        timestamp: 2,
      });

      expect(onChange).toHaveBeenCalledWith(
        expect.objectContaining({
          prevStatus: "running",
          nextStatus: "completed",
          lastUserMessage: "帮我修登录页面",
        }),
      );
    });

    it("includes project attribution", () => {
      const onChange = vi.fn();
      const store = createSessionStore({ onStatusChange: onChange });

      store.applyEvent({
        sessionId: "s1",
        tool: "codex",
        status: "running",
        timestamp: 1,
        projectPath: "/repo/CodePal",
        projectName: "CodePal",
      });
      onChange.mockClear();

      store.applyEvent({
        sessionId: "s1",
        tool: "codex",
        status: "completed",
        timestamp: 2,
      });

      expect(onChange).toHaveBeenCalledWith(
        expect.objectContaining({
          prevStatus: "running",
          nextStatus: "completed",
          projectPath: "/repo/CodePal",
          projectName: "CodePal",
        }),
      );
    });
  });

  describe("seedFromHistory", () => {
    it("restores a completed session from history", () => {
      const store = createSessionStore();
      store.seedFromHistory({
        id: "s1",
        tool: "cursor",
        status: "completed",
        title: "Fix bug",
        latestTask: "debug task",
        model: "gpt-5.5",
        updatedAt: Date.now() - 60_000,
        lastUserMessageAt: Date.now() - 120_000,
      });

      const session = store.getSession("s1");
      expect(session).not.toBeNull();
      expect(session!.status).toBe("completed");
      expect(session!.title).toBe("Fix bug");
      expect(session!.task).toBe("debug task");
      expect(session!.model).toBe("gpt-5.5");
      expect(session!.modelSource).toBe("history");
    });

    it("restores Claude running history as offline until fresh activity arrives", () => {
      const store = createSessionStore();
      store.seedFromHistory({
        id: "s1",
        tool: "claude",
        status: "running",
        title: "Active task",
        latestTask: null,
        updatedAt: Date.now(),
        lastUserMessageAt: null,
      });

      expect(store.getSession("s1")!.status).toBe("offline");
    });

    it("normalizes waiting status to idle on restore", () => {
      const store = createSessionStore();
      store.seedFromHistory({
        id: "s1",
        tool: "cursor",
        status: "waiting",
        title: null,
        latestTask: null,
        updatedAt: Date.now(),
        lastUserMessageAt: null,
      });

      expect(store.getSession("s1")!.status).toBe("idle");
    });

    it("does not overwrite an existing session from a live event", () => {
      const store = createSessionStore();
      store.applyEvent({
        sessionId: "s1",
        tool: "cursor",
        status: "running",
        title: "Live title",
        timestamp: Date.now(),
      });

      store.seedFromHistory({
        id: "s1",
        tool: "cursor",
        status: "completed",
        title: "Old title",
        latestTask: null,
        updatedAt: Date.now() - 60_000,
        lastUserMessageAt: null,
      });

      expect(store.getSession("s1")!.title).toBe("Live title");
      expect(store.getSession("s1")!.status).toBe("running");
    });
  });

  describe("onPendingActionCreated", () => {
    it("fires when pendingCount goes from 0 to 1", () => {
      const onPendingActionCreated = vi.fn();
      const store = createSessionStore({ onPendingActionCreated });
      store.applyEvent({
        type: "status_change",
        sessionId: "s1",
        tool: "cursor",
        status: "waiting",
        timestamp: 1,
        pendingAction: { id: "act-1", type: "approval", title: "Run?", options: ["Allow", "Deny"] },
      });
      expect(onPendingActionCreated).toHaveBeenCalledTimes(1);
      expect(onPendingActionCreated).toHaveBeenCalledWith(
        expect.objectContaining({ sessionId: "s1", tool: "cursor", pendingCount: 1 }),
      );
    });

    it("includes project attribution", () => {
      const onPendingActionCreated = vi.fn();
      const store = createSessionStore({ onPendingActionCreated });
      store.applyEvent({
        type: "status_change",
        sessionId: "s1",
        tool: "cursor",
        status: "waiting",
        timestamp: 1,
        projectPath: "/repo/CodePal",
        projectName: "CodePal",
        pendingAction: { id: "act-1", type: "approval", title: "Run?", options: ["Allow", "Deny"] },
      });
      expect(onPendingActionCreated).toHaveBeenCalledWith(
        expect.objectContaining({
          sessionId: "s1",
          projectPath: "/repo/CodePal",
          projectName: "CodePal",
        }),
      );
    });

    it("does not fire when a second pending action is added to non-zero count", () => {
      const onPendingActionCreated = vi.fn();
      const store = createSessionStore({ onPendingActionCreated });
      store.applyEvent({
        type: "status_change",
        sessionId: "s1",
        tool: "cursor",
        status: "waiting",
        timestamp: 1,
        pendingAction: { id: "act-1", type: "approval", title: "First", options: ["Allow", "Deny"] },
      });
      store.applyEvent({
        type: "status_change",
        sessionId: "s1",
        tool: "cursor",
        status: "waiting",
        timestamp: 2,
        pendingAction: { id: "act-2", type: "approval", title: "Second", options: ["Allow", "Deny"] },
      });
      expect(onPendingActionCreated).toHaveBeenCalledTimes(1);
    });

    it("fires again when new pending action arrives after all previous were closed", () => {
      const onPendingActionCreated = vi.fn();
      const store = createSessionStore({ onPendingActionCreated });
      store.applyEvent({
        type: "status_change",
        sessionId: "s1",
        tool: "cursor",
        status: "waiting",
        timestamp: 1,
        pendingAction: { id: "act-1", type: "approval", title: "First", options: ["Allow", "Deny"] },
      });
      store.applyEvent({
        type: "status_change",
        sessionId: "s1",
        tool: "cursor",
        status: "waiting",
        timestamp: 2,
        pendingClosed: { actionId: "act-1", reason: "consumed_remote" },
      });
      store.applyEvent({
        type: "status_change",
        sessionId: "s1",
        tool: "cursor",
        status: "waiting",
        timestamp: 3,
        pendingAction: { id: "act-2", type: "approval", title: "Second", options: ["Allow", "Deny"] },
      });
      expect(onPendingActionCreated).toHaveBeenCalledTimes(2);
    });

    it("does not fire when no pendingAction in event", () => {
      const onPendingActionCreated = vi.fn();
      const store = createSessionStore({ onPendingActionCreated });
      store.applyEvent({
        type: "status_change",
        sessionId: "s1",
        tool: "cursor",
        status: "running",
        timestamp: 1,
      });
      expect(onPendingActionCreated).not.toHaveBeenCalled();
    });
  });

  describe("terminalContext", () => {
    it("captures meta.terminal on the first event and exposes it on SessionRecord", () => {
      const store = createSessionStore();
      store.applyEvent({
        type: "status_change",
        sessionId: "t-1",
        tool: "claude",
        status: "running",
        timestamp: 1,
        meta: {
          hook_event_name: "SessionStart",
          terminal: {
            app: "iTerm.app",
            tty: "/dev/ttys002",
            terminalSessionId: "w0t0p0:DEADBEEF",
          },
        },
      });
      expect(store.getSession("t-1")?.terminalContext).toEqual({
        app: "iTerm.app",
        tty: "/dev/ttys002",
        terminalSessionId: "w0t0p0:DEADBEEF",
      });
    });

    it("merges subsequent terminal snapshots field-by-field without clobbering with missing values", () => {
      const store = createSessionStore();
      store.applyEvent({
        type: "status_change",
        sessionId: "t-2",
        tool: "claude",
        status: "running",
        timestamp: 1,
        meta: {
          terminal: {
            app: "iTerm.app",
            tty: "/dev/ttys002",
            tmuxPane: "%7",
            tmuxSocket: "/private/tmp/tmux-501/default",
          },
        },
      });
      store.applyEvent({
        type: "status_change",
        sessionId: "t-2",
        tool: "claude",
        status: "running",
        timestamp: 2,
        meta: {
          terminal: { app: "iTerm.app", tty: "/dev/ttys002" },
        },
      });
      expect(store.getSession("t-2")?.terminalContext).toEqual({
        app: "iTerm.app",
        tty: "/dev/ttys002",
        tmuxPane: "%7",
        tmuxSocket: "/private/tmp/tmux-501/default",
      });
    });

    it("ignores malformed meta.terminal payloads", () => {
      const store = createSessionStore();
      store.applyEvent({
        type: "status_change",
        sessionId: "t-3",
        tool: "claude",
        status: "running",
        timestamp: 1,
        meta: { terminal: { app: 42 } as unknown as Record<string, unknown> },
      });
      expect(store.getSession("t-3")?.terminalContext).toBeUndefined();
    });
  });

  describe("addActionLogEntry", () => {
    it("appends action log entries to session", () => {
      const store = createSessionStore();
      store.applyEvent({
        sessionId: "al-1",
        tool: "claude",
        status: "running",
        timestamp: 1,
      });

      store.addActionLogEntry("al-1", {
        action: "jump",
        timestamp: 100,
        ok: true,
      });
      store.addActionLogEntry("al-1", {
        action: "sendMessage",
        timestamp: 200,
        ok: false,
        error: "no channel",
      });

      const session = store.getSession("al-1");
      expect(session?.actionLog).toHaveLength(2);
      expect(session?.actionLog?.[0].action).toBe("jump");
      expect(session?.actionLog?.[0].ok).toBe(true);
      expect(session?.actionLog?.[1].action).toBe("sendMessage");
      expect(session?.actionLog?.[1].ok).toBe(false);
    });

    it("returns false for unknown session", () => {
      const store = createSessionStore();
      const ok = store.addActionLogEntry("missing", {
        action: "jump",
        timestamp: 100,
        ok: true,
      });
      expect(ok).toBe(false);
    });

    it("preserves existing action log entries", () => {
      const store = createSessionStore();
      store.applyEvent({
        sessionId: "al-2",
        tool: "claude",
        status: "running",
        timestamp: 1,
      });

      store.addActionLogEntry("al-2", {
        action: "jump",
        timestamp: 100,
        ok: true,
      });
      store.addActionLogEntry("al-2", {
        action: "openRepo",
        timestamp: 200,
        ok: true,
      });

      const session = store.getSession("al-2");
      expect(session?.actionLog).toHaveLength(2);
    });
  });
});
