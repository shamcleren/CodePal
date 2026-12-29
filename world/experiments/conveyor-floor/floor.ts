import * as T from "three";
import { Parts } from "../src/parts";
import { skins } from "../src/skins";
import { products, tools, last, assembled, type Product } from "./line.ts";

export const centers = [-10.8, -3.6, 3.6, 10.8];
export const colors = [0xff9666, 0x5acbff, 0xe4eeff, 0xbb9eff];
export const paint = {
  error: 0xff6557,
  working: 0x58deff,
  waiting: 0xffca57,
  ok: 0x53f5bf,
};
const steel = 0x637b94,
  plate = 0x445e76,
  iron = 0x24374e,
  dark = 0x112438,
  black = 0x081725,
  white = 0xd3e5ec,
  orange = 0xff9235,
  yellow = 0xffca62,
  aqua = 0x67f3ed;
const all = products.flatMap((p, id) =>
  p.team.map(([name, tool], actor) => ({
    id,
    name,
    actor,
    tool,
    station: tools.indexOf(tool),
  })),
);
export const crew = all.map((worker) => {
  const peers = all.filter((m) => m.station === worker.station);
  const dx =
    (peers.indexOf(worker) - (peers.length - 1) / 2) *
    (peers.length === 2 ? 2.9 : 2.04);
  return { ...worker, x: centers[worker.station] + dx };
});
type Worker = (typeof crew)[number];
export const workerFor = (p: Product, event: number) =>
  crew.find(
    (c) => c.id === products.indexOf(p) && c.actor === p.history[event].actor,
  )!;

type Tick = (time: number) => void;
function group(
  parent: T.Object3D,
  x: number,
  y: number,
  z: number,
  draw: (parts: Parts) => void,
) {
  const g = new T.Group();
  g.position.set(x, y, z);
  const b = new Parts(skins.foundry);
  draw(b);
  b.finish(g);
  parent.add(g);
  return g;
}
function platform(b: Parts) {
  b.box(0, -0.81, 1, 30.6, 1.4, 15.8, black);
  b.box(0, -0.52, 1, 30.75, 0.32, 15.9, iron);
  b.box(0, -0.16, 1, 30.82, 0.24, 15.95, steel);
  for (let x = -15; x <= 15; x++) {
    b.box(x, -0.02, 1, 0.977, 0.1, 15.9, x % 2 ? 0x354b60 : 0x394f63);
    b.box(x, -0.65, 9, 0.89, 0.82, 0.16, dark);
    if (x % 3 === 0) {
      b.box(x, -0.43, 9.1, 0.59, 0.15, 0.08, aqua, true);
      b.glow(x, -0.43, 9.18, 1.8, aqua, true);
    }
  }
  for (const s of [-1, 1]) {
    for (let z = -6; z <= 8; z += 2) {
      b.box(s * 15.45, -0.11, z, 0.32, 0.62, 1.5, dark);
      b.box(s * 15.46, 0.23, z, 0.34, 0.1, 1.34, z % 4 === 0 ? orange : steel);
      b.box(s * 15.42, 0.53, z, 0.12, 0.74, 0.12, orange);
    }
    b.box(s * 15.42, 0.9, 1, 0.11, 0.1, 14.2, yellow);
    b.box(s * 15.42, 0.54, 1, 0.07, 0.06, 14, yellow);
    for (const z of [-5.94, -5.61]) {
      b.box(0, 0.23, z, 30, 0.28, 0.26, z === -5.94 ? orange : steel);
      for (let x = -14; x <= 14; x += 2)
        b.box(x, 0.23, z, 0.11, 0.36, 0.31, dark);
    }
  }
  for (let x = -15; x <= 15; x += 1.5) {
    b.box(x, 0.65, -6.58, 0.09, 1.22, 0.09, steel);
    b.box(x, 1.26, -6.58, 0.1, 0.06, 0.1, white, true);
  }
  b.box(0, 1, -6.58, 30, 0.1, 0.09, orange);
  b.box(0, 0.45, -6.58, 30, 0.07, 0.06, steel);
  // Recessed roller track with alternating sleepers and hazard markings.
  b.box(0, 0.13, 3.93, 29.4, 0.3, 1.54, black);
  for (let i = -61; i <= 61; i++)
    b.box(i * 0.235, 0.32, 3.93, 0.186, 0.14, 1.21, plate);
  for (const z of [3.19, 4.67]) {
    b.box(0, 0.37, z, 29.6, 0.27, 0.19, steel);
    b.box(0, 0.54, z, 29.55, 0.08, 0.14, dark);
    for (let x = -14; x <= 14; x += 1) {
      b.box(x, 0.585, z, 0.59, 0.02, 0.069, x % 2 ? white : orange, true);
      b.box(x, 0.23, z, 0.11, 0.52, 0.26, dark);
    }
  }
  for (let i = 0; i < 4; i++) {
    const x = centers[i];
    b.shade(x, -1.9, 8.1, 7.4, 0.08);
    b.box(x, 0.16, -2.47, 6.86, 0.32, 5.62, iron);
    b.box(x, 0.34, -2.47, 6.64, 0.11, 5.46, plate);
    b.box(x, 0.419, -2.63, 6.36, 0.06, 4.9, iron);
    for (const d of [-1, 1]) {
      b.box(x + d * 3.13, 0.47, -2.7, 0.083, 0.09, 4.88, colors[i], true);
      b.box(x + d * 2.82, 0.68, -4.72, 0.63, 0.56, 0.59, black);
      b.box(x + d * 2.82, 1, -4.72, 0.58, 0.09, 0.55, colors[i], true);
    }
    for (let j = -8; j <= 8; j++)
      b.box(
        x + j * 0.34,
        0.44,
        -0.14,
        0.16,
        0.04,
        0.33,
        j % 2 ? dark : orange,
        false,
        -0.52,
      );
    // Each product has its own berth and an intake, independent of the tool above it.
    for (const d of [-1, 1]) {
      b.box(x + d * 0.64, 0.15, 5.45, 0.18, 0.3, 1.46, steel);
      b.box(x + d * 2.7, 0.11, 7.42, 0.24, 0.15, 2.38, steel);
      for (let j = 0; j < 5; j++)
        b.box(
          x + d * 2.7,
          0.21,
          6.47 + j * 0.49,
          0.21,
          0.06,
          0.2,
          orange,
          true,
        );
    }
    b.shade(x, 7.14, 6, 4, 0.07);
    b.cyl(x, 0.18, 7.11, 1.97, 0.35, black, false, 8);
    b.cyl(x, 0.4, 7.11, 1.84, 0.14, steel, false, 8);
    b.cyl(x, 0.51, 7.11, 1.63, 0.1, dark, false, 12);
    b.box(x, 0.19, 8.74, 3.47, 0.34, 0.26, black);
  }
}

