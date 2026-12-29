import {
  computeWindowPacing,
  type QuotaWindowPacing,
} from "../../../src/shared/quotaPacing.ts";
import {
  ACCOUNT_QUOTA_PROVIDERS,
  type AccountQuotaProvider,
  type AccountQuotaSample,
} from "../../../src/shared/accountQuotaTypes.ts";

export type Provider = AccountQuotaProvider;
export const providers = ACCOUNT_QUOTA_PROVIDERS;
export type State = "running" | "waiting" | "error" | "idle";
export type ModelVendor = "anthropic" | "openai" | "google" | "other";
export type ModelTier = "lite" | "standard" | "flagship";
export type ReasoningEffort = "none" | "low" | "med" | "high" | "xhigh";

export const AGENT_BAY_IDS = [
  "claude",
  "codex",
  "cursor",
  "antigravity",
  "gemini",
] as const;
export type AgentBayId = (typeof AGENT_BAY_IDS)[number];

// Three-tier orthogonal harbor coordinates:
// Rear row (z=-17.4): 4 buildable personal civic R&D plots
// Middle-north row (z=-7.8): 5 upstream CodeAgent production workbenches
// Middle corridor (z=-2.1..+2.1): 4 stepped orthogonal conveyor bus lanes (1 per product)
// Front-south row (z=+9.0): 4 downstream Product (Project) assembly docks + shipping berths
export const CIVIC_PLOTS: [number, number][] = [
  [-11.4, -17.4],
  [-3.8, -17.4],
  [3.8, -17.4],
  [11.4, -17.4],
];

export const AGENT_BAY_POS: Record<AgentBayId, [number, number]> = {
  claude: [-14.4, -7.8],
  codex: [-7.2, -7.8],
  cursor: [0, -7.8],
  antigravity: [7.2, -7.8],
  gemini: [14.4, -7.8],
};

export const PRODUCT_DOCKS: [number, number][] = [
  [-11.7, 9.0],
  [-3.9, 9.0],
  [3.9, 9.0],
  [11.7, 9.0],
];

export const BUS_LANES: { z: number; y: number }[] = [
  { z: -2.1, y: 0.72 },
  { z: -0.7, y: 1.04 },
  { z: 0.7, y: 1.36 },
  { z: 2.1, y: 1.68 },
];

export interface ActivityEntry {
  time: string;
  kind: "tool" | "reply" | "error";
  textZh: string;
  textEn: string;
  meta?: string;
}

export interface Agent {
  id: string;
  tool: string;
  bay: AgentBayId;
  project: string;
  status: State;
  at: number;
  model?: string;
  shortModel?: string;
  vendor: ModelVendor;
  tier: ModelTier;
  effort: ReasoningEffort;
  contextPercent?: number;
  hostApp?: string;
  summaryZh?: string;
  summaryEn?: string;
  recentLog?: ActivityEntry[];
}

export interface Project {
  id: string;
  name: string;
  branch?: string;
  commitsToday: number;
  agents: Agent[];
}

export interface GridWindow {
  sample: AccountQuotaSample;
  stale: boolean;
  pace: QuotaWindowPacing;
}

export interface Snapshot {
  now: number;
  sessions: {
    id: string;
    project: string;
    name: string;
    branch?: string;
    commitsToday?: number;
    tool: string;
    status: string;
    pending: boolean;
    at: number;
    model?: string;
    vendor?: ModelVendor;
    tier?: ModelTier;
    effort?: ReasoningEffort;
    contextPercent?: number;
    hostApp?: string;
    summaryZh?: string;
    summaryEn?: string;
    recentLog?: ActivityEntry[];
  }[];
  samples: AccountQuotaSample[];
  truncated?: boolean;
}

export type City = ReturnType<typeof projectCity>;

export const toolName = (id: string) =>
  (
    ({
      claude: "Claude Code",
      "claude-code": "Claude Code",
      codex: "Codex",
      cursor: "Cursor",
      antigravity: "Antigravity",
      gemini: "Gemini CLI",
      codebuddy: "CodeBuddy",
      opencode: "OpenCode",
      goland: "GoLand",
      pycharm: "PyCharm",
    }) as Record<string, string>
  )[id.toLowerCase()] || id;

export const shortBayName = (id: AgentBayId) =>
  ({
    claude: "Claude",
    codex: "Codex",
    cursor: "Cursor",
    antigravity: "Antigravity",
    gemini: "Gemini",
  })[id];

