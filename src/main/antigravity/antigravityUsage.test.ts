import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { createHistoryStore } from "../history/historyStore";
import { importAntigravityUsage } from "../history/usageBackfill";
import {
  antigravityModelId,
  antigravityUsageFromGeneration,
  readAntigravityConversationUsage,
} from "./antigravityUsage";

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

function generation(options: {
  requestId: string;
  cascadeId?: string;
  responseModel?: string;
  displayName?: string;
  stepIndex?: number;
  input?: number;
  output?: number;
}): Uint8Array {
  const usage = [
    ...intField(2, options.input ?? 1_000),
    ...intField(3, options.output ?? 200),
    ...intField(4, 30),
    ...intField(5, 400),
    ...intField(9, 50),
  ];
  const metadata = [
    ...bytesField(20, [...bytesField(1, "request_id"), ...bytesField(2, options.requestId)]),
    ...(options.cascadeId
      ? bytesField(20, [...bytesField(1, "cascade_id"), ...bytesField(2, options.cascadeId)])
      : []),
  ];
  const chatModel = [
    ...bytesField(4, usage),
    ...(options.responseModel ? bytesField(19, options.responseModel) : []),
    ...metadata,
    ...(options.displayName ? bytesField(21, options.displayName) : []),
  ];
  return Uint8Array.from([
    ...bytesField(1, chatModel),
    ...(options.stepIndex !== undefined ? bytesField(2, varint(options.stepIndex)) : []),
  ]);
}

function stepMetadata(createdAtMs: number): Uint8Array {
  const timestamp = [...intField(1, Math.floor(createdAtMs / 1000)), ...intField(2, (createdAtMs % 1000) * 1_000_000)];
  return Uint8Array.from(bytesField(1, timestamp));
}

function writeConversation(filePath: string, generations: Uint8Array[], steps: Array<[number, number]>) {
  const db = new DatabaseSync(filePath);
  db.exec("CREATE TABLE steps (idx INTEGER PRIMARY KEY, metadata BLOB); CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB);");
  for (const [idx, createdAt] of steps) {
    db.prepare("INSERT INTO steps (idx, metadata) VALUES (?, ?)").run(idx, stepMetadata(createdAt));
  }
  generations.forEach((data, idx) => db.prepare("INSERT INTO gen_metadata (idx, data) VALUES (?, ?)").run(idx, data));
  db.close();
}

describe("antigravityUsage", () => {
  let tmpDir: string | null = null;

  afterEach(() => {
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
    tmpDir = null;
  });

  it("parses token usage, request identity, model, and step timestamp from a generation", () => {
    const entry = antigravityUsageFromGeneration(
      generation({ requestId: "req-1", cascadeId: "origin", responseModel: "gemini-4-neon", stepIndex: 3 }),
      { conversationId: "fork", stepTimestamps: new Map([[3, 1_765_000_000_123]]), fallbackTimestamp: 1 },
    );
    expect(entry).toEqual({
      sessionId: "antigravity:origin",
      agent: "antigravity",
      model: "gemini-4-neon",
      timestamp: 1_765_000_000_123,
      inputTokens: 1_000,
      outputTokens: 200,
      cacheCreationTokens: 30,
      cacheReadTokens: 400,
      reasoningTokens: 50,
      sourceKind: "antigravity-trajectory",
      sourceKey: "antigravity:req-1",
    });
  });

  it("derives a priced model id from the display name when the response model is missing", () => {
    expect(antigravityModelId(undefined, "Gemini 4 Neon (High)")).toBe("gemini-4-neon");
    expect(antigravityModelId(undefined, "Gemini Neon (High)")).toBe("gemini-4-neon");
    expect(antigravityModelId(undefined, "Gemini Helium (High)")).toBe("gemini-4-helium");
    expect(antigravityModelId(undefined, "Orchestrator (Neon)")).toBe("gemini-4-neon");
    expect(antigravityModelId("claude-opus-5-5-high", "Claude Opus 5.5 (Thinking)")).toBe("claude-opus-5-5-high");
    expect(antigravityModelId(undefined, undefined)).toBeUndefined();
  });

  it("imports conversations once even when a fork copies its parent's generations", () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "codepal-antigravity-"));
    const root = path.join(tmpDir, ".gemini", "antigravity");
    const conversations = path.join(root, "conversations");
    const workspace = path.join(tmpDir, "workspaces", "agy-app");
    fs.mkdirSync(conversations, { recursive: true });
    fs.mkdirSync(workspace, { recursive: true });
    const createdAt = Date.parse("2026-12-01T08:00:00.000Z");
    const parent = [
      generation({ requestId: "req-a", responseModel: "gemini-4-carbon", stepIndex: 0 }),
      generation({ requestId: "req-b", displayName: "Gemini 4 Neon (High)", stepIndex: 1 }),
    ];
    writeConversation(path.join(conversations, "parent-1.db"), parent, [[0, createdAt], [1, createdAt + 1_000]]);
    writeConversation(
      path.join(conversations, "fork-1.db"),
      [generation({ requestId: "req-a", cascadeId: "parent-1", responseModel: "gemini-4-carbon", stepIndex: 0 })],
      [[0, createdAt]],
    );
    const summaries = new DatabaseSync(path.join(root, "conversation_summaries.db"));
    summaries.exec("CREATE TABLE conversation_summaries (conversation_id TEXT, title TEXT, workspace_uris TEXT)");
    summaries
      .prepare("INSERT INTO conversation_summaries VALUES (?, ?, ?)")
      .run("parent-1", "Fix login", JSON.stringify([`file://${workspace}`]));
    summaries.close();

    const usage = readAntigravityConversationUsage(path.join(conversations, "parent-1.db"), {
      title: "Fix login",
      workspacePath: workspace,
    });
    expect(usage.entries.map((entry) => [entry.model, entry.timestamp])).toEqual([
      ["gemini-4-carbon", createdAt],
      ["gemini-4-neon", createdAt + 1_000],
    ]);
    expect(usage.summary).toMatchObject({ sessionId: "antigravity:parent-1", title: "Fix login", projectName: "agy-app" });

    const store = createHistoryStore({ dbPath: path.join(tmpDir, "history.sqlite") });
    try {
      expect(importAntigravityUsage(store, [root])).toBe(3);
      importAntigravityUsage(store, [root]);
      const byModel = store.getTokenUsageByModel(0, Date.parse("2027-01-01T00:00:00.000Z"));
      expect(byModel.map((row) => [row.agent, row.model, row.requestCount]).sort()).toEqual([
        ["antigravity", "gemini-4-carbon", 1],
        ["antigravity", "gemini-4-neon", 1],
      ]);
    } finally {
      store.close();
    }
  });
});