function equipment(parent: T.Group, id: number, tick: Tick[]) {
  const c = colors[id],
    x = centers[id];
  const machine = group(parent, x, 0.46, -2.8, (b) => {
    for (const sign of [-1, 1]) {
      b.box(sign * 2.29, 0.49, -0.54, 1, 0.99, 2.89, plate);
      b.box(sign * 2.29, 1.03, -0.54, 1.01, 0.1, 2.9, steel);
      b.box(sign * 2.29, 0.52, 0.93, 0.81, 0.65, 0.07, dark);
      for (let n = 0; n < 4; n++)
        b.box(sign * 2.29, 0.32 + n * 0.13, 0.98, 0.68, 0.054, 0.04, steel);
      b.box(sign * 2.32, 1.85, -1.36, 0.82, 1.58, 0.79, iron);
      b.box(sign * 2.32, 2.67, -1.36, 0.87, 0.16, 0.84, c);
      b.box(sign * 2.32, 1.92, -0.95, 0.37, 0.88, 0.08, black);
      for (let n = 0; n < 3; n++)
        b.box(sign * 2.32, 1.65 + n * 0.29, -0.88, 0.22, 0.09, 0.06, c, true);
    }
    b.cyl(0, 0.19, 0, 1.82, 0.38, black);
    b.cyl(0, 0.43, 0, 1.64, 0.12, c, true);
    b.cyl(0, 0.56, 0, 1.58, 0.2, steel);
    b.cyl(0, 0.7, 0, 1.42, 0.1, dark);
    b.glow(0, 0.78, 0, 4.1, c);
    if (id === 0) {
      // CAD table with two wing displays and an exploded drawing.
      for (const d of [-1, 1]) {
        b.locate(d * 1.73, -1.05, -d * 0.56);
        b.box(0, 1.87, 0, 1.75, 1.44, 0.2, black);
        b.box(0, 1.87, 0.115, 1.6, 1.28, 0.03, 0x29607c);
        for (let k = 0; k < 6; k++)
          b.box(
            -0.13 + (k % 3) * 0.12,
            1.42 + k * 0.18,
            0.14,
            k % 2 ? 0.83 : 1.18,
            0.048,
            0.025,
            k % 2 ? white : c,
            true,
          );
      }
    } else if (id === 1) {
      b.box(0.35, 0.88, 0.15, 1.44, 0.25, 1.29, steel);
      b.box(0.35, 1.035, 0.15, 1.22, 0.08, 1, 0x168a87);
      for (let j = 0; j < 5; j++)
        b.box(j * 0.24 - 0.13, 1.1, 0.1, 0.12, 0.04, 0.52, aqua, true);
    } else if (id === 2) {
      for (const d of [-1, 1]) {
        b.box(d * 1.57, 1.8, 0, 0.48, 3.56, 1.8, white);
        b.box(d * 1.57, 1.64, 0.91, 0.24, 2.63, 0.06, dark);
        b.box(d * 1.57, 1.67, 0.96, 0.09, 2.3, 0.04, c, true);
        b.box(d * 1.57, 0.53, 0, 0.71, 0.97, 1.97, steel);
      }
      b.box(0, 3.46, 0, 3.98, 0.68, 2, steel);
      b.box(0, 3.46, 1, 2.49, 0.41, 0.08, black);
      b.box(0, 3.79, 0, 3.7, 0.15, 1.81, white);
      for (let j = 0; j < 8; j++)
        b.box(-0.84 + j * 0.24, 3.46, 1.055, 0.15, 0.18, 0.03, c, true);
      b.box(0, 1.21, 0, 1.52, 0.9, 1.5, plate);
      b.box(0, 1.59, 0, 1.61, 0.15, 1.59, aqua, true);
      b.box(0, 1.74, 0, 1.45, 0.16, 1.45, white);
    } else {
      b.cyl(0, 1.01, 0, 0.84, 0.58, steel);
      b.cyl(0, 1.35, 0, 0.76, 0.11, c, true);
      for (const d of [-1, 1]) {
        b.line([d * 2.24, 1, -0.4], [d * 1.93, 2.77, 0], 0.38, steel);
        b.box(d * 1.93, 2.87, 0, 0.47, 0.36, 0.62, c, true);
      }
    }
  });
  if (id === 0) {
    const design = group(machine, 0, 1.9, 0, (b) => {
      for (const k of [-1, 1])
        for (const j of [-1, 1]) {
          b.box(0, k * 0.83, j * 0.83, 1.72, 0.052, 0.052, c, true);
          b.box(k * 0.83, 0, j * 0.83, 0.052, 1.72, 0.052, c, true);
          b.box(k * 0.83, j * 0.83, 0, 0.052, 0.052, 1.72, c, true);
          b.box(k * 0.83, j * 0.83, 0.83, 0.14, 0.14, 0.14, white, true);
        }
      for (let i = -1; i <= 1; i++)
        b.box(0, i * 0.39, 0, 1.15, 0.12, 1.15, i === 0 ? aqua : c, true);
      b.glow(0, 0, 0, 3.2, c, true);
    });
    tick.push((t) => {
      design.rotation.y = t * 0.45;
      design.position.y = 1.95 + 0.13 * Math.sin(t * 1.7);
    });
  } else if (id === 1) {
    // Two rigid links. Solve the elbow for the moving tool tip so the arm never stretches.
    const arm = (length: number) =>
      group(machine, 0, 0, 0, (b) => {
        b.box(0, length / 2, 0, 0.55, length, 0.57, orange);
        b.box(0, length / 2, 0.3, 0.33, length * 0.62, 0.04, black);
        b.box(0, length / 2, 0.33, 0.13, length * 0.5, 0.03, yellow, true);
        b.box(0, 0, 0, 0.74, 0.74, 0.79, iron);
        b.box(0, 0, 0.42, 0.49, 0.49, 0.12, white);
        b.box(0, 0, 0.5, 0.21, 0.21, 0.07, steel);
      });
    const base = arm(2.04),
      forearm = arm(1.85);
    base.position.set(-1.58, 0.79, 0.08);
    const tip = group(machine, 0, 0, 0.08, (b) => {
      b.box(0, 0, 0, 0.6, 0.53, 0.66, iron);
      b.cyl(0, -0.41, 0, 0.19, 0.39, orange);
      b.cyl(0, -0.68, 0, 0.09, 0.24, c, true);
      b.glow(0, -0.85, 0, 1.46, c, true);
    });
    tick.push((t) => {
      const dx = 1.93 + 0.48 * Math.sin(t * 1.75),
        dy = 1.12 + 0.42 * Math.max(0, Math.cos(t * 1.75));
      const a =
        Math.atan2(dy, dx) +
        Math.acos(
          (dx * dx + dy * dy + 2.04 ** 2 - 1.85 ** 2) /
            (4.08 * Math.hypot(dx, dy)),
        );
      base.rotation.z = a - Math.PI / 2;
      const ex = 2.04 * Math.cos(a),
        ey = 2.04 * Math.sin(a);
      forearm.position.set(-1.58 + ex, 0.79 + ey, 0.08);
      forearm.rotation.z = Math.atan2(dy - ey, dx - ex) - Math.PI / 2;
      tip.position.set(dx - 1.58, dy + 0.79, 0.08);
    });
  } else if (id === 2) {
    const scan = group(machine, 0, 2, 0, (b) => {
      b.box(0, 0, 0, 2.71, 0.042, 1.91, aqua, true);
      b.glow(0, 0.03, 0, 4, aqua);
      for (const s of [-1, 1])
        b.box(s * 1.59, 0, 1, 0.43, 0.25, 0.17, aqua, true);
    });
    tick.push((t) => {
      scan.position.y = 2.29 + 0.64 * Math.sin(t * 2.6);
    });
  } else {
    const core = group(machine, 0, 2.47, 0, (b) => {
      b.rock(0, 0, 0, 0.74, 0.74, 0.74, c);
      for (let i = 0; i < 24; i++) {
        const a = (i * Math.PI) / 12;
        b.box(
          1.43 * Math.sin(a),
          0,
          1.43 * Math.cos(a),
          0.32,
          0.16,
          0.19,
          i % 3 ? c : white,
          true,
          a,
        );
      }
      b.glow(0, 0, 0, 3.35, c, true);
    });
    tick.push((t) => {
      core.rotation.set(0.41 + 0.15 * Math.sin(t), t, 0.26);
      core.position.y = 2.49 + 0.13 * Math.cos(t);
    });
  }
  return machine;
}

