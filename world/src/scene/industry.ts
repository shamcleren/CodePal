import { bayStations, stationOffset, type Resident } from "../domain/life";
import { Parts } from "./parts";
import {
  AGENT_BAY_POS,
  CIVIC_PLOTS,
  PRODUCT_DOCKS,
  bayState,
  state,
  type AgentBayId,
  type GridWindow,
  type Project,
} from "../domain/model";
import { bayColor, vendorColor } from "./people";
import type { ProductBoard } from "../domain/board";
import type { CivicKind, CivicState } from "../domain/civic";

export function quay(b: Parts, size: number, accent: number) {
  const s = b.skin,
    r = size / 2;
  b.box(0, -0.7, 0, size, 1.24, size, s.black);
  b.box(0, -0.42, 0, size + 0.15, 0.46, size + 0.15, s.steel);
  b.box(0, -0.16, 0, size + 0.22, 0.23, size + 0.22, s.dark);
  b.box(0, -0.05, 0, size, 0.1, size, s.deck);
  for (let i = -1; i <= 1; i++)
    for (let j = -1; j <= 1; j++)
      b.box(
        (i * size) / 3,
        0.005,
        (j * size) / 3,
        size / 3 - 0.04,
        0.018,
        size / 3 - 0.04,
        s.tile,
      );
  for (const sign of [-1, 1]) {
    for (let i = -3; i <= 3; i++) {
      const p = (i * size) / 8;
      for (const side of [true, false]) {
        const x = side ? p : sign * r,
          z = side ? sign * r : p;
        b.box(
          x,
          -0.54,
          z,
          side ? 0.24 : 0.36,
          1.08,
          side ? 0.36 : 0.24,
          s.dark,
        );
        if (i % 2 === 0) {
          b.box(x, 0.04, z, 0.22, 0.08, 0.22, s.alloy);
          b.box(x, 0.1, z, 0.13, 0.05, 0.13, accent, true);
          b.glow(x, 0.15, z, 0.65, accent);
        }
      }
    }
    for (const k of [-1, 1]) {
      b.box(sign * r, -0.54, k * r, 0.48, 1.28, 0.48, s.dark);
      b.box(sign * r, 0.13, k * r, 0.44, 0.09, 0.44, s.metal);
      b.box(
        sign * (r + 0.08),
        -0.24,
        k * r * 0.56,
        0.05,
        0.08,
        r * 0.52,
        accent,
        true,
      );
      b.box(
        k * r * 0.56,
        -0.24,
        sign * (r + 0.08),
        r * 0.52,
        0.08,
        0.05,
        accent,
        true,
      );
    }
  }
}

function shed(
  b: Parts,
  x: number,
  z: number,
  w: number,
  d: number,
  h: number,
  top: number,
) {
  const s = b.skin;
  b.shade(x, z, w * 1.9, d * 1.9);
  b.box(x, h / 2, z, w, h, d, s.steel);
  b.box(x, h * 0.52, z, w + 0.04, h * 0.72, d + 0.04, s.pale);
  for (let k = 0; k < Math.ceil(h / 1.05); k++) {
    const y = h - 0.4 - k * 0.86;
    if (y < 0.32) break;
    b.box(x, y, z, w + 0.08, 0.34, d + 0.08, s.dark);
    for (let i = 0; i < Math.floor(w / 0.42); i++) {
      const p = x - w / 2 + 0.25 + i * 0.4;
      b.box(
        p,
        y,
        z + d / 2 + 0.045,
        0.25,
        0.16,
        0.025,
        (i + k) % 4 === 1 ? s.steel : i % 3 === 0 ? s.lamp : s.beam,
        true,
      );
    }
  }
  b.box(x, h, z, w + 0.18, 0.18, d + 0.18, s.dark);
  b.box(x, h + 0.12, z, w + 0.06, 0.09, d + 0.06, top);
}

