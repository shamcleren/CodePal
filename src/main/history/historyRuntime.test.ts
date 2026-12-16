import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HistoryDiagnostics, SessionHistoryPageRequest } from "../../shared/historyTypes";
import type { SessionRecord } from "../../shared/sessionTypes";
import type { SessionEvent } from "../session/sessionStore";
import {
  applyHistorySettingsAtRuntime,
  createDeferredHistoryWriter,
  createAppHistoryStore,
  registerHistoryIpcHandlers,
  queueAcceptedSessionEventWrite,
} from "./historyRuntime";

describe("historyRuntime", () => {
  let tmpDir: string | null = null;

  afterEach(() => {
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      tmpDir = null;
    }
  });

  it("creates the app history store inside the userData directory", () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "codepal-history-runtime-"));

    const store = createAppHistoryStore({ userDataPath: tmpDir, now: () => 1_000 });
    const diagnostics = store.getDiagnostics();

    expect(diagnostics.dbPath).toBe(path.join(tmpDir, "history.sqlite"));
    expect(fs.existsSync(diagnostics.dbPath)).toBe(true);

    store.close();
  });

  it("applies current history settings to runtime cleanup", () => {
    const historyStore = {
      runCleanup: vi.fn(),
    };

    applyHistorySettingsAtRuntime(historyStore, {
      history: {
        persistenceEnabled: false,
        detailRetention: "90d",
        analyticsRetention: "forever",
      },
    });

    expect(historyStore.runCleanup).toHaveBeenCalledWith({
      detailRetention: "90d",
      analyticsRetention: "forever",
    });
  });

  it("writes accepted session events from the event payload before any session summary fallback", async () => {
    const historyStore = {
      writeSessionEvent: vi.fn(),
    };
    const event: SessionEvent = {
      sessionId: "session-1",
      tool: "codex",
      status: "running",
      title: "Agent Session",
      task: "Answer the user",
      timestamp: 123,
      activityItems: [
        {
          id: "item-1",
          kind: "message",
          source: "assistant",
          title: "Assistant",
          body: "Working on it",
          timestamp: 123,
        },
        {
          id: "item-2",
          kind: "tool",
          source: "tool",
          title: "Read",
          body: "Used the full event payload",
          timestamp: 124,
        },
      ],
    };
    const session: SessionRecord = {
      id: "session-1",
      tool: "codex",
      status: "running",
      title: "Agent Session",
      task: "Answer the user",
      model: "gpt-5.5",
      updatedAt: 123,
      lastUserMessageAt: 120,
      activityItems: [
        {
          id: "item-1",
          kind: "message",
          source: "assistant",
          title: "Assistant",
          body: "Truncated session summary",
          timestamp: 123,
        },
      ],
      pendingActions: [{ id: "pending-1", type: "approval", title: "Approve", options: ["allow"] }],
    };
    const writer = createDeferredHistoryWriter({ historyStore });

    queueAcceptedSessionEventWrite({
      historyWriter: writer,
      event,
      session,
      persistenceEnabled: true,
    });

    writer.close();

    expect(historyStore.writeSessionEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        session: expect.objectContaining({
          id: "session-1",
          hasPendingActions: true,
          lastUserMessageAt: 120,
          model: "gpt-5.5",
        }),
        activityItems: event.activityItems,
      }),
    );
  });

  it("flushes deferred writes before shutdown closes the history store", () => {
    let scheduledFlush: (() => void) | null = null;
    const historyStore = {
      writeSessionEvent: vi.fn(),
    };
    const writer = createDeferredHistoryWriter({
      historyStore,
      scheduleFlush: (flush) => {
        scheduledFlush = flush;
        return "token";
      },
      cancelFlush: () => {
        scheduledFlush = null;
      },
    });

    queueAcceptedSessionEventWrite({
      historyWriter: writer,
      persistenceEnabled: true,
      event: {
        sessionId: "session-1",
        tool: "codex",
        status: "running",
        timestamp: 123,
        activityItems: [
          {
            id: "item-1",
            kind: "message",
            source: "assistant",
            title: "Assistant",
            body: "Pending write",
            timestamp: 123,
          },
        ],
      },
    });

    expect(historyStore.writeSessionEvent).not.toHaveBeenCalled();
    expect(scheduledFlush).toBeTypeOf("function");

    writer.close();

    expect(historyStore.writeSessionEvent).toHaveBeenCalledTimes(1);
    expect(scheduledFlush).toBeNull();
  });

  it("registers history IPC handlers with settings-backed diagnostics", async () => {
    const handlers = new Map<string, (...args: unknown[]) => unknown>();
    const ipcMain = {
      handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => {
        handlers.set(channel, handler);
      }),
    };
    const diagnostics: HistoryDiagnostics = {
      enabled: true,
      dbPath: "/tmp/history.sqlite",
      dbSizeBytes: 42,
      estimatedSessionCount: 3,
      estimatedActivityCount: 9,
      lastCleanupAt: 123,
    };
    const historyStore = {
      getDiagnostics: vi.fn(() => diagnostics),
      getSessionHistoryPage: vi.fn((request: SessionHistoryPageRequest) => ({
        items: [],
        nextCursor: request.cursor ?? null,
        hasMore: false,
      })),
      getRecentSessions: vi.fn(() => [
        {
          id: "history-1",
          tool: "codex",
          status: "usage-only",
          title: "Older title",
          latestTask: "Older task",
          updatedAt: 1_000,
          lastUserMessageAt: 900,
        },
      ]),
      clearAll: vi.fn(() => diagnostics),
    };

    registerHistoryIpcHandlers({
      ipcMain,
      historyStore,
      getPersistenceEnabled: () => false,
    });

    expect(handlers.has("codepal:get-history-diagnostics")).toBe(true);
    expect(handlers.has("codepal:get-session-history-page")).toBe(true);
    expect(handlers.has("codepal:get-session-history-summaries")).toBe(true);
    expect(handlers.has("codepal:clear-history-store")).toBe(true);

    const getDiagnostics = handlers.get("codepal:get-history-diagnostics");
    const getPage = handlers.get("codepal:get-session-history-page");
    const getSummaries = handlers.get("codepal:get-session-history-summaries");
    const clearStore = handlers.get("codepal:clear-history-store");

    expect(getDiagnostics).toBeTruthy();
    expect(getPage).toBeTruthy();
    expect(getSummaries).toBeTruthy();
    expect(clearStore).toBeTruthy();

    expect(getDiagnostics?.()).toEqual({ ...diagnostics, enabled: false });
    expect(
      getPage?.({}, { sessionId: "session-1", limit: 20, cursor: "next" }),
    ).toEqual({
      items: [],
      nextCursor: "next",
      hasMore: false,
    });
    expect(getSummaries?.({}, { maxAgeMs: 14 * 24 * 60 * 60 * 1000, limit: 300 })).toEqual([
      {
        id: "history-1",
        tool: "codex",
        status: "completed",
        title: "Older title",
        task: "Older task",
        updatedAt: 1_000,
        lastUserMessageAt: 900,
      },
    ]);
    expect(historyStore.getRecentSessions).toHaveBeenCalledWith({
      maxAgeMs: 14 * 24 * 60 * 60 * 1000,
      limit: 300,
    });
    expect(await clearStore?.()).toEqual({ ...diagnostics, enabled: false });
  });

  it("keeps history IPC handlers available when persistence startup is disabled", () => {
    const handlers = new Map<string, (...args: unknown[]) => unknown>();
    const ipcMain = {
      handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => {
        handlers.set(channel, handler);
      }),
    };

    registerHistoryIpcHandlers({
      ipcMain,
      historyStore: null,
      getPersistenceEnabled: () => true,
    });

    expect(handlers.get("codepal:get-history-diagnostics")?.()).toEqual({
      enabled: false,
      dbPath: "",
      dbSizeBytes: 0,
      estimatedSessionCount: 0,
      estimatedActivityCount: 0,
      lastCleanupAt: null,
    });
    expect(
      handlers.get("codepal:get-session-history-page")?.({}, { sessionId: "missing" }),
    ).toEqual({
      items: [],
      nextCursor: null,
      hasMore: false,
    });
    expect(handlers.get("codepal:get-session-history-summaries")?.({}, {})).toEqual([]);
    expect(handlers.get("codepal:clear-history-store")?.()).toEqual({
      enabled: false,
      dbPath: "",
      dbSizeBytes: 0,
      estimatedSessionCount: 0,
      estimatedActivityCount: 0,
      lastCleanupAt: null,
    });
  });

  it("keeps history IPC handlers safe after the store has closed", () => {
    const handlers = new Map<string, (...args: unknown[]) => unknown>();
    const ipcMain = {
      handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => {
        handlers.set(channel, handler);
      }),
    };
    const closed = () => {
      throw new Error("History store is closed");
    };
    const historyStore = {
      getDiagnostics: vi.fn(closed),
      getSessionHistoryPage: vi.fn(closed),
      getRecentSessions: vi.fn(closed),
      clearAll: vi.fn(closed),
    };

    registerHistoryIpcHandlers({
      ipcMain,
      historyStore,
      getPersistenceEnabled: () => true,
    });

    expect(handlers.get("codepal:get-history-diagnostics")?.()).toEqual({
      enabled: false,
      dbPath: "",
      dbSizeBytes: 0,
      estimatedSessionCount: 0,
      estimatedActivityCount: 0,
      lastCleanupAt: null,
    });
    expect(
      handlers.get("codepal:get-session-history-page")?.({}, { sessionId: "missing" }),
    ).toEqual({
      items: [],
      nextCursor: null,
      hasMore: false,
    });
    expect(handlers.get("codepal:get-session-history-summaries")?.({}, {})).toEqual([]);
    expect(handlers.get("codepal:clear-history-store")?.()).toEqual({
      enabled: false,
      dbPath: "",
      dbSizeBytes: 0,
      estimatedSessionCount: 0,
      estimatedActivityCount: 0,
      lastCleanupAt: null,
    });
  });

  it("batches multiple queued session writes in a single transaction on flush", () => {
    const runInTransaction = vi.fn((fn: () => unknown) => fn());
    const historyStore = {
      writeSessionEvent: vi.fn(),
      runInTransaction: runInTransaction as <T>(fn: () => T) => T,
    };
    const writer = createDeferredHistoryWriter({
      historyStore,
      scheduleFlush: () => 1,
      cancelFlush: () => {},
    });

    for (const id of ["s1", "s2", "s3"]) {
      queueAcceptedSessionEventWrite({
        historyWriter: writer,
        event: {
          sessionId: id,
          tool: "claude",
          status: "running",
          timestamp: 100,
        },
        persistenceEnabled: true,
      });
    }

    writer.close();

    expect(runInTransaction).toHaveBeenCalledTimes(1);
    expect(historyStore.writeSessionEvent).toHaveBeenCalledTimes(3);
  });
});
