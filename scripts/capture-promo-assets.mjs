#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { _electron as electron } from "playwright";

const repoRoot = process.cwd();
const outDir = path.join(repoRoot, "docs", "assets");
const remotionPublicScreensDir = path.join(
  repoRoot,
  "promo",
  "remotion-codepal",
  "public",
  "screens",
);
const walkthroughDir = path.join(outDir, "walkthrough");
const captureViewport = { width: 1120, height: 920 };

const blockedTerms = [
  os.userInfo().username,
  "/Users/",
  "/private/var/",
  "codepal-promo-",
  "sk-",
  "api_key",
  "token:",
  "Authorization",
  "Bearer ",
  "tencent.sso",
  "cursor.com/api/dashboard",
  "ghp_",
];

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : null;
      server.close(() => {
        if (port) {
          resolve(port);
        } else {
          reject(new Error("Unable to allocate a TCP port"));
        }
      });
    });
  });
}

function waitForTcpListener(host, port) {
  const deadline = Date.now() + 8_000;
  return new Promise((resolve, reject) => {
    const tryConnect = () => {
      const socket = net.connect({ host, port }, () => {
        socket.end();
        resolve();
      });
      socket.once("error", () => {
        socket.destroy();
        if (Date.now() >= deadline) {
          reject(new Error(`Timed out waiting for CodePal IPC listener at ${host}:${port}`));
          return;
        }
        setTimeout(tryConnect, 50);
      });
    };
    tryConnect();
  });
}

async function sendStatusChange(payload, target) {
  const body = `${JSON.stringify(payload)}\n`;
  await new Promise((resolve, reject) => {
    const client = net.connect(target, () => {
      client.write(body, (writeErr) => {
        if (writeErr) {
          client.destroy();
          reject(writeErr);
          return;
        }
        client.end();
        resolve();
      });
    });
    client.once("error", reject);
  });
}

function createSyntheticGitRepo(repoDir, branch, commits) {
  fsSync.mkdirSync(repoDir, { recursive: true });
  const git = (args) =>
    execFileSync("git", ["-c", "commit.gpgsign=false", "-c", "user.name=Demo Dev", "-c", "user.email=demo@example.invalid", ...args], {
      cwd: repoDir,
      stdio: "pipe",
      env: {
        ...process.env,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_AUTHOR_NAME: "Demo Dev",
        GIT_AUTHOR_EMAIL: "demo@example.invalid",
        GIT_COMMITTER_NAME: "Demo Dev",
        GIT_COMMITTER_EMAIL: "demo@example.invalid",
      },
    });
  git(["init", "-b", branch]);
  for (const commit of commits) {
    const filePath = path.join(repoDir, commit.file);
    fsSync.mkdirSync(path.dirname(filePath), { recursive: true });
    fsSync.writeFileSync(filePath, commit.content, "utf8");
    git(["add", "."]);
    git(["commit", "-m", commit.message]);
  }
}