function crane(b: Parts, x: number, z: number, h: number) {
  const s = b.skin;
  b.cyl(x, 0.26, z, 0.62, 0.52, s.steel);
  b.cyl(x, 0.56, z, 0.44, 0.16, s.metal);
  for (const r of [-1, 1])
    for (const t of [-1, 1])
      b.box(x + r * 0.22, h * 0.5, z + t * 0.22, 0.09, h, 0.09, s.metal);
  b.box(x - 0.4, h, z, 4.3, 0.16, 0.44, s.metal);
  b.box(x + 1.25, h - 0.18, z, 0.9, 0.42, 0.64, s.dark);
  b.box(x, h + 0.46, z, 0.18, 0.84, 0.18, s.metal);
  for (const v of [-2.4, 1.7])
    b.line([x, h + 0.86, z], [x + v, h + 0.1, z], 0.045, s.dark);
  b.line([x - 2.0, h, z], [x - 2.0, h * 0.48, z], 0.036, s.dark);
  b.box(x - 2.0, h * 0.48, z, 0.22, 0.18, 0.22, s.lamp, true);
  b.box(x, h + 0.92, z, 0.13, 0.12, 0.13, s.error, true);
}

function pine(b: Parts, x: number, z: number, h: number) {
  const s = b.skin;
  b.shade(x, z, 1.4, 1.4);
  b.cyl(x, h * 0.28, z, 0.075, h * 0.55, s.dark);
  for (let i = 0; i < 3; i++)
    b.cyl(
      x,
      h * (0.48 + i * 0.18),
      z,
      h * (0.31 - i * 0.05),
      h * 0.48,
      s.night
        ? [0x195756, 0x24716b, 0x348774][i]
        : [0x387378, 0x629da4, 0xe2faff][i],
      false,
      6,
      0.02,
    );
}

function lantern(b: Parts, x: number, z: number, color: number) {
  const s = b.skin;
  b.cyl(x, 0.96, z, 0.046, 1.88, s.dark);
  b.box(x, 1.9, z, 0.34, 0.11, 0.34, s.dark);
  b.box(x, 1.84, z, 0.28, 0.05, 0.28, color, true);
  b.glow(x, 1.82, z, 0.95, color, true);
}

