import { buildAntigravityEvent } from "./antigravityHook";
import { runBlockingHookFromRaw } from "./blockingHookBridge";
import { isClaudePreToolUsePayload, runClaudeHookPipeline } from "./claudeHook";
import { buildClaudeStatusLineUsageLine } from "./claudeStatusLine";
import { runCodexHookPipeline } from "./codexHook";
import { buildCursorLifecycleEventLine } from "./cursorLifecycleHook";
import { runCodeBuddyHookPipeline } from "./codeBuddyHook";
import { runCursorHookPipeline } from "./cursorHook";
import { sendEventLine } from "./sendEventBridge";

export const HOOK_CLI_NOT_HOOK_MODE = -1;

function readStdinStream(stdin: NodeJS.ReadableStream): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    stdin.on("data", (chunk: string | Buffer) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    stdin.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    stdin.on("error", reject);
  });
}

function formatHookError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

type ParsedArgv =
  | { kind: "none" }
  | { kind: "invalid"; message: string }
  | { kind: "antigravity" }
  | { kind: "claude" }
  | { kind: "claude-statusline" }
  | { kind: "codebuddy" }
  | { kind: "codex"; payloadArg?: string }
  | { kind: "cursor" }
  | { kind: "cursor-lifecycle"; phase: "sessionStart" | "stop" }
  | { kind: "qoder" }
  | { kind: "qwen" }
  | { kind: "factory" }
  | { kind: "send-event" }
  | { kind: "blocking-hook" };

function parseArgv(argv: string[]): ParsedArgv {
  const index = argv.indexOf("--codepal-hook");
  if (index === -1) {
    return { kind: "none" };
  }

  const subcommand = argv[index + 1];
  if (!subcommand) {
    return {
      kind: "invalid",
      message: "codepal-hook: missing subcommand after --codepal-hook",
    };
  }
  if (subcommand === "codebuddy") {
    return { kind: "codebuddy" };
  }
  if (subcommand === "antigravity") {
    return { kind: "antigravity" };
  }
  if (subcommand === "claude") {
    return { kind: "claude" };
  }
  if (subcommand === "claude-statusline") {
    return { kind: "claude-statusline" };
  }
  if (subcommand === "codex") {
    const payloadArg = argv[index + 2];
    return typeof payloadArg === "string" && payloadArg.trim()
      ? { kind: "codex", payloadArg }
      : { kind: "codex" };
  }
  if (subcommand === "cursor") {
    return { kind: "cursor" };
  }
  if (subcommand === "qoder") {
    return { kind: "qoder" };
  }
  if (subcommand === "qwen") {
    return { kind: "qwen" };
  }
  if (subcommand === "factory") {
    return { kind: "factory" };
  }
  if (subcommand === "send-event") {
    return { kind: "send-event" };
  }
  if (subcommand === "blocking-hook") {
    return { kind: "blocking-hook" };
  }
  if (subcommand === "cursor-lifecycle") {
    const phase = argv[index + 2];
    if (!phase) {
      return {
        kind: "invalid",
        message: "codepal-hook: cursor-lifecycle requires sessionStart or stop",
      };
    }
    if (phase !== "sessionStart" && phase !== "stop") {
      return {
        kind: "invalid",
        message: `codepal-hook: unknown cursor-lifecycle phase ${JSON.stringify(phase)}`,
      };
    }
    return { kind: "cursor-lifecycle", phase };
  }
  return {
    kind: "invalid",
    message: `codepal-hook: unknown subcommand ${JSON.stringify(subcommand)}`,
  };
}

