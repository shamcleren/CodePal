import { describe, expect, it, vi } from "vitest";
import { resolveOtlpTracesEndpoint } from "../../shared/appSettings";
import {
  buildSessionOtlpTurnBatches,
  createOtlpExporter,
  type OtlpExportSessionBundle,
} from "./otlpExporter";

function makeSampleBundle(): OtlpExportSessionBundle {
  return {
    session: {
      id: "antigravity:conv-123",
      tool: "antigravity",
      status: "completed",
      title: "Fix Codex jump",
      model: "gemini-4-neon",
      projectPath: "/Users/dev/CodePal",
      projectName: "CodePal",
      startedAt: 1_700_000_000_000,
      updatedAt: 1_700_000_010_000,
    },
    items: [
      {
        id: "u1",
        kind: "message",
        source: "user",
        title: "User",
        body: "Fix Codex jump using sk-ant-secret123456789012345",
        timestamp: 1_700_000_001_000,
      },
      {
        id: "t1-call",
        kind: "tool",
        source: "tool",
        toolName: "read_file",
        toolPhase: "call",
        title: "read_file",
        body: "{\"Path\":\"/Users/dev/CodePal/src/main/jump/sessionJumpService.ts\"}",
        timestamp: 1_700_000_002_000,
        meta: { callId: "c1" },
      },
      {
        id: "t1-res",
        kind: "tool",
        source: "tool",
        toolName: "read_file",
        toolPhase: "result",
        title: "read_file",
        body: "Showing lines 1-186 of 186",
        timestamp: 1_700_000_003_500,
        meta: { callId: "c1" },
      },
      {
        id: "sub-1",
        kind: "note",
        source: "system",
        title: "[Subagent:Codebase Researcher]",
        body: "Checked Info.plist",
        timestamp: 1_700_000_006_000,
        meta: {
          subagent: {
            id: "child-1",
            role: "Codebase Researcher",
            model: "gemini-3.8-flash",
            prompt: "Inspect ChatGPT.app Info.plist",
            result: "Found codex:// URL scheme",
            startedAt: 1_700_000_004_000,
            completedAt: 1_700_000_006_000,
            status: "completed",
            toolCalls: 2,
          },
        },
      },
      {
        id: "a1",
        kind: "message",
        source: "assistant",
        title: "Assistant",
        body: "Implemented codex://threads/<uuid> jump and passed verify:gate.",
        timestamp: 1_700_000_009_000,
      },
    ],
    generations: [
      {
        timestamp: 1_700_000_008_000,
        model: "gemini-4-neon",
        inputTokens: 1200,
        outputTokens: 350,
        cacheReadTokens: 4000,
        cacheCreationTokens: 0,
        cost: 0.0123,
      },
    ],
  };
}