// Upstream CodeAgent Production Bay (Workbench + Integrated Diegetic Power Tower + Worker Desks)
export function agentBay(
  b: Parts,
  bayId: AgentBayId,
  workers: Resident[],
  windowReading: GridWindow | undefined,
  highlight: boolean,
) {
  const s = b.skin;
  const col = bayColor(bayId, s);
  const flag = bayState(workers);
  const accent =
    flag === "error"
      ? s.error
      : flag === "waiting"
        ? s.warning
        : workers.length
          ? col
          : s.steel;
  b.locate(...AGENT_BAY_POS[bayId]);
  quay(b, 6.2, accent);

  // Rear workshop canopy framing the agent workbench
  b.shade(-0.8, -1.65, 4.6, 2.8);
  b.box(-0.75, 1.25, -1.65, 3.6, 2.4, 2.1, s.dark);
  b.box(-0.75, 1.4, -1.65, 3.66, 1.65, 2.14, s.steel);
  // Signature tool brand light ribbon across the gantry forehead
  b.box(-0.75, 2.32, -0.56, 3.4, 0.22, 0.14, col, true);
  b.glow(-0.75, 2.32, -0.45, 2.2, col, true);
  b.box(-0.75, 2.52, -1.65, 3.82, 0.18, 2.3, s.dark);
  b.box(-0.75, 2.66, -1.65, 3.6, 0.09, 2.08, highlight ? col : s.roof);

  // Integrated Diegetic Subscription Power Tower at back-right of bay (zero attribution ambiguity!)
  if (bayId !== "gemini") {
    const off = !windowReading || windowReading.stale;
    const pct = off ? 0 : windowReading.pace.remainingPercent;
    const segments = off ? 0 : Math.round(pct / 10);
    const warn = !off && (windowReading.pace.willExhaustBeforeReset || pct < 20);
    const px = 1.98,
      pz = -1.62;
    b.shade(px, pz, 2.3, 2.3);
    b.box(px, 0.24, pz, 1.48, 0.42, 1.48, s.dark);
    b.box(px, 2.18, pz, 0.96, 3.55, 0.96, s.black);
    for (let k = 0; k < 10; k++) {
      const lit = k < segments;
      const segColor = warn && lit ? s.warning : col;
      b.box(
        px,
        0.62 + k * 0.31,
        pz,
        1.06,
        0.2,
        1.06,
        lit ? segColor : s.dark,
        lit,
      );
    }
    // Crown warning strobe when low / projected to exhaust before reset
    b.box(px, 3.92, pz, 1.12, 0.2, 1.12, s.alloy);
    b.cyl(px, 4.18, pz, 0.4, 0.3, warn ? s.warning : col, true, 12);
    if (warn) b.glow(px, 4.35, pz, 2.8, s.warning, true);
    else b.glow(px, 4.25, pz, 1.5, col);
  } else {
    // Off-grid unmetered CLI telemetry antenna (Gemini CLI)
    const px = 1.95,
      pz = -1.6;
    b.box(px, 0.55, pz, 1.2, 1.0, 1.2, s.dark);
    b.cyl(px, 2.35, pz, 0.14, 2.9, s.alloy, false, 8, 0.55);
    b.cyl(px, 3.85, pz, 0.32, 0.26, col, true, 8);
    b.glow(px, 3.95, pz, 1.8, col, true);
  }

  // Forward-facing worker consoles + conveyor dispatch chutes
  const visibleCount = Math.min(3, Math.max(1, workers.length));
  const offsets =
    workers.length === 0
      ? [0]
      : Array.from({ length: visibleCount }, (_, i) =>
          stationOffset(i, visibleCount),
        );

  offsets.forEach((dx, idx) => {
    const w = workers[idx];
    const vCol = w ? vendorColor(w.vendor, s) : s.steel;
    b.shade(dx, 2.45, 2.0, 1.9);
    // Console facing south (worker stands at z=+1.95 facing z=+2.55)
    b.box(dx, 0.2, 2.68, 1.28, 0.36, 0.5, s.dark);
    b.box(dx, 0.42, 2.68, 1.38, 0.1, 0.56, s.alloy);
    // Tilted glowing monitor facing worker
    b.box(dx, 0.72, 2.84, 1.04, 0.54, 0.12, s.black);
    b.box(dx, 0.72, 2.77, 0.88, 0.38, 0.03, vCol, Boolean(w));
    // Floor station pad + conveyor feeder port on south quay wall
    b.box(dx, 0.045, 1.95, 1.28, 0.03, 1.15, w ? vCol : s.steel, Boolean(w));
    b.box(dx, 0.32, 3.16, 0.78, 0.36, 0.35, s.dark);
    b.box(dx, 0.52, 3.16, 0.54, 0.06, 0.28, vCol, Boolean(w));
  });

  // Bay perimeter safety strip
  b.box(0, 0.04, 0.55, 5.9, 0.025, 0.42, s.steel);
  for (const x of [-2.85, 2.85]) lantern(b, x, 0.6, s.lamp);
}