export const toolBadge = (id: string) =>
  (
    ({
      claude: "CL",
      "claude-code": "CL",
      codex: "CX",
      cursor: "CU",
      antigravity: "AG",
      gemini: "GM",
      codebuddy: "CB",
      opencode: "OC",
      goland: "GL",
      pycharm: "PC",
    }) as Record<string, string>
  )[id.toLowerCase()] || id.slice(0, 2).toUpperCase();

export const vendorName = (v: ModelVendor, en: boolean) =>
  ({
    anthropic: "Anthropic",
    openai: "OpenAI",
    google: "Google",
    other: en ? "Other" : "其他",
  })[v];

export const tierName = (t: ModelTier, en: boolean) =>
  ({
    lite: en ? "Lite" : "轻量",
    standard: en ? "Standard" : "主力",
    flagship: en ? "Flagship" : "旗舰",
  })[t];

export const effortName = (e: ReasoningEffort, en: boolean) =>
  ({
    none: en ? "Default" : "默认",
    low: "Low",
    med: "Med",
    high: "High",
    xhigh: "XHigh",
  })[e];

export function bayForTool(tool: string): AgentBayId {
  const k = tool.toLowerCase();
  if (k === "claude" || k === "claude-code") return "claude";
  if (k === "codex") return "codex";
  if (k === "cursor") return "cursor";
  if (k === "antigravity") return "antigravity";
  return "gemini";
}

export function providerFor(tool: string) {
  return providers.find(
    (id) => id === (tool === "claude-code" ? "claude" : tool.toLowerCase()),
  );
}

export function inferModelMeta(
  model?: string,
  tool?: string,
): { vendor: ModelVendor; tier: ModelTier; shortModel: string } {
  const m = (model ?? "").toLowerCase();
  let vendor: ModelVendor = "other";
  if (m.includes("claude") || m.includes("opus") || m.includes("sonnet") || m.includes("haiku"))
    vendor = "anthropic";
  else if (m.includes("gpt") || m.includes("codex") || m.includes("o3") || m.includes("o4"))
    vendor = "openai";
  else if (m.includes("gemini")) vendor = "google";
  else if (tool) {
    const t = tool.toLowerCase();
    if (t.includes("claude")) vendor = "anthropic";
    else if (t.includes("codex")) vendor = "openai";
    else if (t.includes("gemini") || t.includes("antigravity"))
      vendor = "google";
  }

  let tier: ModelTier = "standard";
  if (m.includes("opus") || m.includes("ultra") || (m.includes("gpt-5") && !m.includes("mini")) || m.includes("gemini-3-pro"))
    tier = "flagship";
  else if (m.includes("flash") || m.includes("mini") || m.includes("haiku") || m.includes("lite"))
    tier = "lite";

  let shortModel = model || "";
  if (m.includes("opus")) shortModel = "Opus 4.6";
  else if (m.includes("sonnet")) shortModel = "Sonnet 4.6";
  else if (m.includes("haiku")) shortModel = "Haiku";
  else if (m.includes("gpt-5.4-mini")) shortModel = "GPT-5.4 mini";
  else if (m.includes("gpt-5.4")) shortModel = "GPT-5.4";
  else if (m.includes("gemini-3-pro")) shortModel = "Gemini 3 Pro";
  else if (m.includes("gemini-3-flash")) shortModel = "Gemini 3 Flash";
  else if (m.includes("gemini-2.5-pro")) shortModel = "Gemini 2.5 Pro";

  return { vendor, tier, shortModel };
}

export function attention(p: Project) {
  return p.agents.filter((a) => a.status === "waiting" || a.status === "error");
}

export function state(p: Project): State {
  return (
    (["error", "waiting", "running"] as const).find((s) =>
      p.agents.some((a) => a.status === s),
    ) ?? "idle"
  );
}

export function bayState(agents: Agent[]): State {
  return (
    (["error", "waiting", "running"] as const).find((s) =>
      agents.some((a) => a.status === s),
    ) ?? "idle"
  );
}

