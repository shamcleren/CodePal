import {
  AGENT_BAY_IDS,
  AGENT_BAY_POS,
  type ActivityEntry,
  type AgentBayId,
  type City,
  type ModelTier,
  type ModelVendor,
  type ReasoningEffort,
  type State,
} from "./model.ts";

export type Resident = {
  id: string;
  name: string;
  project: string;
  productSlot: number;
  branch?: string;
  bay: AgentBayId;
  bayIndex: number;
  tool: string;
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
  x: number;
  z: number;
  yaw: number;
};

export const names = [
  "Pip",
  "Cleo",
  "Kit",
  "Nova",
  "Rex",
  "Ember",
  "Dot",
  "Flux",
  "Milo",
];

// Up to 3 visible worker stations along the front edge of each CodeAgent workbench
export const bayStations = [-1.85, 0, 1.85];

export function stationOffset(index: number, count: number): number {
  if (count <= 1) return 0;
  if (count === 2) return index === 0 ? -1.35 : 1.35;
  return bayStations[index % 3];
}

export function population(
  city: City,
  productSlots: string[],
  demo: boolean,
): Resident[] {
  const people: Resident[] = [];
  const byBay = new Map<AgentBayId, typeof city.agents>();
  for (const bay of AGENT_BAY_IDS) byBay.set(bay, []);
  for (const agent of city.agents) {
    byBay.get(agent.bay)!.push(agent);
  }
  const branchByProject = new Map(
    city.projects.map((p) => [p.id, p.branch]),
  );

  for (const bay of AGENT_BAY_IDS) {
    const list = byBay.get(bay)!;
    const [bx, bz] = AGENT_BAY_POS[bay];
    const visibleCount = Math.min(3, list.length);
    list.forEach((a, bayIndex) => {
      const identity = Number(a.id.split("-")[1]);
      const dx = stationOffset(bayIndex, visibleCount);
      people.push({
        id: a.id,
        name: demo ? names[identity] || a.tool : "",
        project: a.project,
        productSlot: productSlots.indexOf(a.project),
        branch: branchByProject.get(a.project),
        bay,
        bayIndex,
        tool: a.tool,
        status: a.status,
        at: a.at,
        model: a.model,
        shortModel: a.shortModel,
        vendor: a.vendor,
        tier: a.tier,
        effort: a.effort,
        contextPercent: a.contextPercent,
        hostApp: a.hostApp,
        summaryZh: a.summaryZh,
        summaryEn: a.summaryEn,
        recentLog: a.recentLog,
        x: bx + dx,
        z: bz + 1.95,
        yaw: a.status === "waiting" ? 0.25 : a.status === "error" ? -0.2 : 0,
      });
    });
  }
  return people;
}
