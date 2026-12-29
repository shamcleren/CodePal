import * as T from "three";
import { Parts, block, clearGroup } from "./parts";
import { sea } from "./ocean";
import { actors, bayColor, vendorColor } from "./people";
import {
  agentBay,
  civicBuilding,
  productDock,
  remoteScenery,
  vacantCivicPlot,
} from "./industry";
import type { Resident } from "../domain/life";
import {
  AGENT_BAY_IDS,
  AGENT_BAY_POS,
  BUS_LANES,
  CIVIC_PLOTS,
  PRODUCT_DOCKS,
  providerFor,
  type AgentBayId,
  type City,
  type Provider,
} from "../domain/model";
import type { BoardsByProject } from "../domain/board";
import {
  civicAtPlot,
  mountedCivicsForProject,
  plotOfCivic,
  type CivicKind,
  type CivicState,
} from "../domain/civic";
import type { Skin } from "./skins";

export type Mode = "factory" | "power" | "build";
export type MapState = {
  city: City;
  productSlots: string[];
  crew: Resident[];
  boards: BoardsByProject;
  civic: CivicState;
  skin: Skin;
  demo: boolean;
  mode: Mode;
  selectedWorker?: string;
  selectedBay?: AgentBayId;
  selectedProduct?: string;
  selectedCivic?: CivicKind;
  playing: boolean;
  speed: number;
  eco: boolean;
};

export type Hit =
  | { person: string }
  | { bay: AgentBayId }
  | { product: number }
  | { productBoard: string }
  | { civicPlot: number };

const YAW = 0.34,
  TILT = 0.62;
const HOME_X = 0.5,
  HOME_Y = 0.9,
  HOME_Z = -1.8;
const clamp = T.MathUtils.clamp;
const inFrame = new T.Vector3();

function civicColor(kind: CivicKind, s: Skin) {
  return s.civic[
    kind === "library" ? 0 : kind === "memory" ? 1 : kind === "skills" ? 2 : 3
  ];
}

function polylinePoint(pts: T.Vector3[], u: number, out: T.Vector3) {
  const segs: number[] = [];
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const len = pts[i].distanceTo(pts[i + 1]);
    segs.push(len);
    total += len;
  }
  let target = clamp(u, 0, 1) * total;
  for (let i = 0; i < segs.length; i++) {
    if (target <= segs[i] || i === segs.length - 1) {
      const f = segs[i] > 0.0001 ? target / segs[i] : 0;
      return out.lerpVectors(pts[i], pts[i + 1], f);
    }
    target -= segs[i];
  }
  return out.copy(pts[pts.length - 1]);
}

