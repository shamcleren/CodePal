import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SessionEvent } from "../session/sessionStore";
import type { TokenUsageWrite, UsageSnapshot } from "../../shared/usageTypes";
import { createAntigravitySessionWatcher } from "./antigravitySessionWatcher";

function varint(value: number): number[] {
  const bytes: number[] = [];
  let rest = BigInt(value);
  while (rest >= 0x80n) {
    bytes.push(Number((rest & 0x7fn) | 0x80n));
    rest >>= 7n;
  }
  bytes.push(Number(rest));
  return bytes;
}

function intField(field: number, value: number): number[] {
  return [...varint(field << 3), ...varint(value)];
}

function bytesField(field: number, value: number[] | string): number[] {
  const bytes = typeof value === "string" ? [...new TextEncoder().encode(value)] : value;
  return [...varint((field << 3) | 2), ...varint(bytes.length), ...bytes];
}

function generationBlob(requestId: string, responseModel: string, input = 2000, output = 400): Uint8Array {
  const usage = [
    ...intField(2, input),
    ...intField(3, output),
    ...intField(4, 100),
    ...intField(5, 800),
  ];
  const metadata = bytesField(20, [...bytesField(1, "request_id"), ...bytesField(2, requestId)]);
  const chatModel = [...bytesField(4, usage), ...bytesField(19, responseModel), ...metadata];
  return Uint8Array.from([...bytesField(1, chatModel), ...bytesField(2, varint(0))]);
}

function writeConvDb(dbPath: string, rows: Uint8Array[], createdAtMs: number) {
  const db = new DatabaseSync(dbPath);
  db.exec("CREATE TABLE steps (idx INTEGER PRIMARY KEY, metadata BLOB); CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB);");
  const ts = [...intField(1, Math.floor(createdAtMs / 1000)), ...intField(2, 0)];
  db.prepare("INSERT INTO steps VALUES (?, ?)").run(0, Uint8Array.from(bytesField(1, ts)));
  rows.forEach((blob, idx) => db.prepare("INSERT INTO gen_metadata VALUES (?, ?)").run(idx, blob));
  db.close();
}

