import type { BoardNote } from "./board.ts";

export const CIVIC_KINDS = ["library", "memory", "skills", "mcp"] as const;
export type CivicKind = (typeof CIVIC_KINDS)[number];
export const CIVIC_PLOT_INDICES = [0, 1, 2, 3] as const;

export interface LibraryEntry {
  id: string;
  titleZh: string;
  titleEn: string;
  source: string;
  scope: string;
  active: boolean;
  promotedFromBoard?: boolean;
}

export interface MemoryItem {
  id: string;
  summaryZh: string;
  summaryEn: string;
  categoryZh: string;
  categoryEn: string;
  project: string;
  pinned: boolean;
  archived: boolean;
}

export interface SkillItem {
  id: string;
  name: string;
  descZh: string;
  descEn: string;
  tools: string[];
  enabled: boolean;
  promotedFromBoard?: boolean;
}

export interface McpItem {
  id: string;
  name: string;
  transport: string;
  p95Ms: number;
  errorRate: number;
  overhead: "low" | "high";
  agents: string[];
  enabled: boolean;
}

export interface SavedCivic {
  plots: Partial<Record<number, CivicKind>>;
  mounted?: Partial<Record<CivicKind, string[]>>;
}

export interface CivicState {
  plots: Partial<Record<number, CivicKind>>;
  mounted: Record<CivicKind, string[]>;
  library: LibraryEntry[];
  memory: MemoryItem[];
  skills: SkillItem[];
  mcp: McpItem[];
}

export function civicMeta(kind: CivicKind, en: boolean) {
  const table: Record<
    CivicKind,
    {
      name: string;
      shortName: string;
      subtitle: string;
      localPath: string;
      colorIndex: number;
    }
  > = {
    library: {
      name: en ? "Grand Library" : "图书馆",
      shortName: en ? "Library" : "图书馆",
      subtitle: en
        ? "Architecture specs & local LLM Wiki"
        : "研发图纸 · 项目 ADR 与本机 Wiki",
      localPath: "docs/ · ~/.codepal/library/",
      colorIndex: 0,
    },
    memory: {
      name: en ? "Memory Vault" : "记忆馆",
      shortName: en ? "Memory" : "记忆馆",
      subtitle: en
        ? "SQLite FTS5 long-term engineering memory"
        : "工艺档案 · SQLite FTS5 长期记忆",
      localPath: "~/Library/Application Support/CodePal/history.sqlite",
      colorIndex: 1,
    },
    skills: {
      name: en ? "Skill Spire" : "技能塔",
      shortName: en ? "Skills" : "技能塔",
      subtitle: en
        ? "Cross-agent SKILL.md & rule orchestration"
        : "产线规范 · 跨工具 SKILL.md 编排",
      localPath: "~/.agents/skills/ · AGENTS.md",
      colorIndex: 2,
    },
    mcp: {
      name: en ? "MCP Foundry" : "MCP 工坊",
      shortName: en ? "MCP" : "MCP 工坊",
      subtitle: en
        ? "Local MCP & CLI audit, latency & overhead"
        : "精密夹具 · MCP / CLI 审计与开销监测",
      localPath: "mcp.json · ~/.codex/config.toml",
      colorIndex: 3,
    },
  };
  return table[kind];
}