// Downstream Product (Project) Assembly Dock + Physical Per-Product Mini-Board + Git Cargo Barge
export function productDock(
  b: Parts,
  project: Project,
  slotIdx: number,
  board: ProductBoard | undefined,
  mountedCivics: CivicKind[],
  highlight: boolean,
) {
  const s = b.skin;
  const flag = state(project);
  const accent =
    flag === "error"
      ? s.error
      : flag === "waiting"
        ? s.warning
        : highlight
          ? s.beam
          : s.roof;
  b.locate(...PRODUCT_DOCKS[slotIdx]);
  quay(b, 6.8, accent);

  // North conveyor intake gantry (receives orthogonal belts from upstream agent bays)
  b.box(0, 0.42, -3.15, 5.4, 0.76, 0.56, s.dark);
  for (const sx of [-2.4, 2.4]) b.box(sx, 1.25, -3.15, 0.38, 1.9, 0.46, s.alloy);
  b.box(0, 2.15, -3.15, 5.3, 0.28, 0.42, s.metal);
  b.box(0, 2.02, -2.92, 4.4, 0.09, 0.06, accent, true);

  // Distinct Product Assembly Hall silhouette per slot
  if (slotIdx === 0) {
    // CodePal flagship assembly hall + twin status stacks
    shed(b, -0.75, -0.35, 3.1, 2.9, 2.95, s.metal);
    b.cyl(1.9, 1.85, -1.25, 0.48, 3.6, s.dark, false, 10, 0.78);
    b.cyl(1.9, 3.45, -1.25, 0.5, 0.2, accent, true, 10);
  } else if (slotIdx === 1) {
    // Atlas dual-tower daemon lab
    shed(b, -1.15, -0.5, 2.2, 2.6, 3.6, s.roof);
    shed(b, 1.2, -0.7, 1.9, 2.1, 2.35, s.pale);
    b.cyl(-1.15, 4.4, -0.5, 0.08, 1.4, s.alloy, false, 6);
    b.cyl(-1.15, 5.12, -0.5, 0.14, 0.14, accent, true, 8);
  } else if (slotIdx === 2) {
    // Helix industrial crane & guard bay
    shed(b, -1.45, -0.45, 2.15, 2.6, 2.2, s.metal);
    crane(b, 1.45, -0.75, 3.85);
  } else {
    // Orbit geodesic archive-assembly bay + pines
    shed(b, -0.65, -0.35, 3.2, 2.6, 1.9, s.roof);
    b.cyl(-0.65, 2.28, -0.35, 1.2, 0.48, s.alloy, false, 14);
    b.rock(-0.65, 2.62, -0.35, 1.22, 1.15, 1.22, s.pale);
    b.cyl(-0.65, 2.56, -0.35, 1.24, 0.08, accent, true, 14);
    pine(b, 2.1, -1.2, 1.75);
  }

  // Diegetic mounted civic socket beacons along front-left deck edge
  for (let i = 0; i < 4; i++) {
    const k = mountedCivics[i];
    const sx = -2.45 + i * 0.72;
    const c = k
      ? s.civic[k === "library" ? 0 : k === "memory" ? 1 : k === "skills" ? 2 : 3]
      : s.black;
    b.box(sx, 0.12, 2.55, 0.44, 0.18, 0.44, s.dark);
    b.box(sx, 0.24, 2.55, 0.3, 0.07, 0.3, c, Boolean(k));
  }

  // Dedicated Physical Per-Product Bulletin Board on front-right corner (diegetic sticky notes!)
  const bx = 1.95,
    bz = 2.55;
  for (const leg of [-0.72, 0.72])
    b.box(bx + leg, 0.68, bz, 0.1, 1.32, 0.12, s.dark);
  b.box(bx, 1.18, bz, 2.15, 1.18, 0.18, s.black);
  b.box(bx, 1.8, bz, 2.26, 0.11, 0.24, s.metal);
  const notes = board?.notes ?? [];
  for (let i = 0; i < 3; i++) {
    const n = notes[i];
    const nx = bx + (i - 1) * 0.62;
    const cardCol = !n
      ? s.dark
      : n.published
        ? s.beam
        : s.steel;
    b.box(nx, 1.18, bz + 0.11, 0.48, 0.72, 0.04, cardCol, Boolean(n?.published));
    if (n && n.retrievedBy.size > 0) {
      b.box(nx, 1.46, bz + 0.145, 0.18, 0.16, 0.04, s.lamp, true);
    }
  }

  // South Shipping Berth + Moored Cargo Barge carrying today's Git commits as colored containers!
  b.box(-0.6, -0.35, 4.1, 1.2, 0.6, 1.6, s.dark);
  b.box(-0.6, -0.02, 4.1, 1.0, 0.08, 1.5, s.steel);
  // Cargo barge moored parallel to southern dock face
  const shipX = -0.35,
    shipZ = 5.55;
  b.box(shipX, -0.68, shipZ, 4.1, 0.54, 1.36, s.dark);
  b.box(shipX, -0.38, shipZ, 3.92, 0.12, 1.26, s.metal);
  b.box(shipX + 1.45, -0.04, shipZ, 0.82, 0.62, 0.96, s.pale);
  b.box(shipX + 1.45, 0.12, shipZ, 0.85, 0.16, 1.0, s.black);
  b.box(shipX + 1.45, 0.34, shipZ, 0.32, 0.14, 0.32, s.lamp, true);
  // Stack containers proportional to project.commitsToday (diegetic daily output!)
  const crates = Math.min(6, Math.max(1, project.commitsToday));
  const palette = [s.beam, s.metal, s.roof, s.lamp, s.vendor.anthropic, s.vendor.google];
  for (let cIdx = 0; cIdx < crates; cIdx++) {
    const colIdx = cIdx % 3;
    const layer = Math.floor(cIdx / 3);
    b.box(
      shipX - 1.15 + colIdx * 0.82,
      -0.02 + layer * 0.56,
      shipZ,
      0.7,
      0.5,
      0.92,
      palette[cIdx % palette.length],
    );
  }
}