function robot(parent: T.Group, w: Worker, ticks: Tick[]) {
  const ink = products[w.id].color;
  const body = group(parent, w.x, 0.16, 0.46, (b) => {
    b.shade(0, 0, 1.85, 1.41, 0.03);
    b.cyl(0, 0.11, 0, 0.71, 0.18, black, false, 8);
    b.cyl(0, 0.22, 0, 0.67, 0.075, ink, true, 8);
    for (const d of [-1, 1]) {
      b.box(d * 0.22, 0.44, 0, 0.24, 0.37, 0.3, steel);
      b.box(d * 0.24, 0.32, 0.065, 0.33, 0.18, 0.46, dark);
      b.box(d * 0.47, 0.91, 0, 0.21, 0.48, 0.31, white);
      b.box(d * 0.47, 0.66, 0.085, 0.24, 0.21, 0.29, ink);
    }
    b.box(0, 0.84, 0, 0.76, 0.61, 0.5, iron);
    b.box(0, 0.94, 0, 0.78, 0.2, 0.57, ink, true);
    b.box(0, 0.91, -0.34, 0.55, 0.55, 0.24, steel);
    b.box(0, 1.18, 0, 0.45, 0.18, 0.32, dark);
  });
  const head = group(body, 0, 1.57, 0, (b) => {
    b.box(0, 0, 0, 1.05, 0.76, 0.78, white);
    b.box(0, -0.03, 0.35, 0.95, 0.56, 0.22, black);
    for (const d of [-1, 1]) {
      b.box(d * 0.19, 0, 0.482, 0.087, 0.22, 0.07, ink, true);
      b.box(d * 0.54, 0.055, 0, 0.12, 0.32, 0.38, colors[w.station]);
    }
    b.box(0, 0.38, 0.04, 1.14, 0.135, 0.94, ink, true);
    b.box(0, 0.51, 0, 0.9, 0.15, 0.67, ink);
    if (w.station === 1)
      for (const d of [-1, 1])
        b.box(d * 0.36, 0.64, 0, 0.12, 0.25, 0.13, white);
    if (w.station === 0) b.cyl(0, 0.6, 0, 0.21, 0.13, orange);
    if (w.station === 2) b.box(0, 0.64, 0, 0.16, 0.19, 0.61, white);
    if (w.station === 3) b.box(0, 0.77, 0, 0.19, 0.19, 0.19, ink, true);
  });
  body.rotation.y = 0.22;
  ticks.push((t) => {
    head.rotation.y = 0.21 * Math.sin(t * 1.47 + w.x);
    head.position.y = 1.56 + Math.sin(2 * t + w.x) * 0.04;
  });
  return body;
}

