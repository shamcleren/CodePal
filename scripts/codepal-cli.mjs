#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

const HELP_TEXT = `CodePal Companion CLI — local-first Mission Control & Agent Observability

Usage:
  codepal status [--limit 15] [--json]
  codepal quota [--json]
  codepal digest [--days 1] [--zh|--en] [--json]
  codepal search <query> [--limit 10] [--json]

Environment:
  CODEPAL_USER_DATA_DIR   Override CodePal local data directory
`;

export function resolveUserDataDir(env = process.env, homeDir = os.homedir(), platform = process.platform) {
  const override = env.CODEPAL_USER_DATA_DIR?.trim();
  if (override) return override;
  if (platform === "darwin") {
    const primary = path.join(homeDir, "Library", "Application Support", "CodePal");
    if (fs.existsSync(primary)) return primary;
    const lower = path.join(homeDir, "Library", "Application Support", "codepal");
    if (fs.existsSync(lower)) return lower;
    return primary;
  }
  const xdg = env.XDG_CONFIG_HOME?.trim() || path.join(homeDir, ".config");
  return path.join(xdg, "CodePal");
}

function openHistoryDb(userDataDir) {
  const dbPath = path.join(userDataDir, "history.sqlite");
  if (!fs.existsSync(dbPath)) {
    return null;
  }
  return new DatabaseSync(dbPath, { readOnly: true });
}

function parseFlagValue(args, name, fallback) {
  const idx = args.indexOf(name);
  if (idx === -1 || idx + 1 >= args.length) return fallback;
  return args[idx + 1];
}