// Rear R&D Civic Infrastructure (Library / Memory Vault / Skill Spire / MCP Foundry)
export function civicBuilding(
  b: Parts,
  kind: CivicKind,
  idx: number,
  civic: CivicState,
) {
  const s = b.skin;
  const accent =
    s.civic[
      kind === "library" ? 0 : kind === "memory" ? 1 : kind === "skills" ? 2 : 3
    ];
  b.locate(...CIVIC_PLOTS[idx]);
  quay(b, 6.4, accent);

  if (kind === "library") {
    const activeDocs = civic.library.filter((x) => x.active).length;
    b.shade(0, -0.3, 5.8, 5.2);
    shed(b, -1.35, -0.9, 2.1, 2.3, 1.9, s.roof);
    shed(b, 1.35, -0.9, 2.1, 2.3, 1.9, s.roof);
    b.box(0, 1.0, -0.65, 4.9, 1.85, 2.4, s.dark);
    for (let i = -4; i <= 4; i++) {
      const lit = i + 4 < activeDocs * 2;
      b.box(i * 0.48, 1.08, 0.6, 0.28, 0.85, 0.05, lit ? s.lamp : s.steel, lit);
      b.box(i * 0.48, 0.44, 0.6, 0.28, 0.22, 0.05, accent, true);
    }
    b.cyl(0, 2.1, -0.65, 1.78, 0.5, s.alloy, false, 16);
    b.cyl(0, 2.4, -0.65, 1.82, 0.12, accent, true, 16);
    b.rock(0, 2.58, -0.65, 1.68, 1.58, 1.68, s.pale);
    b.cyl(0, 4.18, -0.65, 0.2, 0.22, accent, true, 8);
    b.glow(0, 4.28, -0.65, 2.3, accent, true);
    for (const x of [-2.35, 2.35]) pine(b, x, 1.8, 1.55);
  } else if (kind === "memory") {
    const activeMems = civic.memory.filter((x) => !x.archived).length;
    b.shade(0, -0.3, 5.8, 5.2);
    b.box(0, 0.58, -0.4, 4.7, 1.1, 3.6, s.dark);
    b.box(0, 1.24, -0.4, 3.8, 0.48, 2.9, s.steel);
    b.box(0, 2.05, -0.4, 2.6, 1.4, 2.0, s.pale);
    b.box(0, 2.86, -0.4, 2.4, 0.1, 1.7, accent, true);
    b.box(0, 0.72, 1.48, 1.5, 1.05, 0.24, s.black);
    b.box(0, 0.76, 1.62, 0.96, 0.66, 0.05, accent, true);
    for (const x of [-1.95, 1.95]) {
      for (const z of [-1.7, 0.75]) {
        b.cyl(x, 1.65, z, 0.46, 3.15, s.dark, false, 8);
        for (let k = 0; k < 5; k++) {
          const lit = k < Math.min(5, activeMems + 1);
          b.cyl(x, 0.55 + k * 0.52, z, 0.36, 0.3, lit ? accent : s.steel, lit, 8);
        }
        b.cyl(x, 3.3, z, 0.5, 0.18, s.alloy, false, 8);
      }
    }
    b.cyl(0, 3.65, -0.4, 0.09, 1.4, s.alloy, false, 6);
    b.cyl(0, 4.38, -0.4, 0.2, 0.2, accent, true, 8);
  } else if (kind === "skills") {
    b.shade(0, -0.15, 5.6, 5.6);
    b.cyl(0, 0.4, -0.15, 2.45, 0.76, s.dark, false, 8);
    b.cyl(0, 0.95, -0.15, 1.95, 0.45, s.steel, false, 8);
    b.cyl(0, 1.24, -0.15, 2.0, 0.09, accent, true, 8);
    b.cyl(0, 2.55, -0.15, 1.15, 2.5, s.pale, false, 8, 0.74);
    b.cyl(0, 4.02, -0.15, 0.82, 0.64, s.dark, false, 8);
    b.cyl(0, 4.72, -0.15, 0.44, 0.96, accent, true, 8, 0.45);
    b.glow(0, 4.88, -0.15, 2.9, accent, true);
    for (let j = 0; j < 4; j++) {
      const a = (j * Math.PI) / 2 + Math.PI / 4;
      const dx = Math.sin(a),
        dz = Math.cos(a);
      b.line(
        [dx * 2.15, 0.55, -0.15 + dz * 2.15],
        [dx * 0.78, 3.75, -0.15 + dz * 0.78],
        0.2,
        s.dark,
      );
      b.line(
        [dx * 2.15, 0.72, -0.15 + dz * 2.15],
        [dx * 0.9, 3.75, -0.15 + dz * 0.9],
        0.08,
        accent,
        true,
      );
    }
  } else {
    const hasHighOverhead = civic.mcp.some(
      (m) => m.enabled && m.overhead === "high",
    );
    b.shade(0, -0.3, 5.8, 5.2);
    shed(b, -1.5, -0.9, 2.0, 2.4, 2.3, s.metal);
    for (const z of [-1.7, -0.1]) {
      b.cyl(1.45, 1.25, z, 0.82, 2.4, s.dark, false, 12);
      b.cyl(1.45, 1.25, z, 0.88, 0.2, accent, true, 12);
      b.cyl(1.45, 2.0, z, 0.88, 0.2, accent, true, 12);
      b.cyl(1.45, 2.6, z, 0.58, 0.36, s.alloy, false, 12);
    }
    b.line([-0.6, 1.8, -1.5], [1.45, 1.8, -1.7], 0.15, s.metal);
    b.line([-0.6, 1.8, -0.3], [1.45, 1.8, -0.1], 0.15, accent, true);
    crane(b, 1.7, 1.35, 2.85);
    for (let j = 0; j < 4; j++) {
      const x = -2.0 + j * 0.8;
      const warnRack = j === 2 && hasHighOverhead;
      b.box(x, 0.45, 1.55, 0.62, 0.82, 0.95, s.dark);
      b.box(x, 0.91, 1.55, 0.48, 0.1, 0.72, warnRack ? s.warning : accent, true);
      if (warnRack) b.glow(x, 1.12, 1.55, 1.6, s.warning, true);
    }
  }
}