export async function runHookCli(
  argv: string[],
  stdin: NodeJS.ReadableStream,
  stdout: NodeJS.WritableStream,
  stderr: NodeJS.WritableStream,
  env: NodeJS.ProcessEnv,
): Promise<number> {
  const parsed = parseArgv(argv);
  if (parsed.kind === "none") {
    return HOOK_CLI_NOT_HOOK_MODE;
  }
  if (parsed.kind === "invalid") {
    stderr.write(`${parsed.message}\n`);
    return 1;
  }

  if (
    env.CODEPAL_CURSOR_QUOTA_LOOKUP === "1" &&
    (parsed.kind === "cursor" || parsed.kind === "cursor-lifecycle" ||
      parsed.kind === "claude" || parsed.kind === "claude-statusline")
  ) {
    return 0; // Cursor can also run Claude-compatible hooks during a quota lookup.
  }

  let rawText: string;
  try {
    rawText = (await readStdinStream(stdin)).trim();
  } catch (error) {
    stderr.write(`codepal-hook: ${formatHookError(error)}\n`);
    return 1;
  }

  if (parsed.kind === "antigravity") {
    try {
      const event = buildAntigravityEvent(JSON.parse(rawText));
      if (event) {
        await sendEventLine(JSON.stringify(event), {
          CODEPAL_SOCKET_PATH: env.CODEPAL_SOCKET_PATH,
          CODEPAL_IPC_HOST: env.CODEPAL_IPC_HOST,
          CODEPAL_IPC_PORT: env.CODEPAL_IPC_PORT,
        });
      }
    } catch {
      // Monitoring is optional, including when CodePal is closed.
    }
    stdout.write("{}\n");
    return 0;
  }

  try {
    if (parsed.kind === "send-event") {
      if (!rawText) {
        throw new Error("send-event: empty payload");
      }
      await sendEventLine(rawText, env);
      return 0;
    }

    if (parsed.kind === "blocking-hook") {
      if (!rawText) {
        throw new Error("blocking-hook: empty payload");
      }
      const line = await runBlockingHookFromRaw(rawText, env);
      if (line !== undefined && line !== "") {
        stdout.write(`${line}\n`);
      }
      return 0;
    }

    if (parsed.kind === "codebuddy") {
      if (!rawText) {
        throw new Error("codeBuddyHook: empty payload");
      }
      const line = await runCodeBuddyHookPipeline(rawText, env);
      if (line !== undefined && line !== "") {
        stdout.write(`${line}\n`);
      }
      return 0;
    }

    if (parsed.kind === "claude") {
      if (!rawText) {
        throw new Error("claudeHook: empty payload");
      }
      // As of v1.1.3 CodePal no longer participates in Claude's PreToolUse
      // approval flow — the hook is no longer registered, and even if it
      // is (stale config, manual edit), we short-circuit here so Claude's
      // native allow/deny prompt stays authoritative.
      if (isClaudePreToolUsePayload(rawText)) {
        return 0;
      }
      const line = await runClaudeHookPipeline(rawText, env);
      if (line) await sendEventLine(line, env);
      return 0;
    }

    if (parsed.kind === "claude-statusline") {
      if (!rawText) {
        throw new Error("claudeStatusLine: empty payload");
      }
      const line = buildClaudeStatusLineUsageLine(rawText, env);
      if (line) {
        await sendEventLine(line, env);
      }
      return 0;
    }

    if (parsed.kind === "codex") {
      const codexPayload = rawText || parsed.payloadArg?.trim() || "";
      if (!codexPayload) {
        throw new Error("codexHook: empty payload");
      }
      const line = await runCodexHookPipeline(codexPayload, env);
      if (line !== undefined && line !== "") {
        stdout.write(`${line}\n`);
      }
      return 0;
    }

    if (parsed.kind === "cursor") {
      if (!rawText) {
        throw new Error("cursorHook: empty payload");
      }
      const line = await runCursorHookPipeline(rawText, env);
      if (line !== undefined && line !== "") {
        stdout.write(`${line}\n`);
      }
      return 0;
    }

    if (parsed.kind === "qoder" || parsed.kind === "qwen" || parsed.kind === "factory") {
      if (!rawText) {
        throw new Error(`${parsed.kind}Hook: empty payload`);
      }
      // Claude-compatible forks share the hook schema. Short-circuit PreToolUse
      // just like Claude (dashboard-only policy — native flow stays authoritative).
      if (isClaudePreToolUsePayload(rawText)) {
        return 0;
      }
      const line = await runClaudeHookPipeline(rawText, env, parsed.kind);
      if (line) await sendEventLine(line, env);
      return 0;
    }

    if (!rawText) {
      throw new Error("cursorLifecycleHook: empty payload");
    }

    let rawObject: Record<string, unknown>;
    try {
      rawObject = JSON.parse(rawText) as Record<string, unknown>;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`cursorLifecycleHook: invalid JSON: ${message}`);
    }

    const line = buildCursorLifecycleEventLine(parsed.phase, rawObject, env);
    await sendEventLine(line, env);
    return 0;
  } catch (error) {
    stderr.write(`codepal-hook: ${formatHookError(error)}\n`);
    return 1;
  }
}