function ensureHistoryDb(dbPath) {
  fsSync.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      tool TEXT NOT NULL,
      status TEXT NOT NULL,
      title TEXT,
      latest_task TEXT,
      model TEXT,
      model_source TEXT,
      updated_at INTEGER NOT NULL,
      last_user_message_at INTEGER,
      has_pending_actions INTEGER NOT NULL DEFAULT 0,
      project_path TEXT,
      project_name TEXT
    );

    CREATE TABLE IF NOT EXISTS session_activity_items (
      insert_seq INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      timestamp INTEGER NOT NULL,
      kind TEXT NOT NULL,
      source TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      tone TEXT,
      tool_name TEXT,
      tool_phase TEXT,
      meta_json TEXT,
      UNIQUE (session_id, item_id),
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS session_event_debug (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL,
      timestamp INTEGER NOT NULL,
      tool TEXT NOT NULL,
      status TEXT NOT NULL,
      event_type TEXT,
      raw_subset_json TEXT NOT NULL,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS history_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS token_usage (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL,
      agent TEXT NOT NULL,
      model TEXT,
      timestamp INTEGER NOT NULL,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      cache_read_tokens INTEGER NOT NULL DEFAULT 0,
      cache_creation_tokens INTEGER NOT NULL DEFAULT 0,
      reasoning_tokens INTEGER NOT NULL DEFAULT 0,
      source_kind TEXT,
      source_key TEXT,
      project_path TEXT,
      project_name TEXT,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS model_pricing (
      model_id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      input_per_million TEXT NOT NULL,
      output_per_million TEXT NOT NULL,
      cache_read_per_million TEXT NOT NULL DEFAULT '0',
      cache_creation_per_million TEXT NOT NULL DEFAULT '0',
      is_current INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS model_pricing_history (
      model_id TEXT NOT NULL,
      display_name TEXT NOT NULL,
      effective_from INTEGER NOT NULL,
      input_per_million TEXT NOT NULL,
      output_per_million TEXT NOT NULL,
      cache_read_per_million TEXT NOT NULL DEFAULT '0',
      cache_creation_per_million TEXT NOT NULL DEFAULT '0',
      change_kind TEXT,
      note TEXT,
      is_current INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (model_id, effective_from)
    );

    CREATE TABLE IF NOT EXISTS quota_samples (
      provider TEXT NOT NULL,
      window_id TEXT NOT NULL,
      label TEXT NOT NULL,
      remaining_percent REAL NOT NULL,
      reset_at INTEGER,
      sampled_at INTEGER NOT NULL,
      PRIMARY KEY (provider, window_id, sampled_at)
    );

    CREATE INDEX IF NOT EXISTS idx_token_usage_ts ON token_usage (timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_token_usage_agent_ts ON token_usage (agent, timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_token_usage_project_ts ON token_usage (project_path, timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_quota_samples_sampled_at ON quota_samples (sampled_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_token_usage_source_key
      ON token_usage (agent, source_key)
      WHERE source_key IS NOT NULL;
  `);
  return db;
}

function seedHistory(db, now, repos, zh) {
  const sessions = [
    {
      id: "promo-codex-checkout",
      agent: "codex",
      model: "gpt-5.4",
      title: zh ? "优化结账页批量查询与缓存" : "Optimize checkout query batching",
      projectPath: repos.atlas,
      projectName: "atlas-web",
      input: 142_000,
      output: 38_000,
      cacheRead: 420_000,
      ts: now - 22 * 60_000,
    },
    {
      id: "promo-claude-diagnostics",
      agent: "claude",
      model: "claude-sonnet-4-6",
      title: zh ? "补充订阅额度燃速与耗尽预测" : "Add quota burn-rate pacing forecast",
      projectPath: repos.codepal,
      projectName: "codepal-lab",
      input: 118_000,
      output: 31_000,
      cacheRead: 680_000,
      ts: now - 65 * 60_000,
    },
    {
      id: "promo-cursor-search",
      agent: "cursor",
      model: "claude-opus-4-6",
      title: zh ? "接入 SQLite FTS5 全文记忆检索" : "Wire FTS5 full-text memory search",
      projectPath: repos.codepal,
      projectName: "codepal-lab",
      input: 88_000,
      output: 24_000,
      cacheRead: 310_000,
      ts: now - 3 * 60 * 60_000,
    },
    {
      id: "promo-antigravity-audit",
      agent: "antigravity",
      model: "gemini-2.5-pro",
      title: zh ? "审计跨仓库 MCP Server 上下文开销" : "Audit MCP server overhead across repos",
      projectPath: repos.ops,
      projectName: "ops-kit",
      input: 96_000,
      output: 21_000,
      cacheRead: 240_000,
      ts: now - 5 * 60 * 60_000,
    },
    {
      id: "promo-opencode-tests",
      agent: "opencode",
      model: "claude-sonnet-4-6",
      title: zh ? "稳定分页与历史回归 E2E 测试" : "Stabilize E2E pagination coverage",
      projectPath: repos.atlas,
      projectName: "atlas-web",
      input: 52_000,
      output: 14_000,
      cacheRead: 165_000,
      ts: now - 26 * 60 * 60_000,
    },
  ];

  const insertSession = db.prepare(`
    INSERT INTO sessions (
      id, tool, status, title, latest_task, model, model_source, updated_at,
      last_user_message_at, has_pending_actions, project_path, project_name
    ) VALUES (?, ?, 'completed', ?, ?, ?, 'token-usage', ?, ?, 0, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      latest_task = excluded.latest_task,
      model = excluded.model,
      updated_at = excluded.updated_at,
      project_path = excluded.project_path,
      project_name = excluded.project_name
  `);
  const insertUsage = db.prepare(`
    INSERT INTO token_usage (
      session_id, agent, model, timestamp, input_tokens, output_tokens,
      cache_read_tokens, cache_creation_tokens, reasoning_tokens, source_kind,
      source_key, project_path, project_name
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 'promo-synthetic', ?, ?, ?)
  `);
  const insertActivity = db.prepare(`
    INSERT INTO session_activity_items (
      item_id, session_id, timestamp, kind, source, title, body, tone, tool_name, tool_phase, meta_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const row of sessions) {
    insertSession.run(
      row.id,
      row.agent,
      row.title,
      row.title,
      row.model,
      row.ts,
      row.ts - 16 * 60_000,
      row.projectPath,
      row.projectName,
    );
    insertUsage.run(
      row.id,
      row.agent,
      row.model,
      row.ts,
      row.input,
      row.output,
      row.cacheRead,
      `${row.id}-u1`,
      row.projectPath,
      row.projectName,
    );
    insertUsage.run(
      row.id,
      row.agent,
      row.model,
      row.ts - 8 * 60_000,
      Math.round(row.input * 0.45),
      Math.round(row.output * 0.45),
      Math.round(row.cacheRead * 0.55),
      `${row.id}-u2`,
      row.projectPath,
      row.projectName,
    );
  }

  // Vary usage by project over a full week, including days without recent sessions.
  const week = [1.1, 0.7, 1.55, 0.5, 1.3, 0.85];
  for (const [index, row] of sessions.entries()) {
    for (let day = 1; day <= week.length; day++) {
      const weight = week[(day + index) % week.length];
      const time = new Date(now);
      time.setDate(time.getDate() - day);
      time.setHours(9 + index, 30, 0, 0);
      insertUsage.run(
        row.id, row.agent, row.model, time.getTime(),
        Math.round(row.input * weight), Math.round(row.output * weight), Math.round(row.cacheRead * weight),
        `${row.id}-day-${day}`, row.projectPath, row.projectName,
      );
    }
  }

  // Seed tool calls & MCP spans for Global Tool & MCP Observability
  const toolSpans = [
    ["promo-claude-diagnostics", "mcp__github__list_prs", 1840, false],
    ["promo-claude-diagnostics", "mcp__github__list_prs", 2120, false],
    ["promo-claude-diagnostics", "mcp__github__get_pr_diff", 3290, true],
    ["promo-antigravity-audit", "mcp__postgres__query", 1420, false],
    ["promo-antigravity-audit", "mcp__postgres__query", 1680, false],
    ["promo-codex-checkout", "Bash", 4200, false],
    ["promo-codex-checkout", "Bash", 3850, false],
    ["promo-codex-checkout", "Edit", 340, false],
    ["promo-cursor-search", "Read", 190, false],
    ["promo-cursor-search", "Grep", 480, false],
    ["promo-opencode-tests", "Bash", 5100, true],
  ];
  toolSpans.forEach(([sessionId, toolName, durationMs, isError], idx) => {
    const startTs = now - (idx + 2) * 120_000;
    const callId = `promo-call-${idx}`;
    insertActivity.run(
      `${callId}-call`,
      sessionId,
      startTs,
      "tool",
      "tool",
      toolName,
      `Running ${toolName}`,
      "running",
      toolName,
      "call",
      JSON.stringify({ callId }),
    );
    insertActivity.run(
      `${callId}-res`,
      sessionId,
      startTs + durationMs,
      "tool",
      "tool",
      toolName,
      isError ? "Command exited with status 1" : "Completed successfully",
      isError ? "error" : "completed",
      toolName,
      "result",
      JSON.stringify({ callId }),
    );
  });

  const pricing = [
    ["gpt-5.4", "GPT-5.4", "2.50", "15.00", "0.25", "0"],
    ["claude-sonnet-4-6", "Claude Sonnet 4.6", "3.00", "15.00", "0.30", "3.75"],
    ["claude-opus-4-6", "Claude Opus 4.6", "5.00", "25.00", "0.50", "6.25"],
    ["gemini-2.5-pro", "Gemini 2.5 Pro", "1.25", "10.00", "0.31", "0"],
  ];
  const insertPricing = db.prepare(`
    INSERT INTO model_pricing (
      model_id, display_name, input_per_million, output_per_million,
      cache_read_per_million, cache_creation_per_million, is_current
    ) VALUES (?, ?, ?, ?, ?, ?, 1)
    ON CONFLICT(model_id) DO UPDATE SET display_name = excluded.display_name
  `);
  const insertPricingHistory = db.prepare(`
    INSERT INTO model_pricing_history (
      model_id, display_name, effective_from, input_per_million, output_per_million,
      cache_read_per_million, cache_creation_per_million, change_kind, note, is_current
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'initial', 'Synthetic demo rate', 1)
    ON CONFLICT(model_id, effective_from) DO NOTHING
  `);
  for (const row of pricing) {
    insertPricing.run(...row);
    insertPricingHistory.run(row[0], row[1], now - 30 * 24 * 60 * 60_000, row[2], row[3], row[4], row[5]);
  }

  // Seed 24h quota samples for burn-rate pacing & trend chart
  const insertQuotaSample = db.prepare(`
    INSERT OR REPLACE INTO quota_samples (
      provider, window_id, label, remaining_percent, reset_at, sampled_at
    ) VALUES (?, ?, ?, ?, ?, ?)
  `);
  const reset5h = now + 2.5 * 60 * 60_000;
  const reset7d = now + 4 * 24 * 60 * 60_000;
  const quotaSeries = [
    { provider: "claude", windowId: "claude:5h", label: "Claude · 5h", start: 94, end: 64, resetAt: reset5h },
    { provider: "codex", windowId: "codex:primary", label: "Codex · 5h", start: 92, end: 78, resetAt: reset5h },
    { provider: "codex", windowId: "codex:secondary", label: "Codex · 7d", start: 88, end: 56, resetAt: reset7d },
    { provider: "antigravity", windowId: "gemini", label: "Gemini · 7d", start: 99, end: 82, resetAt: reset7d },
    { provider: "cursor", windowId: "included-total", label: "Total", start: 93, end: 72, resetAt: reset7d },
  ];
  for (const series of quotaSeries) {
    const steps = series.resetAt === reset5h ? 8 : 48;
    for (let i = 0; i <= steps; i++) {
      const ratio = i / steps;
      const sampledAt = now - (steps - i) * 30 * 60_000;
      // Model a sustained burst near the end of the window.
      const consumed = series.provider === "antigravity" ? ratio ** 4 : ratio;
      const remaining = Math.round(series.start + (series.end - series.start) * consumed);
      insertQuotaSample.run(
        series.provider,
        series.windowId,
        series.label,
        remaining,
        series.resetAt,
        sampledAt,
      );
    }
  }

  db.prepare(`
    INSERT INTO history_meta (key, value)
    VALUES ('usageImport.completedAt', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(String(now - 5_000));
}

function liveSessionPayloads(now, repos, zh) {
  return [
    {
      type: "status_change",
      sessionId: "promo-live-codex",
      tool: "codex",
      status: "running",
      title: zh ? "优化结账页查询合并与缓存" : "Optimize checkout query batching",
      task: zh ? "合并配送与价格查询并验证首屏耗时" : "Merged shipping & pricing queries; verifying latency",
      timestamp: now - 4_000,
      meta: {
        model: "gpt-5.4",
        input_tokens: 46_000,
        output_tokens: 11_200,
        cached_input_tokens: 128_000,
        context: { used: 62_000, max: 128_000 },
        projectPath: repos.atlas,
        projectName: "atlas-web",
      },
      activityItems: [
        {
          id: "promo-live-codex-user",
          kind: "message",
          source: "user",
          title: "User",
          body: zh ? "合并结账页的重复查询，补充集成测试。" : "Batch redundant checkout queries and add integration tests.",
          timestamp: now - 38_000,
        },
        {
          id: "promo-live-codex-tool",
          kind: "tool",
          source: "tool",
          title: "npm test",
          body: zh ? "正在运行结账页回归测试…" : "Running checkout integration test suite…",
          tone: "running",
          toolName: "npm test",
          toolPhase: "call",
          timestamp: now - 16_000,
        },
      ],
    },
    {
      type: "status_change",
      sessionId: "promo-live-claude",
      tool: "claude",
      status: "waiting",
      title: zh ? "实现订阅额度燃速预测与通知" : "Add quota burn-rate pacing & alerts",
      task: zh ? "等待确认低额度阈值配置" : "Waiting for confirmation on low-quota threshold defaults",
      timestamp: now - 52_000,
      meta: {
        model: "claude-sonnet-4-6",
        input_tokens: 108_000,
        output_tokens: 19_400,
        cached_input_tokens: 210_000,
        context: { used: 176_000, max: 200_000 },
        projectPath: repos.codepal,
        projectName: "codepal-lab",
      },
      activityItems: [
        {
          id: "promo-live-claude-assistant",
          kind: "message",
          source: "assistant",
          title: "Assistant",
          body: zh
            ? "已完成燃速计算与单测，等待你确认默认告警阈值。"
            : "Burn-rate estimator and unit tests pass; awaiting your confirmation on alert defaults.",
          timestamp: now - 55_000,
        },
      ],
    },
    {
      type: "status_change",
      sessionId: "promo-live-cursor",
      tool: "cursor",
      status: "completed",
      title: zh ? "接入 FTS5 全文记忆搜索面板" : "Wire FTS5 full-text memory search",
      task: zh ? "⌘K 检索与单测均已通过" : "⌘K palette search and unit tests passed",
      timestamp: now - 7 * 60_000,
      meta: {
        model: "claude-opus-4-6",
        input_tokens: 34_000,
        output_tokens: 8_400,
        cached_input_tokens: 92_000,
        context: { used: 48_000, max: 200_000 },
        projectPath: repos.codepal,
        projectName: "codepal-lab",
      },
      activityItems: [
        {
          id: "promo-live-cursor-res",
          kind: "tool",
          source: "tool",
          title: "vitest run",
          body: zh ? "所有全文检索单测通过。" : "All FTS5 memory search tests passed.",
          tone: "completed",
          toolName: "vitest",
          toolPhase: "result",
          timestamp: now - 7 * 60_000,
        },
      ],
    },
    {
      type: "status_change",
      sessionId: "promo-live-antigravity",
      tool: "antigravity",
      status: "running",
      title: zh ? "巡检本机 MCP Server 上下文开销" : "Audit local MCP server context overhead",
      task: zh ? "正在校验跨工具去重逻辑" : "Validating deduplication across agent configs",
      timestamp: now - 14_000,
      meta: {
        model: "gemini-2.5-pro",
        input_tokens: 28_000,
        output_tokens: 6_100,
        cached_input_tokens: 64_000,
        context: { used: 42_000, max: 200_000 },
        projectPath: repos.ops,
        projectName: "ops-kit",
      },
      activityItems: [
        {
          id: "promo-live-ag-tool",
          kind: "tool",
          source: "tool",
          title: "mcp__github__list_prs",
          body: zh ? "读取仓库只读配置摘要" : "Inspecting read-only MCP config summaries",
          tone: "running",
          toolName: "mcp__github__list_prs",
          toolPhase: "call",
          timestamp: now - 14_000,
        },
      ],
    },
    {
      type: "status_change",
      sessionId: "promo-live-opencode",
      tool: "opencode",
      status: "error",
      title: zh ? "排查 macOS 打包签名校验失败" : "Fix macOS signing verification failure",
      task: zh ? "构建脚本在 codesign 步骤退出" : "Build script exited during codesign verification",
      timestamp: now - 12 * 60_000,
      meta: {
        model: "claude-sonnet-4-6",
        input_tokens: 29_000,
        output_tokens: 4_800,
        cached_input_tokens: 18_000,
        context: { used: 51_000, max: 200_000 },
        projectPath: repos.atlas,
        projectName: "atlas-web",
      },
      activityItems: [
        {
          id: "promo-live-oc-err",
          kind: "tool",
          source: "tool",
          title: "codesign --verify",
          body: "sealed resource is missing or invalid",
          tone: "error",
          toolName: "codesign",
          toolPhase: "result",
          timestamp: now - 12 * 60_000,
        },
      ],
    },
  ];
}

async function copyToRemotionPublic(filename) {
  const source = path.join(outDir, filename);
  const target = path.join(remotionPublicScreensDir, filename);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.copyFile(source, target);
}

async function assertNoSensitiveText(page, label) {
  const text = await page.locator("body").innerText();
  const lower = text.toLowerCase();
  const hit = blockedTerms.find((term) => term && lower.includes(term.toLowerCase()));
  if (hit) {
    throw new Error(`Sensitive term "${hit}" detected before capturing ${label}`);
  }
}

async function capturePage(page, filename, { copyRemotion = true } = {}) {
  await page.mouse.move(1, 1);
  await page.evaluate(() => document.fonts.ready);
  await assertNoSensitiveText(page, filename);
  await fs.mkdir(path.dirname(path.join(outDir, filename)), { recursive: true });
  await page.screenshot({
    path: path.join(outDir, filename),
    animations: "disabled",
  });
  if (copyRemotion) {
    await copyToRemotionPublic(filename);
  }
}

async function setupMockEnvironment(homeDir, userDataPath, locale, now) {
  const repos = {
    atlas: path.join(homeDir, "Projects", "atlas-web"),
    codepal: path.join(homeDir, "Projects", "codepal-lab"),
    ops: path.join(homeDir, "Projects", "ops-kit"),
  };

  createSyntheticGitRepo(repos.atlas, "feat/checkout-batch", [
    {
      file: "src/checkout.ts",
      content: Array.from({ length: 24 }, (_, i) => `export const step${i + 1} = ${i + 1};`).join("\n") + "\n",
      message: "feat: batch shipping and pricing queries",
    },
    {
      file: "src/checkout.test.ts",
      content: Array.from({ length: 18 }, (_, i) => `export const check${i + 1} = true;`).join("\n") + "\n",
      message: "test: add checkout query batching coverage",
    },
  ]);
  createSyntheticGitRepo(repos.codepal, "feat/mission-control", [
    {
      file: "src/pacing.ts",
      content: Array.from({ length: 32 }, (_, i) => `export const rate${i + 1} = ${(i + 1) * 0.5};`).join("\n") + "\n",
      message: "feat: compute deterministic quota burn rate",
    },
    {
      file: "src/search.ts",
      content: Array.from({ length: 26 }, (_, i) => `export const token${i + 1} = "fts";`).join("\n") + "\n",
      message: "feat: index activity transcripts with SQLite FTS5",
    },
  ]);
  createSyntheticGitRepo(repos.ops, "chore/mcp-audit", [
    {
      file: "audit.json",
      content: JSON.stringify({ servers: ["github", "postgres", "filesystem"], redacted: true, highOverheadThreshold: 8 }, null, 2) + "\n",
      message: "chore: add read-only MCP config inventory",
    },
    {
      file: "matrix.json",
      content: JSON.stringify({ agents: 8, readOnly: true }, null, 2) + "\n",
      message: "chore: record agent capability matrix metadata",
    },
  ]);

  // Dummy non-secret agent configs for Read-Only Agent Environment Auditor
  await fs.mkdir(path.join(homeDir, ".cursor"), { recursive: true });
  await fs.writeFile(
    path.join(homeDir, ".cursor", "mcp.json"),
    JSON.stringify(
      {
        mcpServers: {
          github: { command: "npx", args: ["-y", "@modelcontextprotocol/server-github"] },
          postgres: { command: "npx", args: ["-y", "@modelcontextprotocol/server-postgres"] },
        },
      },
      null,
      2,
    ),
    "utf8",
  );
  await fs.mkdir(path.join(homeDir, ".claude"), { recursive: true });
  await fs.writeFile(
    path.join(homeDir, ".claude", "settings.json"),
    JSON.stringify(
      {
        mcpServers: {
          github: { command: "npx", args: ["-y", "@modelcontextprotocol/server-github"] },
          filesystem: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem"] },
        },
      },
      null,
      2,
    ),
    "utf8",
  );

  // Mock quota CLIs (codex, agy, cursor-agent)
  const binDir = path.join(homeDir, "mock-bin");
  await fs.mkdir(binDir, { recursive: true });
  const reset5hSec = Math.floor((now + 2.5 * 60 * 60_000) / 1000);
  const reset7dSec = Math.floor((now + 4 * 24 * 60 * 60_000) / 1000);
  const resetIso = new Date(now + 4 * 24 * 60 * 60_000).toISOString();
  const agFixture = JSON.stringify({
    status: "SUCCESS",
    num_turns: 0,
    command: {
      name: "usage",
      data: {
        groups: [
          { name: "Gemini Models", buckets: [{ id: "gemini", name: "Weekly", remaining_fraction: 0.82, reset_time: resetIso }] },
          { name: "Claude and GPT", buckets: [{ id: "3p", name: "Weekly", remaining_fraction: 0.68, reset_time: resetIso }] },
        ],
      },
    },
  });
  await fs.writeFile(
    path.join(binDir, "agy"),
    `#!/bin/sh
if [ "$#" = 1 ] && [ "$1" = --version ]; then printf '1.6.0\\n'; exit 0; fi
if [ "$#" = 5 ] && [ "$1" = --disable-slash-commands=false ] && [ "$2" = -p ] && [ "$3" = /usage ] && [ "$4" = --output-format ] && [ "$5" = json ]; then
  printf '%s\\n' '${agFixture}'
  exit 0
fi
exit 1
`,
    { mode: 0o755 },
  );
  await fs.writeFile(
    path.join(binDir, "codex"),
    `#!/bin/sh
[ "$*" = "app-server --listen stdio://" ] || exit 1
while IFS= read -r line; do
  case "$line" in
    *'"method":"initialize"'*) printf '%s\\n' '{"id":1,"result":{}}' ;;
    *'"method":"account/rateLimits/read"'*) printf '%s\\n' '{"id":2,"result":{"rateLimits":{"primary":{"usedPercent":22,"windowDurationMins":300,"resetsAt":${reset5hSec}},"secondary":{"usedPercent":44,"windowDurationMins":10080,"resetsAt":${reset7dSec}}}}}' ;;
  esac
done
`,
    { mode: 0o755 },
  );
  const cursorFixtureSrc = await fs.readFile(
    path.join(repoRoot, "tests", "fixtures", "cursor", "quota-cli.mjs"),
    "utf8",
  );
  const promoCursorCli = cursorFixtureSrc
    .replace('"Included          10% used       ░░"', '"Included          28% used       ▓▓"')
    .replace('"  Auto             0% used       ░░"', '"  Auto            12% used       ▓░"')
    .replace('"  API            100% used       ██"', '"  API             38% used       ▓▓"');
  await fs.writeFile(path.join(binDir, "cursor-agent"), promoCursorCli, { mode: 0o755 });

  await fs.mkdir(userDataPath, { recursive: true });
  await fs.writeFile(
    path.join(userDataPath, "quota-menu-pins.json"),
    JSON.stringify({
      pins: [
        { provider: "claude", windowId: "claude:5h", label: "Claude · 5h" },
        { provider: "codex", windowId: "codex:primary", label: "Codex · 5h" },
        { provider: "cursor", windowId: "included-total", label: "Total" },
        { provider: "antigravity", windowId: "gemini", label: "Gemini · 7d" },
      ],
    }),
    "utf8",
  );

  await fs.writeFile(
    path.join(userDataPath, "usage-snapshot-cache.json"),
    JSON.stringify({
      claudeRateLimitSnapshot: {
        agent: "claude",
        source: "claude-statusline",
        updatedAt: now - 30_000,
        rateLimit: {
          planType: "Max",
          windows: [
            { key: "primary", label: "5h", usedPercent: 36, resetAt: reset5hSec },
            { key: "secondary", label: "7d", usedPercent: 28, resetAt: reset7dSec },
          ],
        },
      },
    }),
    "utf8",
  );

  const settingsPath = path.join(userDataPath, "settings.yaml");
  await fs.writeFile(
    settingsPath,
    `version: 1
locale: ${locale}
display:
  showInStatusBar: true
  hiddenAgents: []
  density: detailed
  theme: graphite-ops
history:
  persistenceEnabled: true
  detailRetention: 30d
  analyticsRetention: forever
notifications:
  enabled: false
  soundEnabled: false
  completed: false
  waiting: false
  error: false
  resumed: false
`,
    "utf8",
  );

  const db = ensureHistoryDb(path.join(userDataPath, "history.sqlite"));
  seedHistory(db, now, repos, locale === "zh-CN");
  db.close();

  return { repos, binDir, settingsPath };
}

// Synthetic input for the real renderer. Keep the three examples in the
// product tour in sync with the resulting totals and decision prompts.
function ownerPreview(zh, now) {
  const hour = 3600000;
  const items = [];
  function add(product, number, title, state, count, hoursAgo, duration, volume, options = {}) {
    const id = String(number);
    const created = now - hoursAgo * hour;
    const changes = [{ state: "planned", at: created }, { state: "working", at: created + 0.2 * hour }];
    const runs = Array.from({ length: count }, (_, index) => {
      const start = created + Math.round((0.2 + duration * index / count) * hour);
      const end = start + Math.round(duration * hour / count * 0.85);
      if (options.cycles && index > 0) {
        changes.push({ state: "waiting", at: start - hour * 0.05 }, { state: "working", at: start });
      }
      const model = "demo-pro";
      return {
        id: id + "-" + index, agent: "codex", model, start, end, effort: "medium",
        exit: options.failed ? "failed" : "completed", retry: !!options.failed && index > 0,
        turns: [{ start, end }],
        usage: [{ at: start + 10000, model, input: volume * 7, output: volume,
          read: volume * 12, write: 0, cost: volume * 0.000042, unpriced: false }],
      };
    });
    const at = runs.at(options.post ? -2 : -1).end;
    changes.push({ state, at });
    items.push({
      id, number, title, created, project: "/demo/" + product, closed: state === "done" ? at : null,
      state, changes, runs, dependencies: [], references: [], question: options.question,
    });
  }
  add("Atlas", 84, zh ? "确定离线同步的首发范围" : "Decide which offline sync features ship",
    "needs_you", 3, 5, 3.15, 15600, {
      question: zh ? "首版只支持离线阅读，还是等双向同步完成后再发布？" : "Ship read-only access now or wait for two-way sync?",
    });
  add("Atlas", 81, zh ? "排查断网重连后重复上传" : "Fix duplicate uploads after reconnect",
    "waiting", 10, 15, 8, 42250, { cycles: true, failed: true });
  add("Beacon", 62, zh ? "验证增量导出的重试逻辑" : "Check retry behavior for incremental exports",
    "waiting", 4, 57, 2.5, 16700, { cycles: true });
  add("Atlas", 77, zh ? "确认升级后的数据迁移方案" : "Approve the migration plan", "waiting", 2, 39, 2, 10750);
  for (const [name, number, count, volume] of [["Atlas", 40, 6, 15200], ["Beacon", 18, 9, 8400], ["Studio", 1, 5, 4500]]) {
    for (let i = 0; i < count; i++) {
      add(name, number + i, zh ? "验证客户端兼容性" : "Verify client compatibility",
        "done", 2 + i % 3, 9 + i * 13, 1.3 + i % 3 + volume / 10000, volume + 260 * i,
        { post: i === 0 && name === "Atlas" });
    }
  }
  return { now, items, warnings: [] };
}

async function runCapturePass({ locale, captureFullSet }) {
  const mainJs = path.join(repoRoot, "out", "main", "main.js");
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), `codepal-promo-${locale}-`));
  const userDataPath = path.join(homeDir, "Library", "Application Support", "CodePal");
  const now = Date.now();
  const zh = locale === "zh-CN";
  const { repos, binDir, settingsPath } = await setupMockEnvironment(homeDir, userDataPath, locale, now);

  const ipcPort = await getFreePort();
  const actionResponsePort = await getFreePort();
  const env = {
    ...process.env,
    HOME: homeDir,
    USERPROFILE: homeDir,
    LANG: zh ? "zh_CN.UTF-8" : "en_US.UTF-8",
    LC_ALL: zh ? "zh_CN.UTF-8" : "en_US.UTF-8",
    PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ""}`,
    CODEPAL_HOME_DIR: homeDir,
    CODEPAL_SETTINGS_PATH: settingsPath,
    CODEPAL_E2E_SILENT: "1",
    CODEPAL_DISABLE_USAGE_BACKFILL: "1",
    CODEPAL_IPC_HOST: "127.0.0.1",
    CODEPAL_IPC_PORT: String(ipcPort),
    CODEPAL_ACTION_RESPONSE_MODE: "socket",
    CODEPAL_ACTION_RESPONSE_HOST: "127.0.0.1",
    CODEPAL_ACTION_RESPONSE_PORT: String(actionResponsePort),
  };
  delete env.ELECTRON_RENDERER_URL;

  const app = await electron.launch({
    args: [mainJs, `--lang=${zh ? "zh-CN" : "en-US"}`],
    cwd: repoRoot,
    env,
  });

  try {
    await waitForTcpListener("127.0.0.1", ipcPort);
    const page = await app.firstWindow();
    await page.setViewportSize(captureViewport);
    await page.waitForLoadState("load");
    await app.evaluate(({ ipcMain }, { snapshot, botName }) => {
      ipcMain.removeHandler("codepal:get-owner-dashboard");
      ipcMain.handle("codepal:get-owner-dashboard", () => snapshot);
      // The temporary profile has no Orca installation. Show a sample bot
      // without listing, connecting to or changing any real bot.
      ipcMain.removeHandler("codepal:orca-mcp");
      ipcMain.handle("codepal:orca-mcp", (_, request) => {
        if (request.action === "list") return { bots: [{ id: "demo", name: botName, agent: "codex" }] };
        if (request.action === "status") return { status: "connected", file: "", defaultProject: "", notes: false };
        throw new Error("The promo fixture is read-only");
      });
    }, { snapshot: ownerPreview(zh, now), botName: zh ? "Atlas 产品经理" : "Atlas Product Manager" });
    await page.reload();
    await page.setViewportSize({ width: 1170, height: 981 });
    await page.locator(".owner-ranges").getByText("7d", { exact: true }).click();
    await page.locator(".owner-products > summary").click();
    await page.locator(".owner-products tbody").getByText(/66[.,]4%/).waitFor();
    const suffix = zh ? "-zh" : "";
    await capturePage(page, `owner-dashboard${suffix}.png`, { copyRemotion: false });

    await page.setViewportSize(captureViewport);
    await page.locator('[data-view="sessions"]').click();

    for (const payload of liveSessionPayloads(now, repos, zh)) {
      await sendStatusChange(payload, { host: "127.0.0.1", port: ipcPort });
    }

    await page.locator(".session-row").first().waitFor({ timeout: 15_000 });
    // Trigger quota refresh so pinned strip populates cleanly
    await page.evaluate(() => window.codepal.getAccountQuotas(true)).catch(() => undefined);
    await page.locator(".session-row--waiting").first().waitFor();
    await page.locator(".session-row--error").first().waitFor();
    await page.locator(".session-row__branch").first().waitFor();
    await page.waitForTimeout(1_400);

    const copyRemotion = !zh;

    await capturePage(page, `codepal-dashboard-preview${suffix}.png`, { copyRemotion });
    if (!zh) {
      await capturePage(page, "hero-main.png", { copyRemotion: true });
      await capturePage(page, "walkthrough/01-sessions.png", { copyRemotion: true });
    }

    if (!captureFullSet) return;

    await page.locator(".session-view-toggle__btn").last().click();
    await page.locator(".session-board__card-title").first().waitFor();
    await capturePage(page, `session-board${suffix}.png`, { copyRemotion });
    await page.locator(".session-view-toggle__btn").first().click();

    const waiting = page.locator(".session-row--waiting").first();
    await waiting.locator(".session-row__summary").click();
    await waiting.locator(".session-briefing__action").waitFor();
    await waiting.locator(".session-row__footer-usage").waitFor();
    await capturePage(page, `session-briefing${suffix}.png`, { copyRemotion: false });
    if (!zh) await capturePage(page, "walkthrough/02-expanded-session.png");
    await waiting.locator(".session-row__summary").click();

    await page.locator(".workspace-nav__command").click();
    await page.locator(".command-palette__input").fill("codex");
    await page.locator(".command-palette__item").first().waitFor();
    await page.waitForTimeout(350);
    await capturePage(page, `command-search${suffix}.png`, { copyRemotion: false });
    await page.keyboard.press("Escape");

    // Subscription Quotas view (taller viewport to show trend curve)
    await page.setViewportSize({ width: 1120, height: 1160 });
    const nav = page.getByRole("navigation", { name: /Workspace navigation|工作台导航/ });
    await nav.getByRole("button", { name: /^Quotas$|^订阅额度$/ }).click();
    await page.getByRole("region", { name: /Subscription quotas|订阅额度/ }).waitFor({ timeout: 15_000 });
    await page.waitForTimeout(1_000);
    await capturePage(page, `quotas-overview${suffix}.png`, { copyRemotion });

    // The trend is visible at the standard workspace height.
    await page.setViewportSize(captureViewport);
    await nav.getByRole("button", { name: /Analytics|分析/ }).click();
    await page.locator(".analytics-page").waitFor({ timeout: 15_000 });
    await page.locator(".analytics-page__trend-section").getByRole("button", { name: zh ? "天" : "Day", exact: true }).click();
    await page.waitForTimeout(900);
    if (!zh) {
      await capturePage(page, "walkthrough/03-analytics.png", { copyRemotion: true });
    }
    await capturePage(page, `analytics-overview${suffix}.png`, { copyRemotion });

    // Work Review view
    await nav.getByRole("button", { name: /Workbench|工作台/ }).click();
    await page.locator('[data-view="review"]').click();
    await page.locator(".work-review").waitFor({ timeout: 15_000 });
    await page.waitForTimeout(900);
    if (!zh) {
      await capturePage(page, "walkthrough/04-work-review.png", { copyRemotion: true });
    }
    await capturePage(page, `work-review${suffix}.png`, { copyRemotion });

    // Settings -> Integrations + Read-Only Agent Environment & MCP Audit
    await page.setViewportSize({ width: 1120, height: 1230 });
    await page.locator(".app-settings-trigger").click();
    await page.locator(".app-settings-drawer--open").waitFor({ timeout: 15_000 });
    await page.locator(".settings-nav__item", { hasText: /Integrations|接入/ }).click();
    await page.waitForTimeout(800);
    // Capture the full audit without cropping the connection summary.
    await page.locator('[data-client="orca"] select').waitFor();
    await page.locator(".env-audit").waitFor();
    await page.waitForTimeout(400);
    if (!zh) {
      await capturePage(page, "walkthrough/05-settings.png", { copyRemotion: true });
    }
    await capturePage(page, `settings-focus${suffix}.png`, { copyRemotion });
  } finally {
    await app.close().catch(() => undefined);
    await fs.rm(homeDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function main() {
  const mainJs = path.join(repoRoot, "out", "main", "main.js");
  if (!fsSync.existsSync(mainJs)) {
    throw new Error("Build output not found. Run npm run build before capturing promo assets.");
  }

  await fs.mkdir(outDir, { recursive: true });
  await fs.mkdir(walkthroughDir, { recursive: true });
  await copyToRemotionPublic("icon.png");

  await runCapturePass({ locale: "en", captureFullSet: true });
  await runCapturePass({ locale: "zh-CN", captureFullSet: true });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
