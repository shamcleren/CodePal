import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import { createSessionJumpService, lookupOrcaSessionInDb, type ExecFileLike } from "./sessionJumpService";

function mockExec(
  responder: (file: string, args: readonly string[]) => "ok" | "fail",
): { exec: ExecFileLike; calls: Array<{ file: string; args: readonly string[] }> } {
  const calls: Array<{ file: string; args: readonly string[] }> = [];
  const exec: ExecFileLike = async (file, args) => {
    calls.push({ file, args });
    if (responder(file, args) === "ok") {
      return { stdout: "", stderr: "" };
    }
    throw new Error(`mocked exec failure: ${file} ${args.join(" ")}`);
  };
  return { exec, calls };
}

describe("sessionJumpService", () => {
  it("falls back to app activation when precise jump is unavailable", async () => {
    const activateApp = vi.fn(async () => true);
    const service = createSessionJumpService({
      activateApp,
      findWindow: vi.fn(async () => false),
    });

    const result = await service.jumpTo({
      agent: "claude",
      appName: "Terminal",
      workspacePath: "/tmp/demo",
      fallbackBehavior: "activate_app",
    });

    expect(result).toEqual({ ok: true, mode: "activate_app" });
    expect(activateApp).toHaveBeenCalledWith("Terminal", "/tmp/demo");
  });

  it("uses tmux switch-client when tmuxPane is present", async () => {
    const { exec, calls } = mockExec((file) => (file === "tmux" ? "ok" : "fail"));
    const service = createSessionJumpService({ execFileImpl: exec });

    const result = await service.jumpTo({
      agent: "claude",
      appName: "Terminal",
      tmuxPane: "%42",
      fallbackBehavior: "activate_app",
    });

    expect(result).toEqual({ ok: true, mode: "precise" });
    expect(calls[0]).toEqual({ file: "tmux", args: ["switch-client", "-t", "%42"] });
    expect(calls[1]).toEqual({ file: "tmux", args: ["select-window", "-t", "%42"] });
  });

  it("passes tmuxSocket via -S to tmux", async () => {
    const { exec, calls } = mockExec((file) => (file === "tmux" ? "ok" : "fail"));
    const service = createSessionJumpService({ execFileImpl: exec });

    const result = await service.jumpTo({
      agent: "claude",
      appName: "Terminal",
      tmuxPane: "%7",
      tmuxSocket: "/tmp/tmux-501/default",
      fallbackBehavior: "activate_app",
    });

    expect(result).toEqual({ ok: true, mode: "precise" });
    expect(calls[0].args.slice(0, 4)).toEqual([
      "-S",
      "/tmp/tmux-501/default",
      "switch-client",
      "-t",
    ]);
  });

  it("falls through when tmux switch-client fails and tty is present", async () => {
    const { exec, calls } = mockExec((file, args) => {
      if (file === "tmux") return "fail";
      if (file === "osascript") {
        // Accept the first osascript invocation (iTerm2 branch short-circuits on missing sid, so this is Terminal.app)
        const body = args[1] ?? "";
        if (body.includes(`tell application "Terminal"`)) return "ok";
      }
      return "fail";
    });
    const service = createSessionJumpService({ execFileImpl: exec });

    const result = await service.jumpTo({
      agent: "claude",
      appName: "Terminal",
      tmuxPane: "%99",
      tty: "/dev/ttys004",
      fallbackBehavior: "activate_app",
    });

    expect(result).toEqual({ ok: true, mode: "precise" });
    // First call: tmux switch-client (failed)
    expect(calls[0]).toEqual({ file: "tmux", args: ["switch-client", "-t", "%99"] });
    // Then: osascript Terminal.app by tty (succeeded)
    const osa = calls.find((c) => c.file === "osascript");
    expect(osa).toBeDefined();
    expect(osa!.args[1]).toContain(`tell application "Terminal"`);
    expect(osa!.args[1]).toContain("/dev/ttys004");
  });

  it("uses iTerm2 AppleScript when terminalSessionId is present", async () => {
    const { exec, calls } = mockExec((file, args) => {
      if (file === "osascript") {
        const body = args[1] ?? "";
        if (body.includes(`tell application "iTerm"`)) return "ok";
      }
      return "fail";
    });
    const service = createSessionJumpService({ execFileImpl: exec });

    const result = await service.jumpTo({
      agent: "claude",
      appName: "iTerm",
      terminalSessionId: "w0t0p0:ABCDEF",
      fallbackBehavior: "activate_app",
    });

    expect(result).toEqual({ ok: true, mode: "precise" });
    const osa = calls.find((c) => c.file === "osascript");
    expect(osa!.args[1]).toContain(`tell application "iTerm"`);
    expect(osa!.args[1]).toContain("w0t0p0:ABCDEF");
  });

  it("uses `wezterm cli activate-pane` when weztermPane is present", async () => {
    const { exec, calls } = mockExec((file) => {
      if (file === "wezterm") return "ok";
      if (file === "osascript") return "ok";
      return "fail";
    });
    const service = createSessionJumpService({ execFileImpl: exec });

    const result = await service.jumpTo({
      agent: "claude",
      appName: "WezTerm",
      weztermPane: "12",
      fallbackBehavior: "activate_app",
    });

    expect(result).toEqual({ ok: true, mode: "precise" });
    expect(calls[0]).toEqual({
      file: "wezterm",
      args: ["cli", "activate-pane", "--pane-id", "12"],
    });
    // After CLI succeeds we activate the WezTerm app to make sure it's frontmost.
    const osa = calls.find((c) => c.file === "osascript");
    expect(osa).toBeDefined();
    expect(osa!.args[1]).toContain(`tell application "WezTerm"`);
  });

  it("falls through when wezterm CLI is missing and lets app activation handle it", async () => {
    const { exec, calls } = mockExec((file) => (file === "open" ? "ok" : "fail"));
    const service = createSessionJumpService({ execFileImpl: exec });

    const result = await service.jumpTo({
      agent: "claude",
      appName: "WezTerm",
      weztermPane: "7",
      fallbackBehavior: "activate_app",
    });

    expect(result).toEqual({ ok: true, mode: "activate_app" });
    // We did try wezterm — it just failed, so we continued through the fallback chain.
    expect(calls.some((c) => c.file === "wezterm")).toBe(true);
  });

  it("uses `kitten @ focus-window` when kittyWindow is present", async () => {
    const { exec, calls } = mockExec((file) => {
      if (file === "kitten") return "ok";
      if (file === "osascript") return "ok";
      return "fail";
    });
    const service = createSessionJumpService({ execFileImpl: exec });

    const result = await service.jumpTo({
      agent: "claude",
      appName: "kitty",
      kittyWindow: "7",
      fallbackBehavior: "activate_app",
    });

    expect(result).toEqual({ ok: true, mode: "precise" });
    expect(calls[0]).toEqual({
      file: "kitten",
      args: ["@", "focus-window", "--match", "id:7"],
    });
    const osa = calls.find((c) => c.file === "osascript");
    expect(osa?.args[1]).toContain(`tell application "kitty"`);
  });

  it("returns activate_app when every precise strategy misses", async () => {
    const { exec } = mockExec((file) => (file === "open" ? "ok" : "fail"));
    const service = createSessionJumpService({ execFileImpl: exec });

    const result = await service.jumpTo({
      agent: "claude",
      appName: "Terminal",
      workspacePath: "/tmp/demo",
      tmuxPane: "%1",
      tty: "/dev/ttys001",
      fallbackBehavior: "activate_app",
    });

    expect(result).toEqual({ ok: true, mode: "activate_app" });
  });

  it("uses codex://threads/<uuid> deep-link for precise Codex session jump", async () => {
    const { exec, calls } = mockExec((file) => (file === "open" ? "ok" : "fail"));
    const service = createSessionJumpService({ execFileImpl: exec });

    const threadId = "019d5259-c667-7f20-8671-cfef325536d3";
    const result = await service.jumpTo({
      agent: "codex",
      appName: "Codex",
      workspacePath: "/Users/dev/codepal",
      sessionId: `codex:${threadId}`,
      fallbackBehavior: "activate_app",
    });

    expect(result).toEqual({ ok: true, mode: "precise" });
    expect(calls).toEqual([
      {
        file: "open",
        args: [`codex://threads/${threadId}`],
      },
    ]);
  });

  it("prefers tmux pane over Codex deep-link when terminal pane context exists", async () => {
    const { exec, calls } = mockExec((file) => (file === "tmux" ? "ok" : "fail"));
    const service = createSessionJumpService({ execFileImpl: exec });

    const result = await service.jumpTo({
      agent: "codex",
      appName: "Terminal",
      tmuxPane: "%9",
      sessionId: "019d5259-c667-7f20-8671-cfef325536d3",
      fallbackBehavior: "activate_app",
    });

    expect(result).toEqual({ ok: true, mode: "precise" });
    expect(calls[0]).toEqual({ file: "tmux", args: ["switch-client", "-t", "%9"] });
    expect(calls.some((c) => c.args.some((a) => a.startsWith("codex://")))).toBe(false);
  });

  it("ignores non-UUID Codex session IDs and falls back to Codex/ChatGPT app activation", async () => {
    const { exec, calls } = mockExec((file, args) => {
      if (file === "open" && args[0] === "-a" && args[1] === "ChatGPT") return "ok";
      return "fail";
    });
    const service = createSessionJumpService({ execFileImpl: exec });

    const result = await service.jumpTo({
      agent: "codex",
      appName: "Codex",
      sessionId: "../not-a-uuid",
      fallbackBehavior: "activate_app",
    });

    expect(result).toEqual({ ok: true, mode: "activate_app" });
    expect(calls.some((c) => c.args.some((a) => a.startsWith("codex://")))).toBe(false);
    expect(calls.at(-1)).toEqual({ file: "open", args: ["-a", "ChatGPT"] });
  });

  it("activates the outer terminal emulator after tmux switch-client", async () => {
    const { exec, calls } = mockExec((file) =>
      file === "tmux" || file === "open" ? "ok" : "fail",
    );
    const service = createSessionJumpService({ execFileImpl: exec });

    const result = await service.jumpTo({
      agent: "claude",
      appName: "iTerm.app",
      tmuxPane: "%42",
      fallbackBehavior: "activate_app",
    });

    expect(result).toEqual({ ok: true, mode: "precise" });
    expect(calls[0]).toEqual({ file: "tmux", args: ["switch-client", "-t", "%42"] });
    expect(calls[1]).toEqual({ file: "tmux", args: ["select-window", "-t", "%42"] });
    expect(calls[2]).toEqual({ file: "tmux", args: ["select-pane", "-t", "%42"] });
    expect(calls.some((c) => c.file === "open" && c.args[0] === "-a" && c.args[1] === "iTerm")).toBe(
      true,
    );
  });

  it("falls back to CodeBuddy CN when CodeBuddy app bundle is named CodeBuddy CN", async () => {
    const { exec, calls } = mockExec((file, args) => {
      if (file === "open" && args[0] === "-a" && args[1] === "CodeBuddy CN") return "ok";
      return "fail";
    });
    const service = createSessionJumpService({
      execFileImpl: exec,
      pathExists: () => true,
    });

    const result = await service.jumpTo({
      agent: "codebuddy",
      appName: "CodeBuddy",
      workspacePath: "/Users/dev/codepal",
      fallbackBehavior: "activate_app",
    });

    expect(result).toEqual({ ok: true, mode: "activate_app" });
    expect(calls.at(-1)).toEqual({
      file: "open",
      args: ["-a", "CodeBuddy CN", "/Users/dev/codepal"],
    });
  });

  it("activates Antigravity cleanly without passing a folder to open -a", async () => {
    const { exec, calls } = mockExec((file, args) => {
      if (file === "open" && args[0] === "-a" && args[1] === "Antigravity" && args.length === 2) {
        return "ok";
      }
      return "fail";
    });
    const service = createSessionJumpService({
      execFileImpl: exec,
      pathExists: () => true,
    });

    const result = await service.jumpTo({
      agent: "antigravity",
      appName: "Antigravity",
      workspacePath: "/Users/dev/CodePal",
      fallbackBehavior: "activate_app",
    });

    expect(result).toEqual({ ok: true, mode: "activate_app" });
    expect(calls.some((c) => c.file === "open" && c.args.length > 2)).toBe(false);
    expect(calls.at(-1)).toEqual({ file: "open", args: ["-a", "Antigravity"] });
  });

  it("discovers a live Claude CLI process TTY by workspacePath and focuses its terminal tab", async () => {
    const calls: Array<{ file: string; args: readonly string[] }> = [];
    const exec: ExecFileLike = async (file, args) => {
      calls.push({ file, args });
      if (file === "ps") {
        return {
          stdout: "4201 s007 /usr/local/bin/claude --resume\n9999 ?? /Applications/CodePal.app/CodePal\n",
          stderr: "",
        };
      }
      if (file === "lsof") {
        return {
          stdout: "p4201\nn/Users/dev/codepal\n",
          stderr: "",
        };
      }
      if (file === "osascript" && (args[1] ?? "").includes(`tell application "Terminal"`)) {
        return { stdout: "found\n", stderr: "" };
      }
      throw new Error(`mock fail: ${file}`);
    };

    const service = createSessionJumpService({ execFileImpl: exec });
    const result = await service.jumpTo({
      agent: "claude",
      workspacePath: "/Users/dev/codepal",
      fallbackBehavior: "activate_app",
    });

    expect(result).toEqual({ ok: true, mode: "precise" });
    const osa = calls.find(
      (c) => c.file === "osascript" && (c.args[1] ?? "").includes(`tell application "Terminal"`),
    );
    expect(osa?.args[1]).toContain("/dev/ttys007");
  });

  it("activates the Orca worktree and Orca app instead of standalone Codex/Antigravity for Orca-hosted worktree sessions", async () => {
    const { exec, calls } = mockExec(() => "ok");
    const service = createSessionJumpService({
      execFileImpl: exec,
      pathExists: (p) => p === "/Applications/Orca.app/Contents/Resources/bin/orca",
      resolveOrcaSession: () => ({
        orcaSessionId: "f1e3e801-20b1-4d24-9f97-91c59e2eccf5",
        workspaceId: "repo-1::/Users/dev/CodePal/codepal",
        workspaceKind: "git-worktree",
      }),
    });

    const result = await service.jumpTo({
      agent: "antigravity",
      appName: "Antigravity",
      sessionId: "antigravity:a09c10e2-e0cc-48e0-a22e-0da56bd99729",
      workspacePath: "/Users/dev/CodePal/codepal",
      fallbackBehavior: "activate_app",
    });

    expect(result).toEqual({ ok: true, mode: "precise" });
    expect(calls[0]).toEqual({
      file: "/Applications/Orca.app/Contents/Resources/bin/orca",
      args: ["worktree", "activate", "--worktree", "id:repo-1::/Users/dev/CodePal/codepal", "--json"],
    });
    expect(calls[1]).toEqual({ file: "open", args: ["-a", "Orca"] });
    expect(calls.some((c) => c.args.includes("Antigravity"))).toBe(false);
  });

  it("activates Orca app instead of codex:// deep-link for Orca folder/bot sessions", async () => {
    const { exec, calls } = mockExec(() => "ok");
    const service = createSessionJumpService({
      execFileImpl: exec,
      resolveOrcaSession: () => ({
        orcaSessionId: "29875ede-4320-4777-adbe-671196196a64",
        workspaceId: "folder:58efcf67-1ec8-42d4-a4c2-b1732ee2892a",
        workspaceKind: "folder",
      }),
    });

    const result = await service.jumpTo({
      agent: "codex",
      appName: "Codex",
      sessionId: "01a2b02c-92bf-7a51-a905-a70216224ee2",
      conversationId: "01a2b02c-92bf-7a51-a905-a70216224ee2",
      fallbackBehavior: "activate_app",
    });

    expect(result).toEqual({ ok: true, mode: "activate_app" });
    expect(calls).toEqual([{ file: "open", args: ["-a", "Orca"] }]);
  });

  it("resolves native thread/session IDs from Orca agent-session-domain.db read-only", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "codepal-orca-jump-"));
    const dbPath = path.join(tmpDir, "agent-session-domain.db");
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE agent_session_records (
        session_id TEXT PRIMARY KEY,
        record_json TEXT NOT NULL
      );
    `);
    db.prepare("INSERT INTO agent_session_records (session_id, record_json) VALUES (?, ?)").run(
      "orca-sess-1",
      JSON.stringify({
        sessionId: "orca-sess-1",
        location: { workspaceId: "repo-1::/Users/dev/app", workspaceKind: "git-worktree" },
        providerHandleChain: [{ handle: { threadId: "01a2b02c-92bf-7a51-a905-a70216224ee2" } }],
      }),
    );
    db.close();

    try {
      expect(lookupOrcaSessionInDb(dbPath, ["01a2b02c-92bf-7a51-a905-a70216224ee2"])).toEqual({
        orcaSessionId: "orca-sess-1",
        workspaceId: "repo-1::/Users/dev/app",
        workspaceKind: "git-worktree",
      });
      expect(lookupOrcaSessionInDb(dbPath, ["non-existent-id"])).toBeNull();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