export function projectCity(raw: Snapshot) {
  const projects = new Map<string, Project>();
  const allAgents: Agent[] = [];
  for (const row of raw.sessions) {
    const status: State =
      row.status === "error"
        ? "error"
        : row.pending || row.status === "waiting"
          ? "waiting"
          : row.status === "running"
            ? "running"
            : "idle";
    const project = projects.get(row.project) ?? {
      id: row.project,
      name: row.name,
      branch: row.branch,
      commitsToday: row.commitsToday ?? 0,
      agents: [] as Agent[],
    };
    if (!project.branch && row.branch) project.branch = row.branch;
    if (row.commitsToday && !project.commitsToday)
      project.commitsToday = row.commitsToday;
    const inferred = inferModelMeta(row.model, row.tool);
    const agent: Agent = {
      id: row.id,
      tool: row.tool.toLowerCase(),
      bay: bayForTool(row.tool),
      project: row.project,
      status,
      at: row.at,
      model: row.model,
      shortModel: inferred.shortModel || undefined,
      vendor: row.vendor ?? inferred.vendor,
      tier: row.tier ?? inferred.tier,
      effort: row.effort ?? "none",
      contextPercent: row.contextPercent,
      hostApp: row.hostApp,
      summaryZh: row.summaryZh,
      summaryEn: row.summaryEn,
      recentLog: row.recentLog,
    };
    project.agents.push(agent);
    allAgents.push(agent);
    projects.set(project.id, project);
  }
  const windows = new Map<Provider, GridWindow[]>();
  for (const provider of providers) {
    const latest = new Map<string, AccountQuotaSample>();
    for (const s of raw.samples) {
      if (
        s.provider !== provider ||
        s.sampledAt > raw.now ||
        !Number.isFinite(s.remainingPercent)
      )
        continue;
      if ((latest.get(s.windowId)?.sampledAt ?? -1) < s.sampledAt)
        latest.set(s.windowId, s);
    }
    const rows = [...latest.values()].map((sample) => {
      const stale =
        raw.now - sample.sampledAt > 3600000 ||
        (sample.resetAt ?? Infinity) <= raw.now;
      const pace = computeWindowPacing(
        provider,
        { ...sample, id: sample.windowId },
        raw.samples,
        raw.now,
      );
      return { sample, stale, pace };
    });
    windows.set(
      provider,
      rows.sort(
        (a, b) =>
          Number(a.stale) - Number(b.stale) ||
          a.pace.remainingPercent - b.pace.remainingPercent,
      ),
    );
  }
  return {
    now: raw.now,
    projects: [...projects.values()],
    agents: allAgents,
    windows,
    truncated: !!raw.truncated,
  };
}

export function layoutProducts(projects: Project[], previous: string[]) {
  const valid = new Set(projects.map((p) => p.id));
  const slots = PRODUCT_DOCKS.map((_, i) =>
    previous[i] && valid.delete(previous[i]) ? previous[i] : "",
  );
  for (const id of valid) {
    const free = slots.indexOf("");
    if (free < 0) break;
    slots[free] = id;
  }
  return slots;
}

export function createSimulation(previousProducts: string[] = []) {
  const city = projectCity(demo());
  return { city, productSlots: layoutProducts(city.projects, previousProducts) };
}

type DemoAgentSpec = {
  tool: string;
  status?: State;
  model: string;
  effort: ReasoningEffort;
  contextPercent: number;
  hostApp: string;
  summaryZh: string;
  summaryEn: string;
  recentLog: ActivityEntry[];
};

