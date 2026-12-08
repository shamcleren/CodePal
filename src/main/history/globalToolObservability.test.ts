import { describe, expect, it } from "vitest";
import {
  aggregateGlobalToolObservability,
  classifyMcpTool,
} from "./globalToolObservability";

describe("globalToolObservability", () => {
  it("classifies MCP tools across common agent naming formats", () => {
    expect(classifyMcpTool("mcp__playwright__browser_click")).toEqual({
      isMcp: true,
      mcpServer: "playwright",
    });
    expect(classifyMcpTool("mcp_github_create_issue")).toEqual({
      isMcp: true,
      mcpServer: "github",
    });
    expect(classifyMcpTool("linear:list_issues")).toEqual({
      isMcp: true,
      mcpServer: "linear",
    });
    expect(classifyMcpTool("Bash")).toEqual({ isMcp: false });
  });

  it("aggregates paired call/result durations, error rates, and session counts globally", () => {
    const result = aggregateGlobalToolObservability([
      { sessionId: "s1", timestamp: 1000, name: "Bash", phase: "call", tone: "running", callId: "c1" },
      { sessionId: "s1", timestamp: 1500, name: "Bash", phase: "result", tone: "completed", callId: "c1" },
      { sessionId: "s2", timestamp: 2000, name: "Bash", phase: "call", tone: "running", callId: "c2" },
      { sessionId: "s2", timestamp: 4000, name: "Bash", phase: "result", tone: "error", callId: "c2" },
      { sessionId: "s1", timestamp: 3000, name: "mcp__github__search", phase: "call", tone: "running", callId: "m1" },
      { sessionId: "s1", timestamp: 6000, name: "mcp__github__search", phase: "result", tone: "error", callId: "m1" },
    ]);

    expect(result.totalCalls).toBe(3);
    expect(result.totalErrors).toBe(2);
    expect(result.mcpCalls).toBe(1);
    expect(result.mcpErrors).toBe(1);
    expect(result.tools[0]).toMatchObject({
      name: "mcp__github__search",
      calls: 1,
      errors: 1,
      totalMs: 3000,
      p50Ms: 3000,
      isMcp: true,
      mcpServer: "github",
    });
    expect(result.tools[1]).toMatchObject({
      name: "Bash",
      calls: 2,
      errors: 1,
      sessionCount: 2,
      totalMs: 2500,
      p50Ms: 500,
      p95Ms: 2000,
      isMcp: false,
    });
  });
});