export function createCivic(saved?: SavedCivic): CivicState {
  // Rear R&D terrace plots 0..3: Library on far-left (0) and MCP Foundry on far-right (3),
  // leaving center plots 1 & 2 open for the user to construct Memory Vault & Skill Spire.
  const defaultPlots: Partial<Record<number, CivicKind>> = {
    0: "library",
    3: "mcp",
  };
  const plots: Partial<Record<number, CivicKind>> = {};
  const sourcePlots = saved?.plots ?? defaultPlots;
  const seen = new Set<CivicKind>();
  for (const idx of CIVIC_PLOT_INDICES) {
    const kind = sourcePlots[idx];
    if (kind && CIVIC_KINDS.includes(kind) && !seen.has(kind)) {
      plots[idx] = kind;
      seen.add(kind);
    }
  }
  const defaultMounted: Record<CivicKind, string[]> = {
    library: ["CodePal", "Atlas"],
    memory: ["CodePal", "Orbit"],
    skills: ["CodePal", "Helix"],
    mcp: ["CodePal", "Helix"],
  };
  const mounted: Record<CivicKind, string[]> = {
    library: [...(saved?.mounted?.library ?? defaultMounted.library)],
    memory: [...(saved?.mounted?.memory ?? defaultMounted.memory)],
    skills: [...(saved?.mounted?.skills ?? defaultMounted.skills)],
    mcp: [...(saved?.mounted?.mcp ?? defaultMounted.mcp)],
  };
  return {
    plots,
    mounted,
    library: [
      {
        id: "lib-adr-014",
        titleZh: "ADR-014 零代理与双轨信任边界",
        titleEn: "ADR-014 Zero-proxy & dual-track trust boundary",
        source: "docs/architecture/",
        scope: "CodePal",
        active: true,
      },
      {
        id: "lib-quota-pacing",
        titleZh: "订阅额度独立窗口与燃尽预测规范",
        titleEn: "Independent quota windows & burn pacing spec",
        source: "docs/specs/",
        scope: "CodePal",
        active: true,
      },
      {
        id: "lib-webgl-budget",
        titleZh: "WebGL 静态阴影与后台停帧预算守则",
        titleEn: "WebGL static shadow & background suspend budget",
        source: "docs/perf/",
        scope: "Atlas",
        active: true,
      },
    ],
    memory: [
      {
        id: "mem-cache-write",
        summaryZh: "Codex cache_write 不可重复计入 input_tokens，避免用量翻倍",
        summaryEn: "Exclude Codex cache_write from input_tokens to prevent double counting",
        categoryZh: "避坑",
        categoryEn: "Pitfall",
        project: "CodePal",
        pinned: true,
        archived: false,
      },
      {
        id: "mem-raf-suspend",
        summaryZh: "原生壳最小化或窗口遮挡时须触发 appVisible(false) 停帧",
        summaryEn: "Call appVisible(false) to suspend rAF when the native window hides",
        categoryZh: "性能",
        categoryEn: "Perf",
        project: "Atlas",
        pinned: true,
        archived: false,
      },
      {
        id: "mem-native-approval",
        summaryZh: "原生审批与命令执行留在宿主，CodePal 仅负责唤起与摘要共享",
        summaryEn: "Keep approvals in native hosts; CodePal only jumps and shares briefs",
        categoryZh: "边界",
        categoryEn: "Boundary",
        project: "CodePal",
        pinned: false,
        archived: false,
      },
      {
        id: "mem-source-key",
        summaryZh: "历史回填严格按 source_key 幂等去重，兼容离线迁移",
        summaryEn: "Deduplicate history backfill idempotently by source_key",
        categoryZh: "架构",
        categoryEn: "Arch",
        project: "Orbit",
        pinned: false,
        archived: false,
      },
    ],
    skills: [
      {
        id: "skill-verify-gate",
        name: "verify-gate",
        descZh: "交付前统一跑 lint、测试、构建与 diff 检查",
        descEn: "Run lint, tests, build, and git diff check before handoff",
        tools: ["claude", "codex", "cursor", "antigravity"],
        enabled: true,
      },
      {
        id: "skill-board-consult",
        name: "board-consult",
        descZh: "跨工具接手前通过只读 CLI 按需查询对应产品的工程公告牌",
        descEn: "Query product-scoped engineering board notes via read-only CLI on handoff",
        tools: ["claude", "codex", "antigravity", "gemini"],
        enabled: true,
      },
      {
        id: "skill-handoff-brief",
        name: "handoff-brief",
        descZh: "切换 Agent 时生成脱敏后的目标、分支与改动文件交接包",
        descEn: "Export redacted objective, branch, and touched files when switching agents",
        tools: ["claude", "codex", "cursor"],
        enabled: true,
      },
    ],
    mcp: [
      {
        id: "mcp-codepal-board",
        name: "codepal-board",
        transport: "stdio · readonly",
        p95Ms: 18,
        errorRate: 0,
        overhead: "low",
        agents: ["claude", "codex", "antigravity"],
        enabled: true,
      },
      {
        id: "mcp-git-readonly",
        name: "git-readonly",
        transport: "cli · lock-free",
        p95Ms: 42,
        errorRate: 0,
        overhead: "low",
        agents: ["claude", "codex", "cursor", "gemini"],
        enabled: true,
      },
      {
        id: "mcp-playwright",
        name: "playwright-browser",
        transport: "stdio",
        p95Ms: 680,
        errorRate: 14,
        overhead: "high",
        agents: ["cursor", "claude"],
        enabled: true,
      },
      {
        id: "mcp-github",
        name: "github-mcp",
        transport: "http",
        p95Ms: 290,
        errorRate: 2,
        overhead: "low",
        agents: ["codex", "antigravity"],
        enabled: true,
      },
    ],
  };
}