export function demo(now = Date.now()): Snapshot {
  const sessions: Snapshot["sessions"] = [];
  const samples: AccountQuotaSample[] = [];
  function product(
    name: string,
    branch: string,
    commitsToday: number,
    roster: DemoAgentSpec[],
  ) {
    for (const item of roster) {
      sessions.push({
        id: "demo-" + sessions.length,
        project: name,
        name,
        branch,
        commitsToday,
        tool: item.tool,
        status: item.status ?? "running",
        pending: false,
        at: now - (sessions.length + 1) * 18500,
        model: item.model,
        effort: item.effort,
        contextPercent: item.contextPercent,
        hostApp: item.hostApp,
        summaryZh: item.summaryZh,
        summaryEn: item.summaryEn,
        recentLog: item.recentLog,
      });
    }
  }

  // Product 0: CodePal (3 upstream bays feeding it: Codex + Claude[waiting] + Cursor/Anthropic)
  product("CodePal", "fix/scroll-anchor", 5, [
    {
      tool: "codex",
      model: "gpt-5.4-codex",
      effort: "high",
      contextPercent: 46,
      hostApp: "Codex App · CodePal",
      summaryZh: "正在更新虚拟列表回归测试并核对并发追加偏移",
      summaryEn: "Updating virtual-list regression tests for concurrent append offsets",
      recentLog: [
        {
          time: "14:52",
          kind: "tool",
          textZh: "读取 src/renderer/components/SessionList.tsx",
          textEn: "Read src/renderer/components/SessionList.tsx",
          meta: "18ms",
        },
        {
          time: "14:53",
          kind: "tool",
          textZh: "运行 vitest sessionList.test.tsx (14/14 通过)",
          textEn: "Run vitest sessionList.test.tsx (14/14 passed)",
          meta: "1.4s",
        },
        {
          time: "14:54",
          kind: "reply",
          textZh: "已把复现基线贴上 CodePal 产品公告牌",
          textEn: "Posted baseline reproduction on CodePal product board",
        },
      ],
    },
    {
      tool: "claude",
      status: "waiting",
      model: "claude-opus-4.6",
      effort: "xhigh",
      contextPercent: 86,
      hostApp: "Ghostty · tmux #2",
      summaryZh: "等你拍板：向上翻阅历史日志时，是否一律锁定首条可见消息 ID，直到用户手动点“回到最新”？",
      summaryEn: "Waiting for decision: pin first visible message ID while reading until user clicks 'Jump to latest'?",
      recentLog: [
        {
          time: "14:49",
          kind: "tool",
          textZh: "检查 useSessionHistory.ts 分页合并策略",
          textEn: "Inspect pagination merge in useSessionHistory.ts",
          meta: "31ms",
        },
        {
          time: "14:51",
          kind: "tool",
          textZh: "查询图书馆 ADR-014 双轨边界约束",
          textEn: "Consult Library ADR-014 boundary rules",
          meta: "12ms",
        },
        {
          time: "14:52",
          kind: "reply",
          textZh: "已整理锚点方案，正以 Opus·XHigh 等待你确认交互约定",
          textEn: "Prepared anchor options on Opus·XHigh; awaiting confirmation",
        },
      ],
    },
    {
      tool: "cursor",
      model: "claude-sonnet-4.6",
      effort: "med",
      contextPercent: 38,
      hostApp: "Cursor · CodePal",
      summaryZh: "在 Cursor 内通过 Sonnet 4.6 微调底部“新活动 ↓”胶囊浅色对比度",
      summaryEn: "Refining light-theme contrast on 'New activity ↓' pill via Sonnet 4.6 inside Cursor",
      recentLog: [
        {
          time: "14:50",
          kind: "tool",
          textZh: "编辑 src/renderer/components/SessionStream.css",
          textEn: "Edit src/renderer/components/SessionStream.css",
          meta: "24ms",
        },
        {
          time: "14:53",
          kind: "tool",
          textZh: "运行 npm test -- styles.test.ts",
          textEn: "Run npm test -- styles.test.ts",
          meta: "840ms",
        },
      ],
    },
  ]);

  // Product 1: Atlas (Antigravity Flagship High + Gemini CLI Standard Med)
  product("Atlas", "feat/native-daemon", 3, [
    {
      tool: "antigravity",
      model: "gemini-3-pro",
      effort: "high",
      contextPercent: 52,
      hostApp: "Antigravity · Atlas",
      summaryZh: "正在设计 Swift WKWebView 到 codepald 的受限只读 IPC 协议",
      summaryEn: "Designing restricted read-only IPC between Swift WKWebView and codepald",
      recentLog: [
        {
          time: "14:45",
          kind: "tool",
          textZh: "审阅 world/mac/History.swift 哈希边界",
          textEn: "Review path hashing in world/mac/History.swift",
          meta: "22ms",
        },
        {
          time: "14:49",
          kind: "reply",
          textZh: "已将最小字段契约发布到 Atlas 产品公告牌",
          textEn: "Published minimal IPC field contract on Atlas product board",
        },
      ],
    },
    {
      tool: "gemini",
      model: "gemini-2.5-pro",
      effort: "med",
      contextPercent: 29,
      hostApp: "iTerm2 · gemini-cli",
      summaryZh: "正在编写 SQLite WAL 只读并发查询压力测试脚本",
      summaryEn: "Writing SQLite WAL read-only concurrency stress tests",
      recentLog: [
        {
          time: "14:48",
          kind: "tool",
          textZh: "运行 sqlite-wal-probe.mjs (1000 读/秒)",
          textEn: "Run sqlite-wal-probe.mjs (1,000 reads/sec)",
          meta: "620ms",
        },
        {
          time: "14:52",
          kind: "reply",
          textZh: "锁等待为 0ms，准备提交测试草稿",
          textEn: "Zero lock contention observed; drafting test report",
        },
      ],
    },
  ]);

  // Product 2: Helix (Claude Flagship High + Cursor/OpenAI Standard [error!])
  product("Helix", "chore/mcp-guard", 2, [
    {
      tool: "claude",
      model: "claude-opus-4.6",
      effort: "high",
      contextPercent: 64,
      hostApp: "WezTerm · claude",
      summaryZh: "正在为 MCP 超时熔断器补充退避重试与高开销标记",
      summaryEn: "Adding backoff guard and high-overhead flag to MCP timeout circuit breaker",
      recentLog: [
        {
          time: "14:46",
          kind: "tool",
          textZh: "编辑 mcpAuditGuard.ts (+48 / -14)",
          textEn: "Edit mcpAuditGuard.ts (+48 / -14)",
          meta: "29ms",
        },
        {
          time: "14:51",
          kind: "reply",
          textZh: "已在 Helix 产品公告牌发布熔断阈值说明",
          textEn: "Shared timeout threshold contract on Helix product board",
        },
      ],
    },
    {
      tool: "cursor",
      status: "error",
      model: "gpt-5.4-codex",
      effort: "none",
      contextPercent: 74,
      hostApp: "Cursor · Helix",
      summaryZh: "流水线堵料 (Tool Thrash ×3)：playwright-browser MCP 超时 6000ms，请检查 MCP 工坊高开销配置",
      summaryEn: "Line jammed (Tool Thrash ×3): playwright-browser MCP timed out after 6000ms — inspect MCP Foundry",
      recentLog: [
        {
          time: "14:48",
          kind: "error",
          textZh: "playwright-browser.snapshot 超时 (6000ms)",
          textEn: "playwright-browser.snapshot timed out (6000ms)",
          meta: "ERR_TIMEOUT",
        },
        {
          time: "14:50",
          kind: "error",
          textZh: "重试第 3 次失败：Chromium 沙箱进程未响应",
          textEn: "Retry #3 failed: Chromium sandbox unresponsive",
          meta: "ERR_TIMEOUT",
        },
        {
          time: "14:51",
          kind: "reply",
          textZh: "已停带等待人工排查，建议跳回 Cursor 或禁用高开销 MCP",
          textEn: "Conveyor halted; jump to Cursor or disable high-overhead MCP",
        },
      ],
    },
  ]);

  // Product 3: Orbit (Two fast Lite + Low workers: Codex mini + Antigravity Flash)
  product("Orbit", "exp/fts-memory", 4, [
    {
      tool: "codex",
      model: "gpt-5.4-mini",
      effort: "low",
      contextPercent: 34,
      hostApp: "Ghostty · codex",
      summaryZh: "轻量高速跑 20 轮并发消息追加基准与记忆索引增量测试",
      summaryEn: "Fast-running 20-round concurrent append and incremental memory index benchmarks",
      recentLog: [
        {
          time: "14:49",
          kind: "tool",
          textZh: "执行 20 轮并发追加基准 (全绿)",
          textEn: "Run 20-append benchmark (all green)",
          meta: "1.2s",
        },
        {
          time: "14:52",
          kind: "reply",
          textZh: "轻量档位耗时极低，待核对 Orbit 公告牌分词基线",
          textEn: "Fast lite run complete; ready to check Orbit tokenizer baseline",
        },
      ],
    },
    {
      tool: "antigravity",
      model: "gemini-3-flash",
      effort: "low",
      contextPercent: 24,
      hostApp: "Antigravity · Orbit",
      summaryZh: "以 Flash 轻量档验证 SQLite FTS5 trigram 中英混合召回率",
      summaryEn: "Benchmarking bilingual SQLite FTS5 trigram recall on Flash lite tier",
      recentLog: [
        {
          time: "14:47",
          kind: "tool",
          textZh: "查询 history.sqlite FTS5 样本 (1,240 条)",
          textEn: "Query history.sqlite FTS5 corpus (1,240 rows)",
          meta: "11ms",
        },
        {
          time: "14:53",
          kind: "reply",
          textZh: "中英检索 P95 11ms，已发布到 Orbit 产品公告牌",
          textEn: "Bilingual recall P95 11ms; posted on Orbit product board",
        },
      ],
    },
  ]);

  function series(
    provider: Provider,
    remaining: number,
    burn: number,
    reset: number,
    label = "5h",
  ) {
    for (let i = 6; i >= 0; i--)
      samples.push({
        provider,
        windowId: label,
        label,
        remainingPercent: remaining + (i * burn) / 6,
        sampledAt: now - i * 600000,
        resetAt: now + reset * 60000,
      });
  }
  series("codex", 83, 7, 167);
  series("codex", 92, 2, 3000, "7d");
  series("claude", 18, 12, 152);
  series("claude", 67, 1, 2650, "7d");
  series("cursor", 64, 3, 780, "Monthly");
  series("antigravity", 45, 6, 223);
  return { sessions, samples, now };
}
