import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  auditAgentEnvironment,
  extractCodexMcpServersFromToml,
  HIGH_MCP_OVERHEAD_THRESHOLD,
} from "./environmentAuditService";

describe("environmentAuditService", () => {
  const tempDirs: string[] = [];

  function makeTempHome(): string {
    const dir = mkdtempSync(path.join(os.tmpdir(), "codepal-env-audit-"));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("finds the current Antigravity config and still reads the legacy location",()=>{
    const home=makeTempHome();
    for(const folder of ["config","antigravity"]) {
      const dir=path.join(home,".gemini",folder);
      mkdirSync(dir,{recursive:true});
      writeFileSync(path.join(dir,"mcp_config.json"),JSON.stringify({mcpServers:{[folder]:{command:"local-tool"}}}));
    }
    const report=auditAgentEnvironment({homeDir:home});
    expect(report.agents.find(a=>a.agentId==="antigravity")?.mcpServerCount).toBe(2);
  });

  it("discovers agents and MCP servers without leaking secrets, tokens, or env vars", () => {
    const home = makeTempHome();
    mkdirSync(path.join(home, ".claude"), { recursive: true });
    mkdirSync(path.join(home, ".cursor"), { recursive: true });
    mkdirSync(path.join(home, ".codex"), { recursive: true });
    mkdirSync(path.join(home, ".config", "opencode"), { recursive: true });

    writeFileSync(
      path.join(home, ".claude.json"),
      JSON.stringify({
        mcpServers: {
          github: {
            command: "/usr/local/bin/npx",
            args: ["-y", "@modelcontextprotocol/server-github", "--token=ghp_supersecret123"],
            env: { GITHUB_TOKEN: "ghp_supersecret123" },
          },
          remoteDocs: {
            type: "http",
            url: "https://user:pass@mcp.example.com/v1/sse?api_key=sk-secret-999",
            headers: { Authorization: "Bearer secret-bearer" },
          },
        },
      }),
    );
    writeFileSync(path.join(home, ".claude", "CLAUDE.md"), "# Rules");
    writeFileSync(
      path.join(home, ".claude", "settings.json"),
      JSON.stringify({ hooks: { PreToolUse: [{ command: "codepal-send-event" }] } }),
    );

    writeFileSync(
      path.join(home, ".cursor", "mcp.json"),
      JSON.stringify({
        mcpServers: {
          github: { command: "npx", args: ["-y", "@modelcontextprotocol/server-github"] },
        },
      }),
    );

    writeFileSync(
      path.join(home, ".codex", "config.toml"),
      [
        "[mcp_servers.postgres]",
        'command = "uvx"',
        "",
        "[mcp_servers.postgres.env]",
        'DATABASE_URL = "postgres://admin:supersecret@db.local/prod"',
        "",
        '[mcp_servers."linear"]',
        'url = "https://mcp.linear.app/sse?secret=abc"',
        'type = "sse"',
      ].join("\n"),
    );

    writeFileSync(
      path.join(home, ".config", "opencode", "opencode.json"),
      JSON.stringify({
        mcp: {
          playwright: { type: "local", command: ["npx", "@playwright/mcp"] },
        },
      }),
    );

    const report = auditAgentEnvironment({ homeDir: home, now: () => 1_700_000_000_000 });
    expect(report.generatedAt).toBe(1_700_000_000_000);

    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain("ghp_supersecret123");
    expect(serialized).not.toContain("sk-secret-999");
    expect(serialized).not.toContain("secret-bearer");
    expect(serialized).not.toContain("supersecret");
    expect(serialized).not.toContain("user:pass");
    expect(serialized).not.toContain("secret=abc");

    const claude = report.agents.find((a) => a.agentId === "claude");
    expect(claude?.installed).toBe(true);
    expect(claude?.mcpServerCount).toBe(2);
    expect(claude?.hooksConfigured).toBe(true);
    expect(claude?.instructionFiles).toEqual(["~/.claude/CLAUDE.md"]);

    const github = report.mcpServers.find((s) => s.name === "github");
    expect(github?.agents).toEqual(["claude", "cursor"]);
    expect(github?.transport).toBe("stdio");
    expect(github?.targetSummary).toBe("npx @modelcontextprotocol/server-github");

    const remoteDocs = report.mcpServers.find((s) => s.name === "remoteDocs");
    expect(remoteDocs?.transport).toBe("http");
    expect(remoteDocs?.targetSummary).toBe("https://mcp.example.com/v1/sse");

    const linear = report.mcpServers.find((s) => s.name === "linear");
    expect(linear?.transport).toBe("sse");
    expect(linear?.targetSummary).toBe("https://mcp.linear.app/sse");

    const playwright = report.mcpServers.find((s) => s.name === "playwright");
    expect(playwright?.agents).toEqual(["opencode"]);

    expect(report.duplicateMcpServers).toBe(1);
    expect(report.totalMcpServers).toBe(5);
    expect(report.capabilityMatrix.length).toBeGreaterThanOrEqual(8);
  });

  it("flags agents with high MCP overhead when server count meets threshold", () => {
    const home = makeTempHome();
    mkdirSync(path.join(home, ".cursor"), { recursive: true });
    const mcpServers: Record<string, { command: string }> = {};
    for (let i = 0; i < HIGH_MCP_OVERHEAD_THRESHOLD; i++) {
      mcpServers[`server-${i}`] = { command: "node" };
    }
    writeFileSync(path.join(home, ".cursor", "mcp.json"), JSON.stringify({ mcpServers }));

    const report = auditAgentEnvironment({ homeDir: home });
    expect(report.highOverheadAgents).toEqual(["cursor"]);
    expect(report.agents.find((a) => a.agentId === "cursor")?.highMcpOverhead).toBe(true);
  });

  it("ignores disabled entries in Codex TOML", () => {
    const parsed = extractCodexMcpServersFromToml(
      `
[mcp_servers.disabled_srv]
command = "node"
enabled = false

[mcp_servers.active_srv]
command = "npx"
`,
      "~/.codex/config.toml",
    );
    expect(parsed.map((p) => p.name)).toEqual(["active_srv"]);
  });
});