function artifact(parent: T.Group, id: number, ticks: Tick[]) {
  const x = centers[id],
    c = products[id].color;
  const part = group(parent, x, 1.46, 7.15, (b) => {
    if (id === 1) {
      b.box(0, 0, 0, 1.09, 1.28, 1.04, white);
      b.box(0, 0, 0.4, 1.11, 0.82, 0.35, iron);
      b.box(0, 0, 0.59, 0.41, 0.4, 0.09, c, true);
      for (const d of [-1, 1]) {
        b.box(d, 0, 0, 1, 0.12, 0.13, steel);
        b.box(d * 1.24, 0, 0, 1.11, 0.98, 0.17, black);
        for (let i = -1; i <= 1; i++)
          for (let j = -1; j <= 1; j++)
            b.box(
              d * 1.24 + i * 0.338,
              j * 0.29,
              0.1,
              0.287,
              0.235,
              0.042,
              c,
              true,
            );
      }
    } else if (id === 2) {
      b.cyl(0, 0, 0, 0.81, 1.33, steel, false, 8);
      for (const d of [-1, 0, 1]) {
        b.cyl(0, d * 0.53, 0, 0.94, 0.25, dark, false, 8);
        b.cyl(0, d * 0.53 + 0.15, 0, 0.92, 0.1, c, true, 8);
      }
      b.cyl(0, 0.78, 0, 0.68, 0.13, white);
    } else if (id === 3) {
      b.rock(0, 0, 0, 0.91, 0.91, 0.91, c);
      for (let j = 0; j < 24; j++) {
        const a = (j * Math.PI) / 12;
        b.box(
          Math.sin(a) * 1.48,
          0,
          Math.cos(a) * 1.48,
          0.31,
          0.09,
          0.19,
          c,
          true,
          a,
        );
      }
    }
  });
  if (id === 0) {
    for (let n = 0; n < 3; n++) {
      const wafer = group(part, 0, (n - 1) * 0.41, 0, (b) => {
        b.box(0, 0, 0, 1.96, 0.26, 1.62, n === 2 ? white : plate);
        b.box(0, -0.14, 0, 1.97, 0.095, 1.63, c, true);
        b.box(0.58, 0, 0.83, 0.38, 0.085, 0.04, c, true);
        if (n === 2) {
          b.box(0, 0.145, 0, 1.22, 0.11, 1.05, dark);
          b.box(0, 0.22, 0, 0.68, 0.07, 0.61, c, true);
        }
      });
      wafer.name = "wafer" + n;
    }
  }
  ticks.push((t) => {
    part.rotation.y = 0.25 + 0.2 * Math.sin(0.65 * t + id);
    part.rotation.z = id === 3 ? 0.41 : 0;
  });
  return part;
}