export function vacantCivicPlot(b: Parts, idx: number) {
  const s = b.skin;
  b.locate(...CIVIC_PLOTS[idx]);
  for (let i = 0; i < 5; i++) {
    const a = i * 2.4 + idx * 0.7,
      r = 0.65 + (i % 3) * 0.65;
    b.rock(
      Math.sin(a) * r,
      -0.86,
      Math.cos(a) * r,
      1.3,
      1.15 + (i % 2) * 0.3,
      1.3,
      s.night ? s.steel : s.pale,
    );
  }
  for (const sx of [-2.1, 2.1])
    for (const sz of [-2.1, 2.1]) {
      b.cyl(sx, -0.35, sz, 0.14, 1.08, s.dark, false, 6);
      b.cyl(sx, 0.24, sz, 0.09, 0.13, s.beam, true, 6);
    }
}

export function remoteScenery(b: Parts) {
  const s = b.skin;
  for (let i = 0; i < 72; i++) {
    const a = i * 2.399,
      r = 28 + ((i * 13) % 20),
      w = 2 + (i % 5);
    b.locate(Math.cos(a) * r, Math.sin(a) * r);
    b.rock(
      0,
      -2.1,
      0,
      w,
      1.6 + (i % 6) * 0.72,
      w * 0.88,
      s.night ? s.dark : s.pale,
    );
  }
  for (let i = 0; i < 14; i++) {
    const a = i * 2.399,
      r = 22.8 + (i % 4);
    b.locate(Math.cos(a) * r, Math.sin(a) * r, a);
    b.cyl(0, -0.83, 0, 0.24, 0.44, s.metal, false, 8);
    b.cyl(0, -0.29, 0, 0.055, 0.78, s.pale, false, 6);
    b.cyl(0, 0.16, 0, 0.08, 0.14, s.lamp, true, 8);
    b.glow(0, 0.26, 0, 0.82, s.lamp, true);
  }
}