export class World {
  renderer: T.WebGLRenderer;
  scene = new T.Scene();
  camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 260);
  land = new T.Group();
  effects = new T.Group();
  light = new T.DirectionalLight();
  ambient = new T.HemisphereLight();
  state: MapState;
  width = 1;
  height = 1;
  yaw = YAW;
  tilt = TILT;
  zoom = 1;
  targetZoom = 1;
  focus = new T.Vector3(HOME_X, HOME_Y, HOME_Z);
  goal = new T.Vector3(HOME_X, HOME_Y, HOME_Z);
  follow?: string;
  delivery?: [Resident, Resident];
  promotion?: { fromProductSlot: number; targetCivicPlot: number; color: number };
  time = 0;
  last = 0;
  updateLand: ((t: number) => void)[] = [];
  updateFx: ((t: number) => void)[] = [];
  change: () => void = () => {};
  click: (hit: Hit | null) => void = () => {};
  drawPending = false;
  timer = 0;
  suspended = false;

  constructor(canvas: HTMLCanvasElement, state: MapState) {
    this.state = state;
    this.renderer = new T.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: "low-power",
    });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.type = T.PCFShadowMap;
    this.light.position.set(-18, 38, 22);
    this.light.castShadow = true;
    Object.assign(this.light.shadow.camera, {
      left: -30,
      right: 30,
      top: 30,
      bottom: -30,
      near: 0.5,
      far: 95,
    });
    this.light.shadow.camera.updateProjectionMatrix();
    this.light.shadow.mapSize.set(2048, 2048);
    this.light.shadow.normalBias = 0.028;
    this.light.shadow.bias = -0.00032;
    this.scene.add(this.light, this.ambient, this.land, this.effects);
    this.rebuild();
    this.controls(canvas);
    const resize = () => {
      this.width = canvas.clientWidth;
      this.height = canvas.clientHeight;
      this.resolution();
    };
    new ResizeObserver(resize).observe(canvas);
    resize();
    document.addEventListener("visibilitychange", () => {
      this.last = 0;
      this.kick();
    });
  }

  resolution() {
    this.renderer.setPixelRatio(
      Math.min(
        this.state.eco ? 1 : 1.6,
        window.devicePixelRatio,
        2048 / this.width,
      ),
    );
    this.renderer.setSize(this.width, this.height, false);
    this.kick();
  }

  rebuild() {
    const {
      skin: s,
      city,
      productSlots,
      crew,
      boards,
      civic,
      selectedBay,
      selectedProduct,
    } = this.state;
    this.scene.background = new T.Color(s.sea);
    this.scene.fog = new T.Fog(s.sea, 80, 128);
    this.ambient.color.set(s.sky);
    this.ambient.groundColor.set(s.ground);
    this.ambient.intensity = s.night ? 1.75 : 2.08;
    this.light.color.set(s.sun);
    this.light.intensity = s.night ? 1.72 : 2.44;
    clearGroup(this.land);
    const b = new Parts(s);
    this.updateLand = [sea(this.land, s)];
    remoteScenery(b);

    // 1. Rear R&D Civic Plots (0..3)
    for (let i = 0; i < CIVIC_PLOTS.length; i++) {
      const kind = civicAtPlot(civic, i);
      if (kind) civicBuilding(b, kind, i, civic);
      else vacantCivicPlot(b, i);
    }

    // 2. Upstream CodeAgent Workbenches (5 bays with integrated diegetic Power Towers)
    for (const bayId of AGENT_BAY_IDS) {
      const workers = crew.filter((r) => r.bay === bayId);
      const prov = providerFor(bayId) as Provider | undefined;
      const reading = prov ? city.windows.get(prov)?.[0] : undefined;
      agentBay(b, bayId, workers, reading, selectedBay === bayId);
    }

    // 3. Downstream Product Assembly Docks (4 products with Mini-Board & Cargo Barge)
    for (let i = 0; i < PRODUCT_DOCKS.length; i++) {
      const pid = productSlots[i];
      const project = city.projects.find((p) => p.id === pid);
      if (!project) continue;
      productDock(
        b,
        project,
        i,
        boards[project.id],
        mountedCivicsForProject(civic, project.id),
        selectedProduct === project.id,
      );
    }

    // Animated rotating ring above Skill Spire when built
    const skillPlot = plotOfCivic(civic, "skills");
    if (skillPlot >= 0) {
      const [sx, sz] = CIVIC_PLOTS[skillPlot];
      const halo = new T.Group(),
        ring = new Parts(s);
      const enabledCount = Math.max(
        1,
        civic.skills.filter((sk) => sk.enabled).length,
      );
      for (let j = 0; j < 12; j++) {
        const a = (j * Math.PI) / 6;
        ring.box(
          Math.sin(a) * 1.24,
          0,
          Math.cos(a) * 1.24,
          0.26,
          0.11,
          0.14,
          j % 2 === 0 ? s.civic[2] : s.pale,
          j % 2 === 0,
          a,
        );
      }
      halo.position.set(sx, 4.24, sz - 0.15);
      ring.finish(halo);
      halo.children.forEach((o) => {
        o.castShadow = false;
      });
      this.land.add(halo);
      this.updateLand.push((t) => {
        halo.rotation.y = t * (0.45 + enabledCount * 0.14);
      });
    }

    // Offshore wind turbines flanking far left/right clear of all plots
    const turbines: [number, number][] = [
      [-21.2, -13.5],
      [-22.0, -5.2],
      [21.4, -12.6],
      [22.4, -4.5],
    ];
    for (let i = 0; i < turbines.length; i++) {
      const [x, z] = turbines[i];
      b.locate(x, z);
      b.cyl(0, -0.68, 0, 0.68, 0.72, s.steel);
      b.cyl(0, 1.7, 0, 0.22, 4.1, s.pale, false, 8, 0.53);
      const rotor = new T.Group(),
        v = new Parts(s);
      rotor.position.set(x, 3.74, z + 0.08);
      rotor.rotation.order = "YXZ";
      rotor.rotation.y = 0.38;
      v.box(0, 0, 0, 0.3, 0.3, 0.6, s.pale);
      for (let j = 0; j < 3; j++) {
        const a = j * 2.0944,
          dx = Math.cos(a),
          dy = Math.sin(a);
        v.line([0, 0, 0.38], [dx * 1.48, dy * 1.48, 0.38], 0.14, s.pale);
        v.line(
          [dx * 1.48, dy * 1.48, 0.38],
          [dx * 1.76, dy * 1.76, 0.38],
          0.11,
          s.metal,
        );
      }
      v.finish(rotor);
      rotor.children.forEach((o) => {
        o.castShadow = false;
      });
      this.land.add(rotor);
      this.updateLand.push((t) => {
        rotor.rotation.z = i - t * (0.5 + i * 0.06);
      });
    }

    b.finish(this.land);
    const pose = actors(this.land, crew, s);
    this.updateLand.push((t) => pose(t, this.state.selectedWorker));
    this.renderer.shadowMap.needsUpdate = true;
    this.rewire();
  }

  private drawArc(
    a: T.Vector3,
    z: T.Vector3,
    color: number,
    heightFactor: number,
    radius: number,
    animated: boolean,
  ) {
    const apex = a.clone().lerp(z, 0.5);
    apex.y = Math.min(11.5, a.distanceTo(z) * heightFactor + 3.0);
    const path = new T.QuadraticBezierCurve3(a, apex, z);
    const rail = new T.Mesh(
      new T.TubeGeometry(path, 38, radius, 5, false),
      new T.MeshBasicMaterial({ color }),
    );
    this.effects.add(rail);
    if (!animated) return;
    const pulse = block(
      this.effects,
      [0, 0, 0],
      [0.44, 0.32, 0.36],
      color,
      true,
    );
    const start = this.time;
    this.updateFx.push((t) => {
      const progress = ((t - start) * 0.42) % 1;
      pulse.position.copy(path.getPointAt(progress));
      pulse.rotation.y = progress * 4;
    });
  }

  rewire() {
    clearGroup(this.effects);
    this.updateFx = [];
    const {
      mode,
      skin: s,
      productSlots,
      crew,
      civic,
      selectedWorker,
      selectedBay,
      selectedProduct,
      selectedCivic,
    } = this.state;
    const b = new Parts(s);

    // 1. Build-mode glowing borders around rear R&D civic plots
    if (mode === "build") {
      for (let i = 0; i < CIVIC_PLOTS.length; i++) {
        const [cx, cz] = CIVIC_PLOTS[i];
        const built = civicAtPlot(civic, i);
        const frameColor = built ? civicColor(built, s) : s.beam;
        b.locate(cx, cz);
        for (const k of [-1, 1]) {
          b.box(k * 3.4, 0.34, 0, 0.072, 0.07, 6.8, frameColor, true);
          b.box(0, 0.34, k * 3.4, 6.8, 0.07, 0.072, frameColor, true);
        }
      }
    }

    // 2. Stepped Orthogonal Production Conveyor Assembly Lines (Upstream Workers -> Downstream Products)
    const intakeCounters = new Map<number, number>();
    const perProductTotals = new Map<number, number>();
    for (const r of crew) {
      if (r.bayIndex >= 3 || r.productSlot < 0) continue;
      perProductTotals.set(
        r.productSlot,
        (perProductTotals.get(r.productSlot) ?? 0) + 1,
      );
    }

    const hasFocus = Boolean(
      selectedWorker || selectedBay || selectedProduct || selectedCivic || mode === "power",
    );

    for (const r of crew) {
      if (r.bayIndex >= 3 || r.productSlot < 0) continue;
      const pSlot = r.productSlot;
      const lane = BUS_LANES[pSlot] ?? BUS_LANES[0];
      const [px, pz] = PRODUCT_DOCKS[pSlot];
      const arrivalIdx = intakeCounters.get(pSlot) ?? 0;
      intakeCounters.set(pSlot, arrivalIdx + 1);
      const totalArrivals = perProductTotals.get(pSlot) ?? 1;
      const intakeOffset =
        totalArrivals === 1
          ? 0
          : (arrivalIdx - (totalArrivals - 1) * 0.5) * 1.45;
      const intakeX = px + intakeOffset;

      const focused =
        !hasFocus ||
        selectedWorker === r.id ||
        selectedBay === r.bay ||
        selectedProduct === r.project;
      const vCol = vendorColor(r.vendor, s);
      const railColor = !focused
        ? s.steel
        : r.status === "error"
          ? s.error
          : r.status === "waiting"
            ? s.warning
            : vCol;
      const y = lane.y;
      const startZ = -4.52;
      const endZ = pz - 3.35;

      // Orthogonal steel elevated conveyor deck + central luminous guide rail
      const segs: [T.Vector3, T.Vector3][] = [
        [new T.Vector3(r.x, y, startZ), new T.Vector3(r.x, y, lane.z)],
        [new T.Vector3(r.x, y, lane.z), new T.Vector3(intakeX, y, lane.z)],
        [new T.Vector3(intakeX, y, lane.z), new T.Vector3(intakeX, y, endZ)],
      ];
      b.locate(0, 0);
      // Support pylons at elbows
      for (const [ex, ez] of [
        [r.x, lane.z],
        [intakeX, lane.z],
      ]) {
        b.cyl(ex, y * 0.5 - 0.5, ez, 0.14, y + 1.1, s.dark, false, 6);
      }
      for (const [p1, p2] of segs) {
        const len = p1.distanceTo(p2);
        if (len < 0.05) continue;
        const mx = (p1.x + p2.x) * 0.5;
        const mz = (p1.z + p2.z) * 0.5;
        const horiz = Math.abs(p1.x - p2.x) > Math.abs(p1.z - p2.z);
        const deckW = focused ? 0.62 : 0.42;
        const guideW = focused ? 0.16 : 0.07;
        b.box(
          mx,
          y,
          mz,
          horiz ? len + deckW * 0.7 : deckW,
          0.11,
          horiz ? deckW : len + deckW * 0.7,
          s.dark,
        );
        b.box(
          mx,
          y + 0.07,
          mz,
          horiz ? len + guideW : guideW,
          0.05,
          horiz ? guideW : len + guideW,
          railColor,
          focused,
        );
      }

      const pathPts = [segs[0][0], segs[0][1], segs[1][1], segs[2][1]];
      if (!focused) continue;

      // Diegetic live work-crates / halt barriers / red jam alarms on the conveyor!
      const crateSize: [number, number, number] =
        r.tier === "flagship"
          ? [0.56, 0.36, 0.56]
          : r.tier === "lite"
            ? [0.34, 0.24, 0.34]
            : [0.44, 0.3, 0.44];

      if (r.status === "running") {
        const speed =
          r.tier === "lite" ? 0.23 : r.tier === "flagship" ? 0.14 : 0.18;
        const crateCount = r.tier === "lite" ? 3 : 2;
        for (let cIdx = 0; cIdx < crateCount; cIdx++) {
          const crate = block(
            this.effects,
            [0, 0, 0],
            crateSize,
            vCol,
            true,
          );
          const cap =
            r.tier === "flagship"
              ? block(
                  this.effects,
                  [0, 0, 0],
                  [crateSize[0] * 1.06, 0.07, crateSize[2] * 1.06],
                  s.goldTrim,
                  false,
                )
              : null;
          const phase = cIdx / crateCount;
          const tmp = new T.Vector3();
          this.updateFx.push((t) => {
            const u = (t * speed + phase) % 1;
            polylinePoint(pathPts, u, tmp);
            crate.position.set(tmp.x, y + crateSize[1] * 0.5 + 0.08, tmp.z);
            if (cap)
              cap.position.set(tmp.x, y + crateSize[1] + 0.11, tmp.z);
          });
        }
      } else if (r.status === "waiting") {
        // Paused conveyor: glowing amber gate barrier + queued stationary crates behind it
        const gatePos = new T.Vector3();
        polylinePoint(pathPts, 0.34, gatePos);
        const gate = block(
          this.effects,
          [gatePos.x, y + 0.42, gatePos.z],
          [0.86, 0.18, 0.22],
          s.warning,
          true,
        );
        for (const u of [0.16, 0.25]) {
          const q = new T.Vector3();
          polylinePoint(pathPts, u, q);
          block(
            this.effects,
            [q.x, y + crateSize[1] * 0.5 + 0.08, q.z],
            crateSize,
            vCol,
            false,
          );
        }
        this.updateFx.push((t) => {
          gate.position.y = y + 0.42 + 0.06 * Math.sin(t * 4);
        });
      } else if (r.status === "error") {
        // Jammed conveyor: flashing red alarm pylon + tilted stalled crates
        const jamPos = new T.Vector3();
        polylinePoint(pathPts, 0.46, jamPos);
        const strobe = block(
          this.effects,
          [jamPos.x, y + 0.56, jamPos.z],
          [0.44, 0.44, 0.44],
          s.error,
          true,
        );
        const jammed = block(
          this.effects,
          [jamPos.x - 0.35, y + 0.26, jamPos.z],
          crateSize,
          s.error,
          false,
        );
        jammed.rotation.y = 0.42;
        this.updateFx.push((t) => {
          strobe.scale.setScalar(0.85 + 0.24 * Math.abs(Math.sin(t * 6)));
        });
      }
    }

    // 3. Highlight bay power column ring when in Power mode or Bay selected
    if (mode === "power" || selectedBay) {
      const targetBays = selectedBay ? [selectedBay] : AGENT_BAY_IDS;
      for (const bid of targetBays) {
        const [bx, bz] = AGENT_BAY_POS[bid];
        const col = bayColor(bid, s);
        b.locate(bx, bz);
        for (const k of [-1, 1]) {
          b.box(k * 3.3, 0.3, 0, 0.08, 0.08, 6.6, col, true);
          b.box(0, 0.3, k * 3.3, 6.6, 0.08, 0.08, col, true);
        }
      }
    }

    b.finish(this.effects);

    // 4. Civic Infrastructure mounting optical arcs (Rear R&D Civic Buildings -> Downstream Products)
    if (selectedCivic || mode === "build") {
      const kinds: CivicKind[] = selectedCivic
        ? [selectedCivic]
        : ([0, 1, 2, 3]
            .map((idx) => civicAtPlot(civic, idx))
            .filter(Boolean) as CivicKind[]);
      for (const kind of kinds) {
        const plotIdx = plotOfCivic(civic, kind);
        if (plotIdx < 0) continue;
        const [cx, cz] = CIVIC_PLOTS[plotIdx];
        const color = civicColor(kind, s);
        for (const projectId of civic.mounted[kind]) {
          const pSlot = productSlots.indexOf(projectId);
          if (pSlot < 0) continue;
          const [px, pz] = PRODUCT_DOCKS[pSlot];
          this.drawArc(
            new T.Vector3(cx, 3.0, cz),
            new T.Vector3(px, 2.2, pz),
            color,
            0.26,
            selectedCivic ? 0.056 : 0.032,
            Boolean(selectedCivic),
          );
        }
      }
    }

    // 5. Golden retrieval arc between two upstream workers on the same Product's Bulletin Board
    if (this.delivery) {
      const [from, to] = this.delivery;
      const a = new T.Vector3(from.x, 2.0, from.z),
        z = new T.Vector3(to.x, 2.0, to.z);
      const apex = a.clone().lerp(z, 0.5);
      apex.y = Math.min(11, a.distanceTo(z) * 0.55 + 4.0);
      const path = new T.QuadraticBezierCurve3(a, apex, z);
      const rail = new T.Mesh(
        new T.TubeGeometry(path, 48, 0.055, 5, false),
        new T.MeshBasicMaterial({ color: s.lamp }),
      );
      const parcel = block(
        this.effects,
        [0, 0, 0],
        [0.68, 0.46, 0.52],
        s.lamp,
        true,
      );
      block(this.effects, [z.x, 2.1, z.z], [0.34, 0.34, 0.34], s.beam, true);
      const start = this.time;
      this.effects.add(rail);
      this.updateFx.push((t) => {
        const progress = Math.min(1, (t - start) * 0.5);
        parcel.position.copy(path.getPointAt(progress));
        parcel.rotation.y = progress * 4;
        parcel.visible = progress < 1;
      });
    }

    // 6. Compounding promotion arc from Product's Mini-Board -> Rear R&D Library / Skill Spire
    if (this.promotion) {
      const [px, pz] = PRODUCT_DOCKS[this.promotion.fromProductSlot];
      const [tx, tz] = CIVIC_PLOTS[this.promotion.targetCivicPlot];
      this.drawArc(
        new T.Vector3(px + 1.95, 1.9, pz + 2.55),
        new T.Vector3(tx, 3.3, tz),
        this.promotion.color,
        0.34,
        0.06,
        true,
      );
    }

    this.kick();
  }

  showBoard(
    productSlot: number,
    delivery?: [Resident, Resident],
    promotion?: { fromProductSlot: number; targetCivicPlot: number; color: number },
  ) {
    this.delivery = delivery;
    this.promotion = promotion;
    this.follow = undefined;
    this.yaw = YAW;
    this.tilt = TILT;
    const [px] = PRODUCT_DOCKS[productSlot] ?? [0, 0];
    this.goal.set(px * 0.35 + 4.8, 0.8, -1.8);
    this.targetZoom = 0.84;
    this.rewire();
  }

  locate(x: number, y: number, z: number) {
    inFrame.set(x, y, z).project(this.camera);
    return {
      x: (inFrame.x + 1) * 0.5 * this.width,
      y: (1 - inFrame.y) * 0.5 * this.height,
    };
  }
  home() {
    this.yaw = YAW;
    this.tilt = TILT;
    this.goal.set(HOME_X, HOME_Y, HOME_Z);
    this.targetZoom = 1;
    this.follow = undefined;
    this.kick();
  }
  focusOn(x: number, z: number, zoom: number, follow?: string) {
    this.goal.set(x, follow ? 0.8 : 1, z);
    this.targetZoom = zoom;
    this.follow = follow;
    this.kick();
  }
  zoomBy(k: number) {
    this.targetZoom = clamp(this.targetZoom * k, 0.65, 6);
    this.kick();
  }
  pan(dx: number, dy: number) {
    const scale = (this.camera.right - this.camera.left) / this.width;
    const c = Math.cos(this.yaw),
      s = Math.sin(this.yaw);
    this.follow = undefined;
    this.goal.x = clamp(
      this.goal.x - scale * (dx * c + (dy * s) / Math.sin(this.tilt)),
      -26,
      26,
    );
    this.goal.z = clamp(
      this.goal.z - scale * (-dx * s + (dy * c) / Math.sin(this.tilt)),
      -26,
      24,
    );
    this.kick();
  }

  pick(x: number, y: number): Hit | null {
    let near = Infinity,
      result: Resident | undefined;
    for (const r of this.state.crew) {
      if (r.bayIndex >= 3) continue;
      const p = this.locate(r.x, 0.9, r.z),
        d = Math.hypot(p.x - x, p.y - y);
      if (d < near && d < Math.max(16, this.zoom * 16)) {
        near = d;
        result = r;
      }
    }
    if (result) return { person: result.id };
    const ray = new T.Raycaster();
    ray.setFromCamera(
      new T.Vector2((x * 2) / this.width - 1, 1 - (y * 2) / this.height),
      this.camera,
    );
    const target = new T.Vector3(),
      bounds = new T.Box3();
    let hit: Hit | null = null,
      best = Infinity;
    const check = (
      cx: number,
      cz: number,
      rx: number,
      rz: number,
      h: number,
      what: Hit,
    ) => {
      bounds.min.set(cx - rx, -0.85, cz - rz);
      bounds.max.set(cx + rx, h, cz + rz);
      if (ray.ray.intersectBox(bounds, target)) {
        const d = target.distanceTo(ray.ray.origin);
        if (d < best) {
          best = d;
          hit = what;
        }
      }
    };
    // Per-product physical Mini-Boards first (highest precision)
    PRODUCT_DOCKS.forEach(([px, pz], i) => {
      const pid = this.state.productSlots[i];
      if (!pid) return;
      check(px + 1.95, pz + 2.55, 1.15, 0.55, 2.0, { productBoard: pid });
      check(px, pz, 3.4, 3.4, 2.8, { product: i });
    });
    for (const bayId of AGENT_BAY_IDS) {
      const [bx, bz] = AGENT_BAY_POS[bayId];
      check(bx, bz, 3.1, 3.1, 3.6, { bay: bayId });
    }
    CIVIC_PLOTS.forEach(([cx, cz], i) => {
      if (civicAtPlot(this.state.civic, i) || this.state.mode === "build") {
        check(cx, cz, 3.2, 3.2, 3.8, { civicPlot: i });
      }
    });
    return hit;
  }

  controls(canvas: HTMLCanvasElement) {
    let drag: {
      x: number;
      y: number;
      startX: number;
      startY: number;
      turn: boolean;
    } | null = null;
    canvas.oncontextmenu = (e) => e.preventDefault();
    canvas.onpointerdown = (e) => {
      canvas.setPointerCapture(e.pointerId);
      drag = {
        x: e.clientX,
        y: e.clientY,
        startX: e.clientX,
        startY: e.clientY,
        turn: e.shiftKey || e.button === 2,
      };
    };
    canvas.onpointermove = (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x,
        dy = e.clientY - drag.y;
      if (drag.turn) {
        this.yaw -= dx * 0.006;
        this.tilt = clamp(this.tilt + dy * 0.005, 0.3, 1.2);
        this.kick();
      } else this.pan(dx, dy);
      drag.x = e.clientX;
      drag.y = e.clientY;
    };
    canvas.onpointerup = (e) => {
      if (
        drag &&
        !drag.turn &&
        Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 5
      )
        this.click(this.pick(e.clientX, e.clientY));
      drag = null;
    };
    canvas.onpointercancel = () => {
      drag = null;
    };
    canvas.onwheel = (e) => {
      e.preventDefault();
      this.zoomBy(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)));
    };
  }

  kick() {
    if (this.drawPending || document.hidden || this.suspended) return;
    this.drawPending = true;
    clearTimeout(this.timer);
    requestAnimationFrame((ms) => this.frame(ms));
  }

  frame(ms: number) {
    this.drawPending = false;
    if (document.hidden || this.suspended) return;
    const dt = clamp((ms - this.last) / 1000, 0, 0.1);
    this.last = ms;
    const st = this.state;
    if (st.playing) this.time += dt * st.speed;
    if (this.follow) {
      const r = st.crew.find((r) => r.id === this.follow);
      if (r) this.goal.set(r.x, 0.9, r.z);
    }
    const smoothing = 1 - Math.exp(-12 * dt);
    this.focus.lerp(this.goal, smoothing);
    this.zoom += (this.targetZoom - this.zoom) * smoothing;
    const moving =
      this.focus.distanceTo(this.goal) > 0.004 ||
      Math.abs(this.zoom - this.targetZoom) > 0.001;
    const aspect = this.width / this.height,
      half = Math.max(15.2, 23.0 / aspect) / this.zoom;
    const { camera: c, tilt: a, yaw: y } = this;
    c.top = half;
    c.bottom = -half;
    c.left = -half * aspect;
    c.right = half * aspect;
    c.position
      .set(Math.cos(a) * Math.sin(y), Math.sin(a), Math.cos(a) * Math.cos(y))
      .multiplyScalar(92)
      .add(this.focus);
    c.lookAt(this.focus);
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
    for (const fn of this.updateLand) fn(this.time);
    for (const fn of this.updateFx) fn(this.time);
    this.renderer.render(this.scene, c);
    this.change();
    if (moving && !st.eco) this.kick();
    else if (st.playing || moving) {
      const interval = !document.hasFocus() ? 100 : st.eco ? 84 : 34;
      this.timer = window.setTimeout(
        () => this.kick(),
        Math.max(0, interval - (performance.now() - ms) - 6),
      );
    }
  }
}