function harbor(parent: T.Group, ticks: Tick[]) {
  const b = new Parts(skins.foundry);
  let seed = 313;
  function rand() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }
  b.box(0, -1.79, 0, 180, 0.15, 140, 0x0e3046, true);
  for (let i = 0; i < 1450; i++) {
    const x = rand() * 63 - 31,
      z = rand() * 39 - 17;
    if (Math.abs(x) < 15 && Math.abs(z) < 7) continue;
    b.box(
      x,
      -1.69,
      z,
      rand() * 0.93 + 0.13,
      0.012,
      0.032,
      rand() < 0.13 ? 0x306881 : 0x16425c,
      true,
      0.31,
    );
  }
  // Distant quay, dimly lit warehouses, crane rails and vents.
  for (let row = 0; row < 2; row++)
    for (let i = -12; i <= 10; i++) {
      const x = i * 3.7 + rand() * 0.8,
        z = -16 - row * 7;
      const h = 1 + rand() * (row ? 11 : 4.8);
      b.box(x, h / 2 - 1.6, z, 3.5, h, 4.6, iron);
      b.box(x, h - 1.52, z, 3.7, 0.24, 4.72, plate);
      b.box(x + 0.6, h - 1.1, z, 0.8, 0.86, 1.7, dark);
      for (let k = 0; k < h - 1; k += 0.8)
        for (let j = -2; j <= 2; j++) {
          b.box(
            x + j * 0.55,
            h - 2.2 - k,
            z + 2.35,
            0.38,
            0.22,
            0.06,
            rand() < 0.14 ? 0xe0b47c : 0x437995,
            true,
          );
        }
      if (i % 3 === 0) {
        b.cyl(x - 0.8, h - 0.11, z, 0.24, 2.94, plate);
        b.cyl(x - 0.8, h + 1.42, z, 0.23, 0.14, orange, true);
      }
    }
  for (const d of [-1, 1]) {
    for (let i = 0; i < 5; i++) {
      const x = d * 19.8,
        z = i * 2.91 - 7;
      b.box(x, -1.18, z, 2.2, 1.26, 2.2, iron);
      b.box(x, -0.53, z, 2.28, 0.18, 2.28, steel);
      b.cyl(x, 0.54, z, 0.69, 2.08, plate);
      b.cyl(x, 1.38, z, 0.7, 0.24, orange);
      b.cyl(x, 1.75, z, 0.73, 0.27, steel);
    }
    for (let k = 0; k < 2; k++) {
      const x = d * (20.2 + k * 3.42),
        z = k * 2 - 10;
      b.cyl(x, 0.91, z, 0.43, 5.21, steel, false, 8, 0.55);
      const fan = group(parent, x, 3.44, z + 0.17, (v) => {
        for (let i = 0; i < 3; i++) {
          const a = (i * Math.PI * 2) / 3;
          v.line(
            [0, 0, 0],
            [2.14 * Math.sin(a), 2.14 * Math.cos(a), 0],
            0.18,
            white,
          );
        }
        v.box(0, 0, 0, 0.43, 0.43, 0.34, white);
      });
      ticks.push((t) => (fan.rotation.z = t * 0.44));
    }
    const ship = group(parent, d * 12, -1.57, d * 12.7, (v) => {
      v.box(0, 0, 0, 6.4, 0.69, 1.97, dark);
      v.box(0, 0.39, 0, 6.53, 0.14, 2, steel);
      v.box(-2, 0.87, 0, 1.2, 1.04, 1.55, white);
      v.box(-2, 1.04, 0, 1.33, 0.26, 1.64, dark);
      v.box(-2, 1.44, 0, 1.41, 0.16, 1.64, orange);
      for (let i = 0; i < 4; i++)
        v.box(
          i * 0.99 - 0.49,
          0.83,
          0,
          0.86,
          0.75,
          1.6,
          i % 2 ? orange : plate,
        );
    });
    ticks.push((t) => {
      ship.position.y = -1.54 + 0.09 * Math.sin(t * 1.23);
      ship.rotation.x = 0.025 * Math.cos(t);
    });
  }
  platform(b);
  b.finish(parent);
}
export class Floor {
  private renderer: T.WebGLRenderer;
  private scene = new T.Scene();
  private camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 180);
  private ticks: Tick[] = [];
  private robots: T.Group[] = [];
  private items: T.Group[] = [];
  private stations: T.Group[] = [];
  private fault: T.Group;
  private focusRing: T.Group;
  private routes: T.Mesh<T.TubeGeometry, T.MeshBasicMaterial>[] = [];
  private lamps: T.Mesh<T.BoxGeometry, T.MeshBasicMaterial>[] = [];
  private arc?: T.Curve<T.Vector3>;
  private parcel: T.Group;
  private moved = 0;
  private arriving?: T.Object3D;
  private time = 0;
  private previous = 0;
  private timer = 0;
  private frame = 0;
  private paused = false;
  private anchor = new T.Vector3();
  constructor(
    private canvas: HTMLCanvasElement,
    private labels: HTMLElement,
  ) {
    this.renderer = new T.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: "low-power",
    });
    this.scene.background = new T.Color(0x0c2439);
    this.scene.fog = new T.Fog(0x102e47, 52, 76);
    this.scene.add(new T.HemisphereLight(0xbce5ff, 0x9baddf, 1.72));
    const sun = new T.DirectionalLight(0xffedd7, 2.15);
    sun.position.set(-10, 24, 15);
    sun.castShadow = true;
    Object.assign(sun.shadow.camera, {
      left: -19,
      right: 19,
      top: 18,
      bottom: -18,
      near: 0.5,
      far: 65,
    });
    sun.shadow.mapSize.set(1536, 1536);
    sun.shadow.bias = -0.00024;
    sun.shadow.normalBias = 0.024;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.type = T.PCFShadowMap;
    this.scene.add(sun);
    const yard = new T.Group();
    this.scene.add(yard);
    harbor(yard, this.ticks);
    for (let i = 0; i < 4; i++) {
      this.stations.push(equipment(yard, i, this.ticks));
      this.items.push(artifact(yard, i, this.ticks));
      const lamp = new T.Mesh(
        new T.BoxGeometry(3.18, 0.147, 0.06),
        new T.MeshBasicMaterial(),
      );
      lamp.position.set(centers[i], 0.23, 8.91);
      this.lamps.push(lamp);
      yard.add(lamp);
    }
    this.robots = crew.map((w) => robot(yard, w, this.ticks));
    this.parcel = group(yard, 0, 0, 0, (b) => {
      b.box(0, 0, 0, 0.74, 0.53, 0.66, white);
      b.box(0, 0.03, 0, 0.8, 0.16, 0.69, orange, true);
      b.glow(0, 0.3, 0, 2.05, aqua);
    });
    this.parcel.visible = false;
    this.fault = group(yard, 0, 0, 0, (b) => {
      b.box(0, 0, 0, 1.16, 0.62, 0.86, dark);
      b.box(0, 0.28, 0, 1.26, 0.15, 0.99, steel);
      b.box(0, 0.075, 0, 1.19, 0.15, 0.93, 0xff6355, true);
      for (const d of [-1, 1]) b.box(d * 0.38, 0.02, 0, 0.083, 0.74, 1, orange);
      b.glow(0, 0.41, 0, 2.4, 0xff433a);
    });
    this.focusRing = group(yard, 0, 0, 0, (b) => {
      for (let i = 0; i < 40; i++) {
        const a = (i * Math.PI) / 20;
        b.box(
          2.16 * Math.sin(a),
          0,
          2.16 * Math.cos(a),
          0.25,
          0.09,
          0.08,
          aqua,
          true,
          a,
        );
      }
    });
    this.ticks.push((t) => {
      this.focusRing.rotation.y = 0.25 * t;
    });
    for (const layer of [this.parcel, this.fault, this.focusRing])
      layer.traverse((o) => (o.castShadow = false));
    const ray = new T.Raycaster();
    const pointer = new T.Vector2();
    const targets = [...this.items, ...this.stations, ...this.robots];
    const hit = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointer.set(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        1 - ((e.clientY - rect.top) / rect.height) * 2,
      );
      ray.setFromCamera(pointer, this.camera);
      let target: T.Object3D | undefined =
        ray.intersectObjects(targets)[0]?.object;
      while (target && target.parent !== yard)
        target = target.parent ?? undefined;
      if (!target) return "";
      const i = targets.indexOf(target as T.Group);
      return i < 4
        ? "pick:" + i
        : i < 8
          ? "tool:" + (i - 4)
          : "worker:" + (i - 8);
    };
    canvas.addEventListener("click", (e) => {
      const id = hit(e);
      if (id) this.onPick(id);
    });
    canvas.addEventListener(
      "pointermove",
      (e) => (canvas.style.cursor = hit(e) ? "pointer" : "default"),
    );
    new ResizeObserver(() => this.resize()).observe(canvas);
    document.addEventListener("visibilitychange", () => this.refresh());
    this.resize();
  }
  onPick: (action: string) => void = () => {};
  private resize() {
    const w = this.canvas.clientWidth,
      h = this.canvas.clientHeight;
    if (!w || !h) return;
    const aspect = w / h,
      yaw = Math.max(0.06, Math.min(0.26, 0.26 - (aspect - 2) * 0.22)),
      tilt = 0.675;
    const radius = Math.max(8.55 + 5.1 * yaw, 17.6 / aspect);
    const cam = this.camera;
    cam.left = -aspect * radius;
    cam.right = -cam.left;
    cam.top = radius;
    cam.bottom = -radius;
    const eye = new T.Vector3(0, 1.22, 0.91);
    cam.position
      .set(
        Math.sin(yaw) * Math.cos(tilt),
        Math.sin(tilt),
        Math.cos(yaw) * Math.cos(tilt),
      )
      .multiplyScalar(46)
      .add(eye);
    cam.lookAt(eye);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6, 2176 / w));
    this.renderer.setSize(w, h, false);
    this.place();
    this.refresh();
  }
  place() {
    for (const tag of this.labels.querySelectorAll<HTMLElement>("[data-xyz]")) {
      const [x, y, z] = tag.dataset.xyz!.split(",").map(Number);
      const v = this.anchor.set(x, y, z).project(this.camera);
      tag.style.left = 50 + v.x * 50 + "%";
      tag.style.top = 50 - v.y * 50 + "%";
    }
  }
  show(pid: number, index: number, animate: boolean) {
    for (const m of this.routes) {
      this.scene.remove(m);
      m.geometry.dispose();
      m.material.dispose();
    }
    this.routes = [];
    this.arc = undefined;
    this.arriving = undefined;
    const layers = assembled(
      products[0],
      pid === 0 ? index : products[0].history.length - 1,
    );
    const prior = assembled(products[0], index - 1);
    for (const layer of [0, 1, 2] as const) {
      const wafer = this.items[0].getObjectByName("wafer" + layer)!;
      wafer.visible = layers.has(layer);
      wafer.position.y = (layer - 1) * 0.41;
      if (
        pid === 0 &&
        animate &&
        !this.paused &&
        wafer.visible &&
        !prior.has(layer)
      ) {
        this.arriving = wafer;
        wafer.visible = false;
      }
    }
    this.renderer.shadowMap.needsUpdate = true;
    this.fault.visible = false;
    this.focusRing.visible = pid >= 0;
    if (pid >= 0)
      this.focusRing.traverse((m) => {
        if (m instanceof T.InstancedMesh) {
          for (let i = 0; i < m.count; i++)
            m.setColorAt(i, new T.Color(products[pid].color));
          m.instanceColor!.needsUpdate = true;
        }
      });
    if (pid >= 0) this.focusRing.position.set(centers[pid], 0.135, 7.12);
    this.parcel.visible = false;
    this.items.forEach((item, i) => {
      const e = last(products[i]);
      item.scale.setScalar(i === pid ? 1.13 : pid < 0 ? 1 : 0.83);
      this.lamps[i].material.color.setHex(paint[e.kind]);
    });
    this.robots.forEach((robot, i) => {
      const w = crew[i],
        p = products[w.id];
      const active = w.id === pid;
      const actor = active && w.actor === p.history[index].actor;
      robot.scale.setScalar(actor ? 1.12 : active || pid === -1 ? 1 : 0.9);
      if (pid === -1 && last(p).actor === w.actor && last(p).kind === "error") {
        this.fault.visible = true;
        this.fault.position.set(w.x, 0.86, 3.94);
      }
      if (!active) return;
      const event = p.history
        .slice(0, index + 1)
        .findLast((e) => e.actor === w.actor);
      if (!event) return;
      const v = (x: number, y: number, z: number) => new T.Vector3(x, y, z);
      const end = centers[pid],
        sgn = Math.sign(end - w.x),
        offset = Math.min(0.69, Math.abs(end - w.x) / 3);
      const points = [
        v(w.x, 0.33, 0.87),
        v(w.x, 0.53, 2.12),
        v(w.x, 0.72, 3.31),
        v(w.x + sgn * offset, 0.75, 3.93),
      ];
      if (Math.abs(end - w.x) > 1)
        points.push(v(end - sgn * offset, 0.75, 3.93));
      points.push(v(end, 0.69, 4.63), v(end, 0.6, 5.69));
      const path = new T.CatmullRomCurve3(points);
      const good = actor && event.kind === "ok";
      const mesh = new T.Mesh(
        new T.TubeGeometry(path, 64, actor ? 0.075 : 0.045, 6, false),
        new T.MeshBasicMaterial({
          color: p.color,
          transparent: true,
          opacity: actor ? 1 : 0.75,
        }),
      );
      this.routes.push(mesh);
      this.scene.add(mesh);
      if (actor && event.kind === "error") {
        this.fault.visible = true;
        this.fault.position.set(w.x, 0.86, 3.94);
      }
      if (actor && animate && !this.paused) {
        this.arc = path;
        this.moved = this.time;
        this.parcel.visible = good;
      }
    });
    this.place();
    this.refresh();
  }
  pause(value: boolean) {
    this.paused = value;
    if (value) {
      this.parcel.visible = false;
      if (this.arriving) {
        this.arriving.visible = true;
        this.arriving.position.y =
          (Number(this.arriving.name.slice(-1)) - 1) * 0.41;
        this.arriving = undefined;
      }
    }
    this.refresh();
  }
  private refresh() {
    cancelAnimationFrame(this.frame);
    clearTimeout(this.timer);
    this.previous = 0;
    if (!document.hidden) this.frame = requestAnimationFrame(this.draw);
  }
  private draw = (now: number) => {
    if (document.hidden) return;
    this.time += this.previous
      ? Math.min(0.45, (now - this.previous) / 1000)
      : 0;
    this.previous = now;
    if (this.arc && this.parcel.visible) {
      const k = Math.min(1, (this.time - this.moved) / 1.45);
      this.arc.getPointAt(k, this.parcel.position);
      this.parcel.position.y += 0.35;
      if (k === 1) this.parcel.visible = false;
    }
    if (this.arriving) {
      const dt = this.time - this.moved - 1.37;
      if (dt >= 0) {
        const k = Math.min(1, dt / 0.38);
        this.arriving.visible = true;
        this.arriving.position.y =
          (Number(this.arriving.name.slice(-1)) - 1) * 0.41 +
          0.93 * (1 - k) ** 2;
        if (k === 1) {
          this.arriving = undefined;
          this.renderer.shadowMap.needsUpdate = true;
        }
      }
    }
    for (const tick of this.ticks) tick(this.time);
    this.renderer.render(this.scene, this.camera);
    if (!this.paused)
      this.timer = window.setTimeout(
        () => {
          this.frame = requestAnimationFrame(this.draw);
        },
        document.hasFocus() ? 34 : 95,
      );
  };
}