function formatCompactTokens(n) {
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

function formatRelativeAge(ts, nowMs) {
  if (!Number.isFinite(ts) || ts <= 0) return "-";
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

function handleStatus(db, args, nowMs) {
  const json = args.includes("--json");
  const limitRaw = Number(parseFlagValue(args, "--limit", "15"));
  const limit = Number.isInteger(limitRaw) && limitRaw > 0 && limitRaw <= 100 ? limitRaw : 15;
  const rows = db
    .prepare(
      `SELECT id, tool, status, title, latest_task, model, updated_at, has_pending_actions, project_name
       FROM sessions
       ORDER BY updated_at DESC
       LIMIT ?`,
    )
    .all(limit);

  const summary = {
    total: rows.length,
    attention: rows.filter((r) => r.status === "waiting" || r.status === "error" || r.has_pending_actions).length,
    running: rows.filter((r) => r.status === "running").length,
    completed: rows.filter((r) => r.status === "completed").length,
    idle: rows.filter((r) => r.status === "idle").length,
  };

  if (json) {
    return { code: 0, stdout: JSON.stringify({ summary, sessions: rows }, null, 2) + "\n" };
  }

  const lines = [
    `CodePal Status — ${summary.attention} attention | ${summary.running} running | ${summary.completed} completed | ${summary.idle} idle`,
  ];
  if (rows.length === 0) {
    lines.push("No recorded sessions yet.");
  } else {
    for (const row of rows) {
      const flag = row.has_pending_actions || row.status === "waiting" || row.status === "error" ? "!" : " ";
      const project = row.project_name || "-";
      const task = (row.latest_task || row.title || row.id).replace(/\s+/g, " ").slice(0, 64);
      lines.push(
        `${flag} [${String(row.status).padEnd(9)}] ${String(row.tool).padEnd(11)} ${String(project).padEnd(16)} ${formatRelativeAge(row.updated_at, nowMs).padEnd(8)} ${task}`,
      );
    }
  }
  return { code: 0, stdout: lines.join("\n") + "\n" };
}

function handleQuota(db, args) {
  const json = args.includes("--json");
  const rows = db
    .prepare(
      `SELECT q.provider, q.window_id, q.label, q.remaining_percent, q.reset_at, q.sampled_at
       FROM quota_samples q
       INNER JOIN (
         SELECT provider, window_id, MAX(sampled_at) AS max_sampled
         FROM quota_samples
         GROUP BY provider, window_id
       ) latest
         ON q.provider = latest.provider
        AND q.window_id = latest.window_id
        AND q.sampled_at = latest.max_sampled
       ORDER BY q.provider ASC, q.window_id ASC`,
    )
    .all();

  if (json) {
    return { code: 0, stdout: JSON.stringify({ quotas: rows }, null, 2) + "\n" };
  }
  if (rows.length === 0) {
    return { code: 0, stdout: "No local subscription quota snapshots recorded yet.\n" };
  }
  const lines = ["CodePal Subscription Quotas:"];
  for (const row of rows) {
    const pct = `${Math.round(Number(row.remaining_percent ?? 0))}%`;
    const reset = row.reset_at ? new Date(Number(row.reset_at)).toLocaleString() : "—";
    lines.push(
      `  ${String(row.provider).padEnd(12)} ${String(row.label || row.window_id).padEnd(18)} ${pct.padStart(4)} left  (resets: ${reset})`,
    );
  }
  return { code: 0, stdout: lines.join("\n") + "\n" };
}

function handleDigest(db, args, nowMs) {
  const json = args.includes("--json");
  const zh = args.includes("--zh");
  const daysRaw = Number(parseFlagValue(args, "--days", "1"));
  const days = Number.isFinite(daysRaw) && daysRaw > 0 && daysRaw <= 90 ? Math.floor(daysRaw) : 1;
  const startMs = nowMs - days * 24 * 60 * 60 * 1000;

  const sessions = db
    .prepare(
      `SELECT id, tool, status, title, latest_task, updated_at, project_name, project_path
       FROM sessions
       WHERE updated_at >= ?
       ORDER BY updated_at DESC`,
    )
    .all(startMs);

  const tokenRows = db
    .prepare(
      `SELECT COALESCE(project_name, 'Other') AS project_name,
              SUM(input_tokens) AS input_tokens,
              SUM(output_tokens) AS output_tokens,
              SUM(cache_read_tokens) AS cache_read_tokens,
              COUNT(*) AS requests
       FROM token_usage
       WHERE timestamp >= ?
       GROUP BY COALESCE(project_name, 'Other')
       ORDER BY (SUM(input_tokens) + SUM(output_tokens) + SUM(cache_read_tokens)) DESC`,
    )
    .all(startMs);

  const tokensByProject = new Map(tokenRows.map((r) => [r.project_name, r]));
  const byProject = new Map();
  for (const s of sessions) {
    const name = s.project_name || "Other";
    if (!byProject.has(name)) byProject.set(name, []);
    byProject.get(name).push(s);
  }

  if (json) {
    return {
      code: 0,
      stdout: JSON.stringify({ days, startMs, endMs: nowMs, sessions: sessions.length, projects: [...byProject.keys()], tokenRows }, null, 2) + "\n",
    };
  }

  const heading = zh
    ? `# CodePal 工作摘要（最近 ${days} 天）`
    : `# CodePal Engineering Digest (Last ${days}d)`;
  const lines = [heading, ""];
  if (sessions.length === 0) {
    lines.push(zh ? "_该时间窗口内暂无会话记录。_" : "_No sessions recorded in this window._");
  } else {
    for (const [project, list] of byProject.entries()) {
      const tok = tokensByProject.get(project);
      const totalTok = tok
        ? Number(tok.input_tokens || 0) + Number(tok.output_tokens || 0) + Number(tok.cache_read_tokens || 0)
        : 0;
      const agents = [...new Set(list.map((item) => item.tool))].join(", ");
      lines.push(
        `## ${project} (${list.length} ${zh ? "会话" : "sessions"} · ${agents}${totalTok > 0 ? ` · ${formatCompactTokens(totalTok)} tok` : ""})`,
      );
      for (const item of list.slice(0, 6)) {
        const label = (item.latest_task || item.title || item.id).replace(/\s+/g, " ").trim();
        lines.push(`- [${item.tool}] ${label}`);
      }
      lines.push("");
    }
  }
  return { code: 0, stdout: lines.join("\n") + "\n" };
}

function handleSearch(db, args) {
  const json = args.includes("--json");
  const limitRaw = Number(parseFlagValue(args, "--limit", "10"));
  const limit = Number.isInteger(limitRaw) && limitRaw > 0 && limitRaw <= 50 ? limitRaw : 10;

  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token === "--limit") {
      i += 1;
      continue;
    }
    if (token.startsWith("--")) continue;
    positional.push(token);
  }
  const query = positional.join(" ").trim();
  if (!query) {
    return { code: 1, stderr: "Usage: codepal search <query> [--limit 10] [--json]\n" };
  }

  let hits = [];
  const hasFts = Boolean(
    db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'session_activity_fts'`)
      .get(),
  );

  if (hasFts && query.length >= 3) {
    try {
      const ftsQuery = `"${query.replace(/"/g, '""')}"`;
      hits = db
        .prepare(
          `SELECT a.session_id, s.tool, s.project_name, s.title AS session_title,
                  a.title, a.body, a.timestamp
           FROM session_activity_fts f
           JOIN session_activity_items a ON a.insert_seq = f.rowid
           JOIN sessions s ON s.id = a.session_id
           WHERE session_activity_fts MATCH ?
           ORDER BY a.timestamp DESC
           LIMIT ?`,
        )
        .all(ftsQuery, limit);
    } catch {
      hits = [];
    }
  }

  if (hits.length === 0) {
    const like = `%${query}%`;
    hits = db
      .prepare(
        `SELECT a.session_id, s.tool, s.project_name, s.title AS session_title,
                a.title, a.body, a.timestamp
         FROM session_activity_items a
         JOIN sessions s ON s.id = a.session_id
         WHERE a.title LIKE ? OR a.body LIKE ? OR a.tool_name LIKE ?
         ORDER BY a.timestamp DESC
         LIMIT ?`,
      )
      .all(like, like, like, limit);
  }

  if (json) {
    return { code: 0, stdout: JSON.stringify({ query, hits }, null, 2) + "\n" };
  }
  if (hits.length === 0) {
    return { code: 0, stdout: `No local memory matches for "${query}".\n` };
  }
  const lines = [`Found ${hits.length} match(es) for "${query}":`];
  for (const hit of hits) {
    const snippet = (hit.body || hit.title || "").replace(/\s+/g, " ").slice(0, 110);
    const date = new Date(Number(hit.timestamp)).toISOString().slice(0, 16).replace("T", " ");
    lines.push(`- [${hit.tool}] ${hit.project_name || "-"} (${date}) ${snippet}`);
  }
  return { code: 0, stdout: lines.join("\n") + "\n" };
}