describe("antigravitySessionWatcher", () => {
  let tmpDir: string | null = null;

  afterEach(() => {
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
    tmpDir = null;
  });

  it("discovers hookless Orca isolated Antigravity sessions, streams live transcripts, and imports token usage", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "codepal-agy-watch-"));
    const nowMs = Date.now();
    const workspace = path.join(tmpDir, "repos", "demo-app");
    fs.mkdirSync(workspace, { recursive: true });

    const orcaSession = path.join(
      tmpDir,
      "Library",
      "Application Support",
      "orca",
      "agy-sessions",
      "hash0001",
    );
    const convId = "conv-orca-1";
    const convDir = path.join(orcaSession, "conversations");
    const logDir = path.join(orcaSession, "brain", convId, ".system_generated", "logs");
    fs.mkdirSync(convDir, { recursive: true });
    fs.mkdirSync(logDir, { recursive: true });

    const summariesDb = new DatabaseSync(path.join(orcaSession, "conversation_summaries.db"));
    summariesDb.exec("CREATE TABLE conversation_summaries (conversation_id TEXT, title TEXT, workspace_uris TEXT)");
    summariesDb
      .prepare("INSERT INTO conversation_summaries VALUES (?, ?, ?)")
      .run(convId, "Fix Orca dashboard sync", JSON.stringify([`file://${workspace}`]));
    summariesDb.close();

    const transcriptPath = path.join(logDir, "transcript.jsonl");
    const t0 = new Date(nowMs - 5_000).toISOString();
    fs.writeFileSync(
      transcriptPath,
      `${JSON.stringify({ type: "USER_INPUT", step_index: 0, created_at: t0, content: "<USER_REQUEST>Check Orca sync</USER_REQUEST>" })}\n`,
    );

    const dbPath = path.join(convDir, `${convId}.db`);
    writeConvDb(dbPath, [generationBlob("req-orca-1", "gemini-4-neon", 3000, 500)], nowMs - 4_000);

    const events: SessionEvent[] = [];
    const tokenWrites: TokenUsageWrite[] = [];
    const snapshots: UsageSnapshot[] = [];
    const summaries: Array<{ sessionId: string; title: string; agent: string }> = [];

    const watcher = createAntigravitySessionWatcher({
      homeDir: tmpDir,
      platform: "darwin",
      env: {},
      now: () => nowMs,
      onEvent: (event) => events.push(event),
      onTokenUsage: (entry) => tokenWrites.push(entry),
      onUsageSnapshot: (snap) => snapshots.push(snap),
      onUsageSummary: (summary) => summaries.push(summary),
    });

    const first = await watcher.pollOnce();
    expect(first).toBe(true);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      sessionId: `antigravity:${convId}`,
      tool: "antigravity",
      status: "running",
      title: "Fix Orca dashboard sync",
    });
    expect(events[0].meta?.host).toBe("orca");
    expect(events[0].meta?.workspacePath).toBe(workspace);

    expect(tokenWrites).toHaveLength(1);
    expect(tokenWrites[0]).toMatchObject({
      sessionId: `antigravity:${convId}`,
      agent: "antigravity",
      model: "gemini-4-neon",
      inputTokens: 3000,
      outputTokens: 500,
      sourceKey: "antigravity:req-orca-1",
    });
    expect(snapshots).toHaveLength(1);
    expect(summaries).toHaveLength(1);

    // Second poll with no file changes should be a no-op
    const second = await watcher.pollOnce();
    expect(second).toBe(false);
    expect(events).toHaveLength(1);
    expect(tokenWrites).toHaveLength(1);

    // Append final planner reply -> status transitions to completed incrementally
    const t1 = new Date(nowMs - 1_000).toISOString();
    fs.appendFileSync(
      transcriptPath,
      `${JSON.stringify({ type: "PLANNER_RESPONSE", step_index: 1, created_at: t1, model: "gemini-4-neon", content: "All synced!" })}\n`,
    );

    const third = await watcher.pollOnce();
    expect(third).toBe(true);
    expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({
      sessionId: `antigravity:${convId}`,
      status: "completed",
    });
    expect(events[1].activityItems?.map((i) => i.source)).toEqual(["assistant"]);
  });

  it("folds Antigravity subagent transcripts into their root parent session", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "codepal-agy-sub-"));
    const nowMs = Date.now();
    const root = path.join(tmpDir, ".gemini", "antigravity");
    const subId = "sub-1";
    const parentId = "parent-1";
    const logDir = path.join(root, "brain", subId, ".system_generated", "logs");
    fs.mkdirSync(logDir, { recursive: true });

    const summariesDb = new DatabaseSync(path.join(root, "conversation_summaries.db"));
    summariesDb.exec(
      "CREATE TABLE conversation_summaries (conversation_id TEXT, title TEXT, agent_name TEXT, parent_conversation_id TEXT, nesting_depth INTEGER)",
    );
    summariesDb.prepare("INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?)").run(parentId, "Main task", "", "", 0);
    summariesDb.prepare("INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?)").run(subId, "Sub task", "Researcher", parentId, 1);
    summariesDb.close();

    const t0 = new Date(nowMs - 2_000).toISOString();
    fs.writeFileSync(
      path.join(logDir, "transcript.jsonl"),
      `${JSON.stringify({ type: "USER_INPUT", step_index: 0, created_at: t0, content: "Inspect files" })}\n` +
        `${JSON.stringify({ type: "PLANNER_RESPONSE", step_index: 1, created_at: t0, content: "Found 3 matches" })}\n`,
    );

    const onEvent = vi.fn();
    const watcher = createAntigravitySessionWatcher({
      homeDir: tmpDir,
      platform: "darwin",
      env: {},
      now: () => nowMs,
      onEvent,
    });

    await watcher.pollOnce();
    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(onEvent.mock.calls[0][0]).toMatchObject({
      sessionId: `antigravity:${parentId}`,
      title: "Main task",
    });
    expect(onEvent.mock.calls[0][0].activityItems?.[0]).toMatchObject({
      id: `antigravity-subagent:${subId}`,
      title: "[Subagent:Researcher]",
    });
  });
});
