import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { TokenUsageWrite } from "../../shared/usageTypes";
import { createHistoryStore } from "../history/historyStore";
import { runUsageBackfillAsync } from "../history/usageBackfill";
import { createMagpieUsageRefresher, magpieUsageCandidateFromLine, magpieUsageFilePath } from "./magpieUsage";

const SESSION = "01a24f4a-e601-7142-8e16-b694afbcbef9";
const ZERO = { input_tokens: 0, cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 0, total_tokens: 0 };

function usageRecord(responseId: string, usage: Record<string, number>, timestamp = "2026-12-08T02:00:00.000Z") {
  return JSON.stringify({
    timestamp,
    type: "token_usage_record",
    payload: { response_id: responseId, model: "cursor/claude-opus-5-5@300k", usage },
  });
}

function magpieLine(responseId: string, extra: Record<string, unknown> = {}) {
  return JSON.stringify({
    t: "2026-12-08T10:00:00+08:00",
    agent: "codex",
    req: "cursor/claude-opus-5-5@300k",
    status: 200,
    response_id: responseId,
    session: SESSION,
    in: 96,
    out: 38_140,
    cache_read: 4_361_937,
    cache_write: 143_757,
    ...extra,
  });
}

describe("magpie usage gap fill", () => {
  let tmpDir = "";
  let store: ReturnType<typeof createHistoryStore> | null = null;

  afterEach(() => {
    store?.close();
    store = null;
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
    tmpDir = "";
  });

  function setup() {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "codepal-magpie-"));
    const sessions = path.join(tmpDir, ".codex", "sessions");
    const day = path.join(sessions, "2026", "12", "08");
    fs.mkdirSync(day, { recursive: true });
    fs.mkdirSync(path.dirname(magpieUsageFilePath(tmpDir)), { recursive: true });
    return { sessions, codexFile: path.join(day, `rollout-2026-12-08T09-00-00-${SESSION}.jsonl`) };
  }

  it("keeps only successful Codex requests that carry tokens", () => {
    expect(magpieUsageCandidateFromLine(magpieLine("resp_a"))).toMatchObject({
      responseId: "resp_a",
      session: SESSION,
      inputTokens: 96,
      cacheCreationTokens: 143_757,
    });
    expect(magpieUsageCandidateFromLine(magpieLine("resp_a", { status: 499 }))).toBeNull();
    expect(magpieUsageCandidateFromLine(magpieLine("resp_a", { agent: "claude" }))).toBeNull();
    expect(
      magpieUsageCandidateFromLine(magpieLine("resp_a", { in: 0, out: 0, cache_read: 0, cache_write: 0 })),
    ).toBeNull();
    expect(magpieUsageCandidateFromLine("not json")).toBeNull();
  });

  it("backfills magpie usage only where Codex logged the same response with zero usage", async () => {
    const { sessions, codexFile } = setup();
    fs.writeFileSync(codexFile, [
      JSON.stringify({ type: "turn_context", payload: { model: "cursor/claude-opus-5-5@300k" } }),
      usageRecord("resp_zero", ZERO),
      usageRecord("resp_counted", { ...ZERO, input_tokens: 500, output_tokens: 20, total_tokens: 520 }),
      "",
    ].join("\n"));
    fs.writeFileSync(magpieUsageFilePath(tmpDir), [
      magpieLine("resp_zero"),
      magpieLine("resp_counted"),
      magpieLine("resp_unknown"),
      "",
    ].join("\n"));
    store = createHistoryStore({ dbPath: path.join(tmpDir, "history.sqlite") });

    const status = await runUsageBackfillAsync({
      historyStore: store,
      claudeProjectsPath: path.join(tmpDir, ".claude", "projects"),
      codexSessionsPath: sessions,
      magpieUsagePath: magpieUsageFilePath(tmpDir),
      yieldToEventLoop: async () => undefined,
    });

    expect(status).toMatchObject({ codexRowsImported: 1, lastError: null });
    expect(store.getTokenUsageByModel(0, Date.parse("2026-12-09T00:00:00.000Z"))).toEqual([
      expect.objectContaining({
        agent: "codex",
        model: "cursor/claude-opus-5-5@300k",
        inputTokens: 96,
        outputTokens: 38_140,
        cacheReadTokens: 4_361_937,
        cacheCreationTokens: 143_757,
        requestCount: 1,
      }),
    ]);
  });

  it("follows new magpie rows and waits for the matching Codex record", async () => {
    const { sessions, codexFile } = setup();
    const usagePath = magpieUsageFilePath(tmpDir);
    fs.writeFileSync(usagePath, `${magpieLine("resp_old")}\n`);
    fs.writeFileSync(codexFile, `${usageRecord("resp_old", ZERO)}\n`);
    const writes: TokenUsageWrite[] = [];
    let imported = 0;
    const refresher = createMagpieUsageRefresher({
      homeDir: tmpDir,
      codexSessionsPath: sessions,
      getWriter: () => ({ writeTokenUsage: (entry) => writes.push(entry) }),
      onImported: () => { imported += 1; },
      now: () => Date.parse("2026-12-08T02:05:00.000Z"),
    });

    expect(await refresher.refreshNow()).toBe(0);
    fs.appendFileSync(usagePath, `${magpieLine("resp_new")}\n${magpieLine("resp_counted")}\n`);
    fs.appendFileSync(codexFile, `${usageRecord("resp_counted", { ...ZERO, input_tokens: 9, total_tokens: 9 })}\n`);
    expect(await refresher.refreshNow()).toBe(0);

    fs.appendFileSync(codexFile, `${usageRecord("resp_new", ZERO)}\n`);
    expect(await refresher.refreshNow()).toBe(1);
    expect(writes).toEqual([
      expect.objectContaining({ sessionId: SESSION, sourceKind: "magpie-usage", sourceKey: "magpie:resp_new" }),
    ]);
    expect(imported).toBe(1);
    expect(await refresher.refreshNow()).toBe(0);
  });
});