export function runCodepalCli(argv, options = {}) {
  const args = [...argv];
  const command = args.shift();
  if (!command || command === "-h" || command === "--help" || command === "help") {
    return { code: 0, stdout: HELP_TEXT };
  }

  const userDataDir = options.userDataDir ?? resolveUserDataDir(options.env, options.homeDir, options.platform);
  const nowMs = options.nowMs ?? Date.now();
  const db = openHistoryDb(userDataDir);
  if (!db) {
    return {
      code: 1,
      stderr: `CodePal local history database not found at ${path.join(userDataDir, "history.sqlite")}.\nLaunch CodePal first or set CODEPAL_USER_DATA_DIR.\n`,
    };
  }

  try {
    switch (command) {
      case "status":
        return handleStatus(db, args, nowMs);
      case "quota":
        return handleQuota(db, args);
      case "digest":
        return handleDigest(db, args, nowMs);
      case "search":
        return handleSearch(db, args);
      default:
        return { code: 1, stderr: `Unknown command "${command}".\n\n${HELP_TEXT}` };
    }
  } finally {
    db.close();
  }
}

const isDirectExecution =
  process.argv[1] && fs.existsSync(process.argv[1]) &&
  import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href;

if (isDirectExecution) {
  const res = runCodepalCli(process.argv.slice(2));
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  process.exit(res.code);
}