export function isCivicPlot(plot: number): boolean {
  return (CIVIC_PLOT_INDICES as readonly number[]).includes(plot);
}

export function civicAtPlot(
  civic: CivicState,
  plot: number,
): CivicKind | undefined {
  return civic.plots[plot];
}

export function plotOfCivic(civic: CivicState, kind: CivicKind): number {
  for (const idx of CIVIC_PLOT_INDICES) {
    if (civic.plots[idx] === kind) return idx;
  }
  return -1;
}

export function buildCivic(
  civic: CivicState,
  plot: number,
  kind: CivicKind,
): boolean {
  if (!isCivicPlot(plot) || !CIVIC_KINDS.includes(kind)) return false;
  const existing = plotOfCivic(civic, kind);
  if (existing >= 0 && existing !== plot) delete civic.plots[existing];
  civic.plots[plot] = kind;
  return true;
}

export function demolishCivic(civic: CivicState, plot: number): boolean {
  if (!isCivicPlot(plot) || !civic.plots[plot]) return false;
  delete civic.plots[plot];
  return true;
}

export function toggleMount(
  civic: CivicState,
  kind: CivicKind,
  projectId: string,
): boolean {
  if (plotOfCivic(civic, kind) < 0) return false;
  const list = civic.mounted[kind];
  const idx = list.indexOf(projectId);
  if (idx >= 0) list.splice(idx, 1);
  else list.push(projectId);
  return true;
}

export function mountedCivicsForProject(
  civic: CivicState,
  projectId: string,
): CivicKind[] {
  return CIVIC_KINDS.filter(
    (kind) =>
      plotOfCivic(civic, kind) >= 0 && civic.mounted[kind].includes(projectId),
  );
}

export function civicActiveCount(civic: CivicState, kind: CivicKind): number {
  if (kind === "library") return civic.library.filter((x) => x.active).length;
  if (kind === "memory") return civic.memory.filter((x) => !x.archived).length;
  if (kind === "skills") return civic.skills.filter((x) => x.enabled).length;
  return civic.mcp.filter((x) => x.enabled).length;
}

export function archiveBoardNoteToLibrary(
  civic: CivicState,
  note: BoardNote,
  sourceName: string,
  projectName: string,
): { ok: boolean; needsBuild?: boolean; entryId?: string } {
  if (plotOfCivic(civic, "library") < 0)
    return { ok: false, needsBuild: true };
  const entryId = "board-lib-" + note.id;
  if (civic.library.some((item) => item.id === entryId))
    return { ok: false, entryId };
  civic.library.unshift({
    id: entryId,
    titleZh: note.libraryTitleZh,
    titleEn: note.libraryTitleEn,
    source: `${sourceName} · ${projectName}`,
    scope: projectName,
    active: true,
    promotedFromBoard: true,
  });
  if (!civic.mounted.library.includes(projectName))
    civic.mounted.library.push(projectName);
  return { ok: true, entryId };
}

export function distillBoardNoteToSkill(
  civic: CivicState,
  note: BoardNote,
  sourceTool: string,
): { ok: boolean; needsBuild?: boolean; skillId?: string } {
  if (plotOfCivic(civic, "skills") < 0) return { ok: false, needsBuild: true };
  const skillId = "board-skill-" + note.id;
  if (civic.skills.some((item) => item.id === skillId))
    return { ok: false, skillId };
  const tools = [...new Set([sourceTool, "claude", "codex", "cursor"])];
  civic.skills.unshift({
    id: skillId,
    name: note.skillName,
    descZh: note.skillDescZh,
    descEn: note.skillDescEn,
    tools,
    enabled: true,
    promotedFromBoard: true,
  });
  return { ok: true, skillId };
}

export function serializeCivic(civic: CivicState): SavedCivic {
  return {
    plots: { ...civic.plots },
    mounted: {
      library: [...civic.mounted.library],
      memory: [...civic.mounted.memory],
      skills: [...civic.mounted.skills],
      mcp: [...civic.mounted.mcp],
    },
  };
}