describe("otlpExporter", () => {
  it("normalizes Langfuse base URLs and direct OTLP trace endpoints", () => {
    expect(resolveOtlpTracesEndpoint("http://127.0.0.1:3000")).toBe(
      "http://127.0.0.1:3000/api/public/otel/v1/traces",
    );
    expect(resolveOtlpTracesEndpoint("http://127.0.0.1:3000/")).toBe(
      "http://127.0.0.1:3000/api/public/otel/v1/traces",
    );
    expect(resolveOtlpTracesEndpoint("https://cloud.langfuse.com/api/public/otel")).toBe(
      "https://cloud.langfuse.com/api/public/otel/v1/traces",
    );
    expect(resolveOtlpTracesEndpoint("http://127.0.0.1:4318/v1/traces")).toBe(
      "http://127.0.0.1:4318/v1/traces",
    );
    expect(resolveOtlpTracesEndpoint("not-a-url")).toBe("");
  });

  it("builds Langfuse-native OTLP trace spans with unredacted content by default", () => {
    const batches = buildSessionOtlpTurnBatches(makeSampleBundle());
    expect(batches).toHaveLength(1);
    const batch = batches[0];
    // root + paired tool + subagent + generation = 4 spans
    expect(batch.spans).toHaveLength(4);

    const root = batch.spans[0];
    expect(root.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(root.spanId).toMatch(/^[0-9a-f]{16}$/);
    const rootAttr = (key: string) => root.attributes.find((a) => a.key === key)?.value;
    expect(rootAttr("langfuse.session.id")).toEqual({ stringValue: "antigravity:conv-123" });
    expect(rootAttr("langfuse.trace.input")).toEqual({
      stringValue: "Fix Codex jump using sk-ant-secret123456789012345",
    });
    expect(rootAttr("langfuse.trace.output")).toEqual({
      stringValue: "Implemented codex://threads/<uuid> jump and passed verify:gate.",
    });

    const tool = batch.spans.find((s) => s.name === "tool:read_file");
    expect(tool?.parentSpanId).toBe(root.spanId);
    expect(tool?.startTimeUnixNano).toBe("1700000002000000000");
    expect(tool?.endTimeUnixNano).toBe("1700000003500000000");

    const sub = batch.spans.find((s) => s.name === "subagent:Codebase Researcher");
    expect(sub?.parentSpanId).toBe(root.spanId);
    expect(sub?.attributes.find((a) => a.key === "langfuse.observation.output")?.value).toEqual({
      stringValue: "Found codex:// URL scheme",
    });

    const gen = batch.spans.find((s) => s.name === "llm:gemini-4-neon");
    expect(gen?.attributes.find((a) => a.key === "langfuse.observation.type")?.value).toEqual({
      stringValue: "generation",
    });
    expect(gen?.attributes.find((a) => a.key === "langfuse.environment")?.value).toEqual({
      stringValue: "antigravity",
    });
    expect(gen?.attributes.find((a) => a.key === "langfuse.observation.model.name")?.value).toEqual({
      stringValue: "gemini-4-neon",
    });
    expect(gen?.attributes.find((a) => a.key === "gen_ai.usage.input_tokens")?.value).toEqual({
      intValue: "5200",
    });
    expect(gen?.attributes.find((a) => a.key === "gen_ai.usage.output_tokens")?.value).toEqual({
      intValue: "350",
    });
  });

  it("skips cold-start turn 0 for cache_drop, flags mid-session cache_drop/tool_thrash/cost_spike/session_bloat, and ignores passive system notes for turn duration", () => {
    const t0 = 1_700_000_000_000;
    const bundle: OtlpExportSessionBundle = {
      session: {
        id: "codex:thrash-1",
        tool: "codex",
        status: "running",
        title: "Debug flaky build",
        model: "gpt-6.3",
        projectPath: "/Users/dev/CodePal",
        projectName: "CodePal",
        startedAt: t0,
        updatedAt: t0 + 86_400_000,
      },
      items: [
        // Turn 0: cold start (0% cache should NOT trigger diag:cache_drop)
        {
          id: "u0",
          kind: "message",
          source: "user",
          title: "User",
          body: "Inspect repo",
          timestamp: t0 + 1_000,
        },
        {
          id: "a0",
          kind: "message",
          source: "assistant",
          title: "Assistant",
          body: "Inspected repo.",
          timestamp: t0 + 5_000,
        },
        // Passive watcher heartbeat arriving 10 hours later must NOT stretch Turn 0!
        {
          id: "note-heartbeat",
          kind: "note",
          source: "system",
          title: "Working",
          body: "Working",
          timestamp: t0 + 36_000_000,
        },
        // Turn 1: mid-session cache drop + tool thrash + cost spike + session bloat
        {
          id: "u1",
          kind: "message",
          source: "user",
          title: "User",
          body: "Fix build",
          timestamp: t0 + 36_010_000,
        },
        {
          id: "t1",
          kind: "tool",
          source: "tool",
          toolName: "run_command",
          toolPhase: "result",
          tone: "error",
          title: "run_command",
          body: "Command exited with code 1",
          timestamp: t0 + 36_012_000,
        },
        {
          id: "t2",
          kind: "tool",
          source: "tool",
          toolName: "run_command",
          toolPhase: "result",
          tone: "error",
          title: "run_command",
          body: "Command exited with code 1",
          timestamp: t0 + 36_013_000,
        },
        {
          id: "t3",
          kind: "tool",
          source: "tool",
          toolName: "run_command",
          toolPhase: "result",
          tone: "error",
          title: "run_command",
          body: "Command exited with code 1",
          timestamp: t0 + 36_014_000,
        },
      ],
      generations: [
        // Pre-window generation 2 hours earlier -> must be isolated into its own bucket
        {
          timestamp: t0 - 7_200_000,
          model: "gpt-6.3",
          inputTokens: 5_000,
          outputTokens: 500,
          cacheReadTokens: 100_000_000,
          cacheCreationTokens: 0,
          cost: 0.4,
        },
        // Turn 0 cold start generation
        {
          timestamp: t0 + 3_000,
          model: "gpt-6.3",
          inputTokens: 30_000,
          outputTokens: 400,
          cacheReadTokens: 0,
          cacheCreationTokens: 0,
          cost: 0.2,
        },
        // Turn 1 mid-session generation with low cache + high cost + cumulative bloat
        {
          timestamp: t0 + 36_015_000,
          model: "gpt-6.3",
          inputTokens: 25_000,
          outputTokens: 1_200,
          cacheReadTokens: 1_000,
          cacheCreationTokens: 0,
          cost: 1.45,
        },
      ],
    };

    const batches = buildSessionOtlpTurnBatches(bundle);
    // 3 buckets: pre-window generation + Turn 0 + Turn 1
    expect(batches).toHaveLength(3);

    // Pre-window bucket is index 0 -> no cache_drop, has session_bloat (100M cached)
    const preRoot = batches[0].spans[0];
    expect(preRoot.attributes.find((a) => a.key === "codepal.diagnostics")?.value).toEqual({
      arrayValue: { values: [{ stringValue: "diag:session_bloat" }] },
    });

    // Turn 0 (index 1 in finalBuckets) duration must be 4_000ms (NOT 36_000_000ms from passive note!)
    const turn0Root = batches[1].spans[0];
    expect(turn0Root.attributes.find((a) => a.key === "codepal.turn.wall_ms")?.value).toEqual({
      intValue: "4000",
    });

    // Turn 1 has tool_thrash + turn_error + cache_drop + cost_spike + session_bloat
    const root = batches[2].spans[0];
    const rootAttr = (key: string) => root.attributes.find((a) => a.key === key)?.value;

    expect(rootAttr("langfuse.environment")).toEqual({ stringValue: "codex" });
    expect(rootAttr("langfuse.observation.level")).toEqual({ stringValue: "ERROR" });
    expect(rootAttr("codepal.diagnostics")).toEqual({
      arrayValue: {
        values: [
          { stringValue: "diag:tool_thrash" },
          { stringValue: "diag:turn_error" },
          { stringValue: "diag:cache_drop" },
          { stringValue: "diag:cost_spike" },
          { stringValue: "diag:session_bloat" },
        ],
      },
    });
    expect(rootAttr("langfuse.observation.status_message")).toEqual({
      stringValue: expect.stringContaining("Cache hit dropped to 4%"),
    });

    const failedTool = batches[2].spans.find((s) => s.name === "tool:run_command");
    expect(failedTool?.attributes.find((a) => a.key === "langfuse.observation.level")?.value).toEqual({
      stringValue: "ERROR",
    });
  });

  it("does not trigger cache_drop on turn 0 cold start", () => {
    const t0 = 1_700_000_000_000;
    const bundle: OtlpExportSessionBundle = {
      session: {
        id: "antigravity:cold-1",
        tool: "antigravity",
        status: "completed",
        title: "Fresh task",
        model: "gemini-4-neon",
        startedAt: t0,
        updatedAt: t0 + 5_000,
      },
      items: [
        { id: "u0", kind: "message", source: "user", title: "User", body: "Hello", timestamp: t0 + 1_000 },
        { id: "a0", kind: "message", source: "assistant", title: "Assistant", body: "Hi", timestamp: t0 + 4_000 },
      ],
      generations: [
        {
          timestamp: t0 + 2_000,
          model: "gemini-4-neon",
          inputTokens: 40_000,
          outputTokens: 300,
          cacheReadTokens: 0,
          cacheCreationTokens: 0,
          cost: 0.15,
        },
      ],
    };

    const batches = buildSessionOtlpTurnBatches(bundle);
    expect(batches).toHaveLength(1);
    const root = batches[0].spans[0];
    expect(root.attributes.find((a) => a.key === "codepal.diagnostics")).toBeUndefined();
    expect(root.attributes.find((a) => a.key === "langfuse.observation.level")?.value).toEqual({
      stringValue: "DEFAULT",
    });
  });

  it("optionally redacts secrets when redactSecrets is enabled", () => {
    const batches = buildSessionOtlpTurnBatches(makeSampleBundle(), { redactSecrets: true });
    const rootInput = batches[0].spans[0].attributes.find((a) => a.key === "langfuse.trace.input")?.value;
    expect(rootInput).toEqual({
      stringValue: "Fix Codex jump using [REDACTED]",
    });
  });

  it("exports with Langfuse Basic Auth, deduplicates unchanged turns, and tests connections", async () => {
    const meta = new Map<string, string>();
    const requests: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
    const fetchMock = vi.fn(async (url: string, init: { headers: Record<string, string>; body: string }) => {
      requests.push({ url, headers: init.headers, body: init.body });
      return { ok: true, status: 200, text: async () => "{}" };
    });

    const exporter = createOtlpExporter({
      getSessionBundle: (id) => (id === "antigravity:conv-123" ? makeSampleBundle() : null),
      listRecentSessionIds: () => ["antigravity:conv-123"],
      getMetaValue: (key) => meta.get(key) ?? null,
      setMetaValue: (key, value) => {
        meta.set(key, value);
      },
      fetchImpl: fetchMock,
      debounceMs: 10,
    });

    exporter.applyConfig({
      enabled: true,
      endpoint: "http://127.0.0.1:3000",
      publicKey: "pk-lf-test",
      secretKey: "sk-lf-secret",
      redactSecrets: false,
    });

    const testRes = await exporter.testConnection();
    expect(testRes).toEqual({
      ok: true,
      resolvedEndpoint: "http://127.0.0.1:3000/api/public/otel/v1/traces",
      statusCode: 200,
    });
    expect(requests[0].headers.Authorization).toBe(
      `Basic ${Buffer.from("pk-lf-test:sk-lf-secret").toString("base64")}`,
    );

    const sync1 = await exporter.syncRecentSessions(10);
    expect(sync1).toEqual({
      ok: true,
      sessionsScanned: 1,
      exportedTraces: 1,
      exportedSpans: 4,
    });

    // Second sync should deduplicate unchanged turns (0 new HTTP calls)
    const sync2 = await exporter.syncRecentSessions(10);
    expect(sync2).toEqual({
      ok: true,
      sessionsScanned: 1,
      exportedTraces: 0,
      exportedSpans: 0,
    });
    expect(requests).toHaveLength(2);
    exporter.stop();
  });
});
