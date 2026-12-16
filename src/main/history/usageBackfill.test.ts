import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createHistoryStore } from "./historyStore";
import { runUsageBackfill, runUsageBackfillAsync } from "./usageBackfill";

describe("runUsageBackfill", () => {
  let tmpDir: string | null = null;
  let store: ReturnType<typeof createHistoryStore> | null = null;

  afterEach(() => {
    store?.close();
    store = null;
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      tmpDir = null;
    }
  });

  it("imports Claude and Codex token usage from local JSONL history idempotently", () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "codepal-usage-backfill-"));
    const dbPath = path.join(tmpDir, "history.sqlite");
    const claudeRoot = path.join(tmpDir, ".claude", "projects");
    const codexRoot = path.join(tmpDir, ".codex", "sessions");
    fs.mkdirSync(path.join(claudeRoot, "project-a"), { recursive: true });
    fs.mkdirSync(path.join(codexRoot, "2026", "05"), { recursive: true });
    const claudeProjectPath = path.join(tmpDir, "workspaces", "claude-app");
    const codexProjectPath = path.join(tmpDir, "workspaces", "codex-app");
    fs.mkdirSync(claudeProjectPath, { recursive: true });
    fs.mkdirSync(codexProjectPath, { recursive: true });

    fs.writeFileSync(
      path.join(claudeRoot, "project-a", "claude-session.jsonl"),
      [
        JSON.stringify({
          type: "user",
          sessionId: "claude-session",
          cwd: claudeProjectPath,
          timestamp: "2026-05-12T09:59:00.000Z",
          message: {
            role: "user",
            content: [
              {
                type: "text",
                text: "帮我优化 Analytics 的 session 展示\n第二行不用进标题",
              },
            ],
          },
        }),
        JSON.stringify({
          type: "assistant",
          sessionId: "claude-session",
          cwd: claudeProjectPath,
          timestamp: "2026-05-12T10:00:00.000Z",
          message: {
            id: "msg_1",
            model: "deepseek-v4-flash",
            usage: {
              input_tokens: 125,
              output_tokens: 50,
              prompt_cache_hit_tokens: 25,
              prompt_cache_miss_tokens: 100,
              cache_creation_input_tokens: 5,
            },
          },
        }),
        "",
      ].join("\n"),
    );

    const codexSessionId = "12345678-1234-1234-1234-123456789abc";
    fs.writeFileSync(
      path.join(codexRoot, "2026", "05", `${codexSessionId}.jsonl`),
      [
        JSON.stringify({
          type: "turn_context",
          timestamp: "2026-05-12T11:00:00.000Z",
          payload: { model: "gpt-5.5", cwd: codexProjectPath },
        }),
        JSON.stringify({
          type: "event_msg",
          timestamp: "2026-05-12T11:00:30.000Z",
          payload: {
            type: "user_message",
            message: "继续推进 Codex 历史用量补齐。",
          },
        }),
        JSON.stringify({
          type: "event_msg",
          timestamp: "2026-05-12T11:01:00.000Z",
          payload: {
            type: "token_count",
            info: {
              total_token_usage: {
                input_tokens: 200,
                output_tokens: 75,
                prompt_tokens_details: { cached_tokens: 50 },
                completion_tokens_details: { reasoning_tokens: 25 },
                total_tokens: 275,
              },
              last_token_usage: {
                input_tokens: 200,
                output_tokens: 75,
                input_tokens_details: { cached_tokens: 50 },
                output_tokens_details: { reasoning_tokens: 25 },
              },
            },
          },
        }),
        "",
      ].join("\n"),
    );

    store = createHistoryStore({ dbPath, now: () => Date.parse("2026-05-19T00:00:00.000Z") });

    const first = runUsageBackfill({
      historyStore: store,
      claudeProjectsPath: claudeRoot,
      codexSessionsPath: codexRoot,
      now: () => Date.parse("2026-05-19T00:00:00.000Z"),
    });
    const second = runUsageBackfill({
      historyStore: store,
      claudeProjectsPath: claudeRoot,
      codexSessionsPath: codexRoot,
      now: () => Date.parse("2026-05-19T00:00:00.000Z"),
    });

    expect(first).toMatchObject({
      completedAt: Date.parse("2026-05-19T00:00:00.000Z"),
      claudeRowsImported: 1,
      codexRowsImported: 1,
      lastError: null,
    });
    expect(second).toMatchObject({
      claudeRowsImported: 1,
      codexRowsImported: 1,
      lastError: null,
    });
    expect(store.getUsageImportStatus()).toEqual(first);
    expect(store.getTokenUsageByModel(0, Date.parse("2026-05-13T00:00:00.000Z"))).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          agent: "codex",
          model: "gpt-5.5",
          inputTokens: 150,
          outputTokens: 75,
          cacheReadTokens: 50,
          totalTokens: 275,
          requestCount: 1,
        }),
        expect.objectContaining({
          agent: "claude",
          model: "deepseek-v4-flash",
          inputTokens: 100,
          outputTokens: 50,
          cacheReadTokens: 25,
          cacheCreationTokens: 5,
          totalTokens: 180,
          requestCount: 1,
        }),
      ]),
    );
    expect(store.getTopTokenUsageSessions(0, Date.parse("2026-05-13T00:00:00.000Z"))).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sessionId: codexSessionId,
          title: "继续推进 Codex 历史用量补齐。",
        }),
        expect.objectContaining({
          sessionId: "claude-session",
          title: "帮我优化 Analytics 的 session 展示",
        }),
      ]),
    );
    expect(store.getTokenUsageByProject(0, Date.parse("2026-05-13T00:00:00.000Z"))).toEqual([
      expect.objectContaining({
        projectPath: codexProjectPath,
        projectName: "codex-app",
        totalTokens: 275,
      }),
      expect.objectContaining({
        projectPath: claudeProjectPath,
        projectName: "claude-app",
        totalTokens: 180,
      }),
    ]);
  });

  it("dedupes repeated Codex token_count snapshots and stores cached input once", () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "codepal-usage-backfill-codex-dupe-"));
    const dbPath = path.join(tmpDir, "history.sqlite");
    const codexRoot = path.join(tmpDir, ".codex", "sessions", "2026", "05");
    fs.mkdirSync(codexRoot, { recursive: true });

    const codexSessionId = "12345678-1234-1234-1234-123456789def";
    const tokenCount = (timestamp: string) =>
      JSON.stringify({
        type: "event_msg",
        timestamp,
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              input_tokens: 1200,
              cached_input_tokens: 800,
              output_tokens: 120,
              reasoning_output_tokens: 20,
              total_tokens: 1320,
            },
            last_token_usage: {
              input_tokens: 300,
              cached_input_tokens: 120,
              output_tokens: 40,
              reasoning_output_tokens: 8,
              total_tokens: 340,
            },
            model_context_window: 258400,
          },
        },
      });

    fs.writeFileSync(
      path.join(codexRoot, `${codexSessionId}.jsonl`),
      [
        JSON.stringify({
          type: "turn_context",
          timestamp: "2026-05-12T11:00:00.000Z",
          payload: { model: "gpt-5.5" },
        }),
        tokenCount("2026-05-12T11:01:00.000Z"),
        tokenCount("2026-05-12T11:01:30.000Z"),
        "",
      ].join("\n"),
    );

    store = createHistoryStore({ dbPath, now: () => Date.parse("2026-05-19T00:00:00.000Z") });

    const status = runUsageBackfill({
      historyStore: store,
      claudeProjectsPath: path.join(tmpDir, ".claude", "projects"),
      codexSessionsPath: path.join(tmpDir, ".codex", "sessions"),
      now: () => Date.parse("2026-05-19T00:00:00.000Z"),
    });

    expect(status).toMatchObject({
      codexRowsImported: 2,
      lastError: null,
    });
    expect(store.getTokenUsageByModel(0, Date.parse("2026-05-13T00:00:00.000Z"))).toEqual([
      expect.objectContaining({
        agent: "codex",
        model: "gpt-5.5",
        inputTokens: 180,
        outputTokens: 40,
        cacheReadTokens: 120,
        totalTokens: 340,
        requestCount: 1,
      }),
    ]);
  });

  it("stores Codex prompt-cache writes separately from fresh input", () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "codepal-usage-backfill-codex-cache-write-"));
    const codexRoot = path.join(tmpDir, ".codex", "sessions", "2026", "12");
    fs.mkdirSync(codexRoot, { recursive: true });
    const usage = {
      input_tokens: 95_848,
      cached_input_tokens: 94_635,
      cache_write_input_tokens: 1_211,
      output_tokens: 2_047,
      reasoning_output_tokens: 0,
      total_tokens: 97_895,
    };
    fs.writeFileSync(
      path.join(codexRoot, "12345678-1234-1234-1234-1234567890ab.jsonl"),
      [
        JSON.stringify({ type: "turn_context", payload: { model: "cursor/claude-opus-5-5@300k" } }),
        JSON.stringify({
          type: "event_msg",
          timestamp: "2026-12-07T08:00:00.000Z",
          payload: { type: "token_count", info: { total_token_usage: usage, last_token_usage: usage } },
        }),
        "",
      ].join("\n"),
    );
    store = createHistoryStore({ dbPath: path.join(tmpDir, "history.sqlite") });

    runUsageBackfill({
      historyStore: store,
      claudeProjectsPath: path.join(tmpDir, ".claude", "projects"),
      codexSessionsPath: path.join(tmpDir, ".codex", "sessions"),
    });

    expect(store.getTokenUsageByModel(0, Date.parse("2026-12-08T00:00:00.000Z"))).toEqual([
      expect.objectContaining({
        inputTokens: 2,
        cacheReadTokens: 94_635,
        cacheCreationTokens: 1_211,
        outputTokens: 2_047,
        totalTokens: 97_895,
      }),
    ]);
  });

  it("imports history cooperatively so large backfills can yield after startup", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "codepal-usage-backfill-async-"));
    const dbPath = path.join(tmpDir, "history.sqlite");
    const claudeRoot = path.join(tmpDir, ".claude", "projects", "project-a");
    const codexRoot = path.join(tmpDir, ".codex", "sessions");
    fs.mkdirSync(claudeRoot, { recursive: true });
    fs.mkdirSync(codexRoot, { recursive: true });

    fs.writeFileSync(
      path.join(claudeRoot, "claude-session.jsonl"),
      [
        JSON.stringify({
          type: "user",
          sessionId: "claude-async-session",
          timestamp: "2026-05-12T09:59:00.000Z",
          message: { content: "先保证 app running，再异步导入历史。" },
        }),
        JSON.stringify({
          type: "assistant",
          sessionId: "claude-async-session",
          timestamp: "2026-05-12T10:00:00.000Z",
          message: {
            id: "msg_async_1",
            model: "claude-sonnet-4-5-20250929",
            usage: {
              input_tokens: 80,
              output_tokens: 20,
            },
          },
        }),
        "",
      ].join("\n"),
    );

    store = createHistoryStore({ dbPath, now: () => Date.parse("2026-05-19T00:00:00.000Z") });
    let yields = 0;

    const status = await runUsageBackfillAsync({
      historyStore: store,
      claudeProjectsPath: path.join(tmpDir, ".claude", "projects"),
      codexSessionsPath: codexRoot,
      now: () => Date.parse("2026-05-19T00:00:00.000Z"),
      batchSize: 1,
      yieldToEventLoop: async () => {
        yields += 1;
      },
    });

    expect(yields).toBeGreaterThan(0);
    expect(status).toMatchObject({
      completedAt: Date.parse("2026-05-19T00:00:00.000Z"),
      claudeRowsImported: 1,
      codexRowsImported: 0,
      lastError: null,
    });
    expect(store.getUsageImportStatus()).toEqual(status);
    expect(store.getTopTokenUsageSessions(0, Date.parse("2026-05-13T00:00:00.000Z"))).toEqual([
      expect.objectContaining({
        sessionId: "claude-async-session",
        title: "先保证 app running，再异步导入历史。",
      }),
    ]);

    // A second async backfill pass skips unchanged files via the persisted file index.
    const secondStatus = await runUsageBackfillAsync({
      historyStore: store,
      claudeProjectsPath: path.join(tmpDir, ".claude", "projects"),
      codexSessionsPath: codexRoot,
      now: () => Date.parse("2026-05-19T01:00:00.000Z"),
    });
    expect(secondStatus).toMatchObject({
      claudeRowsImported: 0,
      codexRowsImported: 0,
      lastError: null,
    });
  });
});
