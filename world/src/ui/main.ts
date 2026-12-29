import {
  Activity,
  AlertTriangle,
  BatteryCharging,
  Bell,
  BookOpen,
  Bot,
  Box,
  Brain,
  Cable,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  CircleHelp,
  ClipboardList,
  Compass,
  Crosshair,
  Database,
  ExternalLink,
  Eye,
  Factory,
  GitBranch,
  HardHat,
  Layers3,
  Maximize,
  Minus,
  Moon,
  Pause,
  Play,
  Plus,
  Search,
  Ship,
  Snowflake,
  Sparkles,
  Terminal,
  Users,
  Wrench,
  X,
  Zap,
  createElement,
} from "lucide";
import {
  markArchived,
  markDistilled,
  newBoards,
  publish,
  retrieve,
} from "../domain/board";
import { boardView } from "./boardView";
import {
  CIVIC_KINDS,
  archiveBoardNoteToLibrary,
  buildCivic,
  civicActiveCount,
  civicAtPlot,
  civicMeta,
  createCivic,
  demolishCivic,
  distillBoardNoteToSkill,
  isCivicPlot,
  mountedCivicsForProject,
  plotOfCivic,
  serializeCivic,
  toggleMount,
  type CivicKind,
  type SavedCivic,
} from "../domain/civic";
import { buildCivicPickerView, civicDrawerView, civicGlyph } from "./civicView";
import { population, type Resident } from "../domain/life";
import {
  AGENT_BAY_IDS,
  AGENT_BAY_POS,
  CIVIC_PLOTS,
  PRODUCT_DOCKS,
  bayState,
  createSimulation,
  effortName,
  layoutProducts,
  projectCity,
  providerFor,
  providers,
  shortBayName,
  state,
  tierName,
  toolName,
  vendorName,
  type AgentBayId,
  type Provider,
  type Snapshot,
} from "../domain/model";
import { bayColor, vendorColor } from "../scene/people";
import { skins } from "../scene/skins";
import { World, type Hit, type MapState, type Mode } from "../scene/world";

declare const __REVIEW__: boolean;
interface Bridge {
  postMessage: (message: string) => void;
}
type Host = Window & {
  webkit?: { messageHandlers?: { history?: Bridge } };
  receiveCity?: (value: Snapshot | null) => void;
  appVisible?: (value: boolean) => void;
  findResident?: () => void;
};
const host = window as Host,
  bridge = __REVIEW__ ? undefined : host.webkit?.messageHandlers?.history;
const root = document.getElementById("world")!;
const icons = {
  Activity,
  AlertTriangle,
  BatteryCharging,
  Bell,
  BookOpen,
  Bot,
  Box,
  Brain,
  Cable,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  CircleHelp,
  ClipboardList,
  Compass,
  Crosshair,
  Database,
  ExternalLink,
  Eye,
  Factory,
  GitBranch,
  HardHat,
  Layers3,
  Maximize,
  Minus,
  Moon,
  Pause,
  Play,
  Plus,
  Search,
  Ship,
  Snowflake,
  Sparkles,
  Terminal,
  Users,
  Wrench,
  X,
  Zap,
};
type Icon = keyof typeof icons;
let en = !__REVIEW__ && navigator.language.startsWith("en");
const tr = (zh: string, english: string) => (en ? english : zh);
const $ = (selector: string) => root.querySelector<HTMLElement>(selector)!;
const icon = (id: Icon, size = 18) =>
  createElement(icons[id], {
    width: size,
    height: size,
    "stroke-width": 1.8,
    "aria-hidden": "true",
  }).outerHTML;
const esc = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const tag = (action: string, label: string, html: string, cls = "") =>
  `<button type="button" data-act="${esc(action)}" title="${esc(label)}" aria-label="${esc(label)}" class="${cls}">${html}</button>`;
const btn = (action: string, label: string, id: Icon, cls = "", size = 18) =>
  tag(action, label, icon(id, size), cls);

function saved<T>(key: string, fallback: T): T {
  if (__REVIEW__) return fallback;
  try {
    return (
      JSON.parse(localStorage.getItem("foundry.r3." + key) || "null") ??
      fallback
    );
  } catch {
    return fallback;
  }
}
function save(key: string, value: unknown) {
  if (__REVIEW__) return;
  try {
    localStorage.setItem("foundry.r3." + key, JSON.stringify(value));
  } catch {
    /* Ephemeral viewer. */
  }
}

en = saved("en", en);
const sim = createSimulation();
const civicState = createCivic(saved<SavedCivic | undefined>("civic", undefined));

const st: MapState = {
  ...sim,
  boards: newBoards(),
  civic: civicState,
  skin: saved("polar", false) ? skins.polar : skins.foundry,
  crew: population(sim.city, sim.productSlots, true),
  demo: true,
  playing: !matchMedia("(prefers-reduced-motion: reduce)").matches,
  speed: 1,
  mode: "factory",
  eco: saved("eco", false),
};

let panel = "",
  productTab: "overview" | "board" = "overview",
  activeBoardProject = "CodePal",
  civicPlot = -1,
  logExpanded = false,
  previous = 0,
  notice = 0,
  pending = false;

const hex = (value: number) => "#" + value.toString(16).padStart(6, "0");
const vHex = (r: Resident) => hex(vendorColor(r.vendor, st.skin));
const bHex = (bay: AgentBayId) => hex(bayColor(bay, st.skin));
const civicHex = (kind: CivicKind) =>
  hex(
    st.skin.civic[
      kind === "library" ? 0 : kind === "memory" ? 1 : kind === "skills" ? 2 : 3
    ],
  );
const allCivicHex = (): [string, string, string, string] => [
  hex(st.skin.civic[0]),
  hex(st.skin.civic[1]),
  hex(st.skin.civic[2]),
  hex(st.skin.civic[3]),
];
const person = (r: Resident) => r.name || shortBayName(r.bay);
const currentWorker = () => st.crew.find((r) => r.id === st.selectedWorker);
const trouble = () =>
  st.crew.filter((r) => ["error", "waiting"].includes(r.status));
const projectById = (id: string) => st.city.projects.find((p) => p.id === id);
const stateText = (s: string) =>
  ({
    running: tr("生产中", "Running"),
    waiting: tr("停带待拍板", "Halted · Needs you"),
    error: tr("堵料报错", "Jammed · Error"),
    idle: tr("待机", "Idle"),
  })[s] || s;
const statusIcon = (s: string): Icon =>
  s === "waiting"
    ? "Bell"
    : s === "error"
      ? "AlertTriangle"
      : s === "idle"
        ? "Moon"
        : "Activity";
const duration = (ms: number) =>
  ms < 60000
    ? "<1m"
    : ms >= 3600000
      ? Math.floor(ms / 3600000) +
        "h " +
        Math.floor((ms % 3600000) / 60000) +
        "m"
      : Math.floor(ms / 60000) + "m";

// Diegetic 2D worker avatar mirroring 3D morphology: Vendor color + Model tier armor + Effort headgear!
const face = (r: Resident) =>
  `<i class="head tier-${r.tier} eff-${r.effort}" style="--suit:${vHex(r)};--gold:${hex(st.skin.goldTrim)};--eff:${hex(r.effort === "xhigh" ? st.skin.effortXHigh : st.skin.effortHigh)}"><b></b><em></em></i>`;
const pill = (r: Resident) =>
  `<i class="flag ${r.status}">${icon(statusIcon(r.status), 13)}</i>`;
const byId = (r: Resident) => st.crew.indexOf(r);
const workerRow = (r: Resident) => {
  const tags = [
    shortBayName(r.bay),
    r.shortModel || tierName(r.tier, en),
    r.effort !== "none" ? effortName(r.effort, en) : "",
    "→ " + r.project,
  ]
    .filter(Boolean)
    .join(" · ");
  return tag(
    "r:" + byId(r),
    person(r),
    `${face(r)}<span>${esc(person(r))}<small>${esc(tags)}</small></span>${pill(r)}`,
    "listRow",
  );
};

root.innerHTML = `<canvas id="view"></canvas><div id="pins"></div><div id="bar"></div><div id="power"></div><div id="tools"></div><div id="crew"></div><div id="clock"></div><aside hidden></aside><div id="hint" hidden></div>`;
let world: World | undefined;
try {
  world = new World($("#view") as HTMLCanvasElement, st);
} catch (e) {
  console.error(e);
  panel = "fallback";
  root.classList.add("noGPU");
}

function toast(label: string) {
  $("#hint").hidden = false;
  $("#hint").textContent = label;
  clearTimeout(notice);
  notice = window.setTimeout(() => {
    $("#hint").hidden = true;
  }, 3600);
}

function persistCivic() {
  if (st.demo) save("civic", serializeCivic(st.civic));
}

function meters() {
  $("#power").innerHTML = `<section class="panel cells">
    ${tag("mode:power", tr("车间独立供电", "Bay power towers"), icon("Zap", 15) + "<span>" + tr("车间电源", "Bay Power") + "</span>", "cellTitle")}
    ${providers
      .map((id) => {
        const w = st.city.windows.get(id)?.[0],
          off = !w || w.stale;
        const pct = off ? 0 : Math.round(w.pace.remainingPercent),
          warn = !off && (w.pace.willExhaustBeforeReset || pct < 20);
        const label = shortBayName(id);
        return tag(
          "bay:" + id,
          label + (w ? " · " + w.sample.label : ""),
          `<span class="source">${label}</span><i class="gauge" style="--supply:${bHex(id)}">${Array.from({ length: 10 }, (_, i) => `<b class="${i < Math.round(pct / 10) ? "on" : ""}"></b>`).join("")}</i><strong>${off ? "—" : pct + "%"}</strong>${warn ? icon("CircleAlert", 13) : ""}`,
          "cell " +
            (warn ? "risk " : "") +
            (st.selectedBay === id ? "active" : ""),
        );
      })
      .join("")}</section>`;
}

function hud() {
  document.documentElement.dataset.skin = st.skin.night ? "foundry" : "polar";
  document.documentElement.lang = en ? "en" : "zh-CN";
  const label = st.skin.title[en ? 1 : 0];
  $("#bar").innerHTML =
    `<section class="brand"><i class="mark">${icon("Layers3", 27)}</i><strong>CodePal</strong>
    ${tag("skin", tr("切换世界主题", "Change world theme"), label + icon("ChevronDown", 14), "worldName")}</section>
    <nav class="panel">${(["factory", "power", "build"] as Mode[])
      .map((m, i) => {
        const name = [
          tr("产线", "Lines"),
          tr("车间电源", "Power"),
          tr("研发基建", "Build"),
        ][i];
        return tag(
          "mode:" + m,
          name,
          icon((["Factory", "Zap", "HardHat"] as Icon[])[i], 17) +
            "<span>" +
            name +
            "</span>",
          st.mode === m && panel !== "productBoard" ? "active" : "",
        );
      })
      .join(
        "",
      )}${tag("openBoard:" + activeBoardProject, tr("产品公告牌", "Product boards"), icon("ClipboardList", 17) + "<span>" + tr("公告牌", "Boards") + "</span>", panel === "productBoard" || (panel === "product" && productTab === "board") ? "active" : "")}</nav>
    <section class="right">
    ${tag("legend", tr("视觉形态图例", "Visual morphology legend"), icon("Eye", 16) + "<span>" + tr("图例", "Legend") + "</span>", "panel data" + (panel === "legend" ? " chosen" : ""))}
    ${tag("source", tr("数据来源", "Data source"), `<i class="led"></i>${st.demo ? tr("模拟", "Sim") : tr("快照", "Snapshot")}`, "panel data")}
    ${btn("search", tr("搜索 ⌘K", "Search ⌘K"), "Search", "panel")}
    ${btn("help", tr("操作与语言", "Controls & language"), "CircleHelp", "panel")}</section>`;
  $("#tools").innerHTML =
    `<div class="panel stack">${btn("home", tr("全厂视角", "Overview"), "Maximize")}${btn("turn", tr("转动镜头", "Rotate"), "Compass")}${btn("plus", tr("放大", "Zoom in"), "Plus")}${btn("minus", tr("缩小", "Zoom out"), "Minus")}</div>`;
  const urgent = trouble();
  $("#crew").innerHTML =
    `<div class="panel cast">${tag("roster", tr("全部工人", "All workers"), icon("Users", 18) + "<small>" + st.crew.length + "</small>", "roster")}
    <div class="faces">${st.crew
      .slice(0, 12)
      .map((r, i) =>
        tag(
          "r:" + i,
          `${person(r)} · ${shortBayName(r.bay)} · ${r.shortModel ?? ""} ${effortName(r.effort, en)} → ${r.project}`,
          face(r) + `<i class="point ${r.status}"></i>`,
          r === currentWorker() ? "picked" : "",
        ),
      )
      .join("")}</div>
    ${tag("attention", tr("待处理", "Attention"), icon("Bell", 17) + (urgent.length ? `<b>${urgent.length}</b>` : ""), "notice")}</div>`;
  $("#clock").innerHTML =
    `<div class="panel time">${btn("eco", tr("节能 · 12 FPS", "Eco · 12 FPS"), "BatteryCharging", st.eco ? "chosen" : "")}${btn("play", st.playing ? tr("暂停", "Pause") : tr("继续", "Play"), st.playing ? "Pause" : "Play")}${tag("speed", tr("动画速度", "Speed"), st.speed + "×")}</div>`;
  meters();
  pins();
}

// Diegetic quiet pins: minimal iconic anchors; visual form & motion do the heavy lifting!
function pins() {
  const list: string[] = [];
  function add(key: string, html: string, cls: string) {
    list.push(`<div class="pin ${cls}" data-key="${key}">${html}</div>`);
  }

  // 1. Upstream CodeAgent Workbenches (minimal tool name + color dot)
  for (const bayId of AGENT_BAY_IDS) {
    const workers = st.crew.filter((r) => r.bay === bayId);
    const muted =
      (st.selectedBay && st.selectedBay !== bayId) ||
      (st.selectedProduct &&
        !workers.some((w) => w.project === st.selectedProduct));
    const prov = providerFor(bayId) as Provider | undefined;
    const w = prov ? st.city.windows.get(prov)?.[0] : undefined;
    const pct =
      st.mode === "power" && w && !w.stale
        ? `<small>${Math.round(w.pace.remainingPercent)}%</small>`
        : "";
    add(
      "bay:" + bayId,
      tag(
        "bay:" + bayId,
        toolName(bayId),
        `<i class="bayDot" style="background:${bHex(bayId)}"></i><span>${shortBayName(bayId)}</span>${pct}`,
        "sign bayPin" + (st.selectedBay === bayId ? " activeCivic" : ""),
      ),
      muted ? "muted" : "",
    );
  }

  // 2. Downstream Product Docks (minimal Product Name + dedicated Board trigger pill)
  st.productSlots.forEach((pid, i) => {
    const p = projectById(pid);
    if (!p) return;
    const f = state(p);
    const b = st.boards[p.id];
    const sharedCount = b ? b.notes.filter((n) => n.published).length : 0;
    const muted =
      (st.selectedProduct && st.selectedProduct !== p.id) ||
      (st.selectedCivic && !st.civic.mounted[st.selectedCivic].includes(p.id));
    add(
      "prod:" + i,
      `<div class="prodCluster">${tag(
        "product:" + p.id,
        p.name + " · " + tr("产品总览", "Overview"),
        icon(statusIcon(f), 13) + "<span>" + esc(p.name) + "</span>",
        "sign prodPin " + f + (st.selectedProduct === p.id ? " activeProd" : ""),
      )}${
        st.demo
          ? tag(
              "openBoard:" + p.id,
              p.name + " · " + tr("产品公告牌", "Product board"),
              icon("ClipboardList", 13) + "<b>" + sharedCount + "</b>",
              "sign miniBoardBtn",
            )
          : ""
      }</div>`,
      muted ? "muted" : "",
    );
  });

  // 3. Rear R&D Civic Plots
  CIVIC_PLOTS.forEach((_, i) => {
    const kind = civicAtPlot(st.civic, i);
    if (st.mode === "build") {
      const label = kind
        ? civicMeta(kind, en).shortName
        : tr("建造基建", "Build");
      add(
        "civ:" + i,
        tag(
          "civicPlot:" + i,
          label,
          kind
            ? civicGlyph(kind, 14) + "<span>" + esc(label) + "</span>"
            : icon("Plus", 18) + "<span>" + esc(label) + "</span>",
          "sign build " + (kind ? "builtCivic" : "emptyCivic"),
        ),
        "site",
      );
      return;
    }
    if (!kind) return;
    const meta = civicMeta(kind, en);
    add(
      "civ:" + i,
      tag(
        "openCivic:" + kind,
        meta.name,
        civicGlyph(kind, 13) +
          "<span>" +
          esc(meta.shortName) +
          "</span><small>" +
          civicActiveCount(st.civic, kind) +
          "</small>",
        "sign civicPin" + (st.selectedCivic === kind ? " activeCivic" : ""),
      ),
      st.selectedCivic && st.selectedCivic !== kind ? "muted" : "",
    );
  });

  // 4. Workers: ONLY urgent status icons in overview; compact model/effort tags on close zoom!
  st.crew.forEach((r, i) => {
    if (r.bayIndex >= 3) return;
    const urgent = ["error", "waiting"].includes(r.status);
    const zoomTag = [
      person(r),
      r.shortModel ? r.shortModel.replace(" 4.6", "").replace("Gemini ", "G") : "",
      r.effort !== "none" ? effortName(r.effort, en) : "",
    ]
      .filter(Boolean)
      .join(" · ");
    add(
      "r:" + i,
      tag(
        "r:" + i,
        person(r),
        urgent ? icon(statusIcon(r.status), 15) : esc(zoomTag),
        "bubble " + r.status,
      ),
      urgent ? "urgent" : "identity",
    );
  });

  $("#pins").innerHTML = list.join("");
}

function projectPins() {
  if (!world) return;
  for (const el of $("#pins").children as HTMLCollectionOf<HTMLElement>) {
    const key = el.dataset.key!;
    const [kind, val] = key.split(":");
    let pos = { x: 0, y: 0 };
    let isWorker = false;
    if (kind === "r") {
      isWorker = true;
      const r = st.crew[Number(val)];
      if (!r) continue;
      if (el.classList.contains("identity") && world.zoom < 1.7) {
        el.hidden = true;
        continue;
      }
      const headH = r.effort === "xhigh" ? 2.4 : r.effort === "high" ? 2.15 : 1.78;
      pos = world.locate(r.x, headH, r.z);
    } else if (kind === "bay") {
      const [bx, bz] = AGENT_BAY_POS[val as AgentBayId];
      pos = world.locate(bx - 0.6, 2.95, bz - 1.65);
    } else if (kind === "prod") {
      const [px, pz] = PRODUCT_DOCKS[Number(val)];
      pos = world.locate(px, 0.25, pz + 3.85);
    } else if (kind === "civ") {
      const idx = Number(val);
      const [cx, cz] = CIVIC_PLOTS[idx];
      const empty = !civicAtPlot(st.civic, idx);
      pos = world.locate(cx, empty ? 0.5 : 1.6, empty ? cz : cz + 1.45);
    }
    el.hidden =
      pos.y < 68 || pos.y > world.height - 62 || (!isWorker && world.zoom > 2.4);
    el.style.transform = `translate3d(${Math.round(pos.x)}px,${Math.round(pos.y)}px,0) translate(-50%,-50%)`;
  }
}

function view(title: string, html: string, kind = "") {
  const aside = $("aside");
  aside.hidden = false;
  aside.className = "panel " + kind;
  aside.innerHTML = `<header><h2>${esc(title)}</h2>${btn("close", tr("关闭", "Close"), "X")}</header>${html}`;
}

function legendHtml() {
  const s = st.skin;
  const vendorDot = (col: number, name: string) =>
    `<span class="legChip"><i style="background:${hex(col)}"></i>${name}</span>`;
  return `<div class="legendGroup">
      <div class="sectionLabel">${tr("① 涂装颜色 = 模型产商（独立于所在车间）", "1. Suit color = Model vendor (independent of host bay)")}</div>
      <div class="legendRow">
        ${vendorDot(s.vendor.anthropic, "Anthropic")}
        ${vendorDot(s.vendor.openai, "OpenAI")}
        ${vendorDot(s.vendor.google, "Google")}
      </div>
    </div>
    <div class="legendGroup">
      <div class="sectionLabel">${tr("② 体型与装甲豪华度 = 模型强弱", "2. Chassis & armor = Model tier")}</div>
      <div class="legendList">
        <div><strong>${tr("轻量（Lite / Mini / Flash）", "Lite (Mini / Flash)")}</strong><span>${tr("娇小素色工装 · 小号快速工件箱", "Compact chassis · small fast crates")}</span></div>
        <div><strong>${tr("主力（Sonnet / Pro）", "Standard (Sonnet / Pro)")}</strong><span>${tr("标准工装背心 + 紧凑护肩", "Balanced vest + shoulder pads")}</span></div>
        <div><strong>${tr("旗舰（Opus / GPT-5.4）", "Flagship (Opus / GPT-5.4)")}</strong><span>${tr("宽大金边双肩甲 + 双涡轮背包 + 金盖重型工件", "Heavy gold-trimmed pauldrons + twin turbines")}</span></div>
      </div>
    </div>
    <div class="legendGroup">
      <div class="sectionLabel">${tr("③ 头顶帽饰与悬浮环 = Reasoning Effort", "3. Headgear & halos = Reasoning effort")}</div>
      <div class="legendList">
        <div><strong>${tr("默认 / 未上报", "Default / Unreported")}</strong><span>${tr("干净平顶安全帽（绝不猜造）", "Clean flat hardhat")}</span></div>
        <div><strong>Low / Med</strong><span>${tr("单针小天线 / 双侧工程耳翼", "Single antenna / twin ear optics")}</span></div>
        <div><strong>High</strong><span>${tr("能量冠翼 + 1 道暖琥珀悬浮旋转环", "Crest + 1 amber thinking halo")}</span></div>
        <div><strong>XHigh / Max</strong><span>${tr("金铜双翼王冠 + 2 道炽橙超频双环", "Twin-wing crown + 2 overclocked halos")}</span></div>
      </div>
    </div>
    <div class="legendGroup">
      <div class="sectionLabel">${tr("④ 车间电源、流水线与产品码头", "4. Power, conveyors & product docks")}</div>
      <div class="legendList">
        <div><strong>${tr("车间后方 10 格灯柱", "Bay 10-cell tower")}</strong><span>${tr("该工具独立订阅剩余电量，预警时柱顶闪琥珀灯", "Dedicated subscription meter; amber cap warns shortfall")}</span></div>
        <div><strong>${tr("高架传送带", "Elevated conveyor")}</strong><span>${tr("流动工件=运行 · 琥珀闸门=待拍板 · 红灯堵料=报错", "Flow=running · amber gate=waiting · red strobe=error")}</span></div>
        <div><strong>${tr("产品货船集装箱", "Dock cargo barge")}</strong><span>${tr("船上彩色集装箱数 = 今日 Git Commit 交付量", "Stacked containers = today's Git commits")}</span></div>
      </div>
    </div>`;
}

function panelView() {
  const r = currentWorker();
  const note = (s: string) => "<p>" + s + "</p>";
  const action = (act: string, s: string, i: Icon, cls = "wide") =>
    tag(act, s, icon(i, 16) + s, cls);
  const list = (rs: Resident[]) =>
    rs.map(workerRow).join("") || note(tr("当前无活跃工人", "No active workers"));
  $("aside").hidden = false;

  if (panel === "productBoard") {
    const b = st.boards[activeBoardProject];
    if (st.demo && b) {
      view(
        `${b.projectId} · ${tr("产品公告牌", "Product board")}`,
        boardView(
          b,
          st.productSlots.filter(Boolean),
          st.civic,
          st.crew,
          en,
          face,
        ),
        "bulletin",
      );
    } else {
      view(
        tr("产品公告牌", "Product boards"),
        note(
          tr(
            "快照仅显示异常会话。按产品隔离的摘要共享与沉淀仅在模拟模式中演练。",
            "Snapshots show attention only. Scoped sharing is simulated in demo mode.",
          ),
        ) + list(trouble()),
      );
    }
  } else if (panel === "product" && st.selectedProduct) {
    const p = projectById(st.selectedProduct);
    if (!p) {
      $("aside").hidden = true;
      return;
    }
    const b = st.boards[p.id];
    const sharedCount = b ? b.notes.filter((n) => n.published).length : 0;
    const workers = st.crew.filter((w) => w.project === p.id);
    const mounted = mountedCivicsForProject(st.civic, p.id);
    const tabBar = `<div class="subTabs">
      <button type="button" class="${productTab === "overview" ? "on" : ""}" data-act="prodTab:overview">${icon("Box", 14)} ${tr("产品总览", "Overview")}</button>
      <button type="button" class="${productTab === "board" ? "on" : ""}" data-act="prodTab:board">${icon("ClipboardList", 14)} ${tr("专属公告牌", "Board")} <b>${sharedCount}</b></button>
    </div>`;
    if (productTab === "board" && st.demo && b) {
      view(
        `${p.name} · ${tr("产品公告牌", "Product board")}`,
        tabBar +
          boardView(
            b,
            st.productSlots.filter(Boolean),
            st.civic,
            st.crew,
            en,
            face,
          ),
        "bulletin",
      );
    } else {
      const mountRow = mounted.length
        ? `<div class="mountGrid">${mounted
            .map(
              (k) =>
                `<button type="button" class="mountPill on" style="--accent:${civicHex(k)}" data-act="openCivic:${k}">${civicGlyph(k, 13)}<span>${esc(civicMeta(k, en).shortName)}</span></button>`,
            )
            .join("")}</div>`
        : note(tr("尚未挂载后排研发基建", "No R&D civic infrastructure mounted"));
      view(
        `${p.name} · ${tr("产品总览", "Product overview")}`,
        tabBar +
          `<div class="metaChips">
            <span>${icon("GitBranch", 13)} ${esc(p.branch ?? "main")}</span>
            <span>${icon("Ship", 13)} ${tr("今日交付", "Shipped")} ${p.commitsToday} commits</span>
          </div>` +
          `<div class="sectionLabel">${tr("当前供货流水线与跨车间工人", "Contributing workers across bays")} · ${workers.length}</div>` +
          list(workers) +
          `<div class="sectionLabel">${tr("已挂载研发基建", "Mounted R&D infrastructure")}</div>` +
          mountRow +
          action("plan", tr("前往后排建造 / 挂载基建", "Build & mount R&D facilities"), "HardHat"),
        "civicPanel",
      );
    }
  } else if (panel === "bay" && st.selectedBay) {
    const bayId = st.selectedBay;
    const workers = st.crew.filter((w) => w.bay === bayId);
    const prov = providerFor(bayId) as Provider | undefined;
    const choices = prov ? (st.city.windows.get(prov) ?? []) : [];
    const heavyCount = workers.filter(
      (w) => w.tier === "flagship" || w.effort === "high" || w.effort === "xhigh",
    ).length;
    const powerHtml = prov
      ? choices
          .map((w) => {
            const pc = w.pace;
            const values = [pc.projectedExhaustionMs, pc.timeToResetMs];
            return `<div class="reading"><strong>${esc(w.sample.label)} · ${Math.round(pc.remainingPercent)}%</strong><div class="energy"><i><b style="width:${pc.remainingPercent}%;background:${bHex(bayId)}"></b></i></div>
              ${w.stale ? note(tr("旧快照", "Stale snapshot")) : `<div class="forecast ${pc.willExhaustBeforeReset ? "risk" : ""}"><span>${tr("预计耗尽", "Empty in")} <b>${values[0] === null ? "—" : duration(values[0])}</b></span><span>${tr("重置", "Reset")} <b>${values[1] === null ? "—" : duration(values[1])}</b></span></div>`}
              <small>${new Date(w.sample.sampledAt).toLocaleString()}</small></div>`;
          })
          .join("") || note(tr("暂无额度采样", "No quota samples"))
      : note(
          tr(
            "无订阅电表 · 本机 CLI 直驱工作台（不占订阅额度电源槽位）",
            "Off-grid CLI workbench · unmetered local tool",
          ),
        );
    const burnHint =
      prov && heavyCount > 0
        ? `<div class="briefBox ${choices[0]?.pace.willExhaustBeforeReset ? "waiting" : ""}">${tr(`当前车间有 ${heavyCount} 名旗舰 / 高 Effort 工人正在运转，直接决定该订阅窗口燃尽速率。`, `${heavyCount} Flagship / High-Effort worker(s) active in this bay, driving current burn velocity.`)}</div>`
        : "";
    view(
      `${toolName(bayId)} · ${tr("车间", "Bay")}`,
      powerHtml +
        burnHint +
        `<div class="sectionLabel">${tr("车间在岗工人（Session）", "Active sessions in bay")} · ${workers.length}</div>` +
        list(workers),
      "civicPanel",
    );
  } else if (panel === "person" && r) {
    const summary = en ? r.summaryEn : r.summaryZh;
    const ctxPct = r.contextPercent ?? 0;
    const ctxHigh = ctxPct >= 85;
    const logs = r.recentLog ?? [];
    const logHtml = logs.length
      ? `<div class="logBox">
          <button type="button" class="logToggle" data-act="toggleLog">
            <span>${icon("Terminal", 14)} ${tr("最近活动流", "Recent activity")} (${logs.length})</span>
            ${icon(logExpanded ? "ChevronUp" : "ChevronDown", 15)}
          </button>
          ${
            logExpanded
              ? `<div class="logItems">${logs
                  .map(
                    (entry) => `<div class="logEntry ${entry.kind}">
                    <span class="logTime">${esc(entry.time)}</span>
                    <span class="logText">${esc(en ? entry.textEn : entry.textZh)}${entry.meta ? ` <em>${esc(entry.meta)}</em>` : ""}</span>
                  </div>`,
                  )
                  .join("")}</div>`
              : ""
          }
        </div>`
      : "";
    view(
      person(r),
      `<div class="profile">${face(r)}<span><strong>${esc(r.shortModel || toolName(r.tool))}</strong><small>${esc(stateText(r.status))} · ${esc(shortBayName(r.bay))}${tr(" 车间", " Bay")}</small></span>${pill(r)}</div>
      <div class="metaChips">
        <span style="border-color:${vHex(r)}66">${esc(vendorName(r.vendor, en))}</span>
        <span>${esc(tierName(r.tier, en))}</span>
        <span class="${r.effort === "xhigh" || r.effort === "high" ? "effChip" : ""}">Effort · ${esc(effortName(r.effort, en))}</span>
        <span>${icon("GitBranch", 12)} ${esc(r.project)} · ${esc(r.branch ?? "main")}</span>
      </div>
      ${
        summary
          ? `<div class="briefBox ${r.status}">${esc(summary)}</div>`
          : note(tr("上次记录", "Last recorded") + " · " + new Date(r.at).toLocaleString())
      }
      ${
        r.contextPercent !== undefined
          ? `<div class="ctxRow ${ctxHigh ? "risk" : ""}">
              <span>${tr("上下文压力", "Context load")}</span>
              <i><b style="width:${ctxPct}%"></b></i>
              <strong>${ctxPct}%</strong>
            </div>`
          : ""
      }
      <div class="primaryRow">
        ${tag("jump:" + byId(r), tr("跳回原生工具", "Jump to native tool"), icon("ExternalLink", 16) + "<span>" + tr("跳回原生工具", "Jump to host") + "</span>", "wide chosen")}
        ${btn("follow", tr("跟随镜头", "Follow camera"), "Crosshair", "iconSq", 17)}
      </div>
      ${r.hostApp ? `<div class="hostHint">${tr("宿主窗口", "Host")}: ${esc(r.hostApp)} · ${tr("审批留在原生工具", "Approvals stay native")}</div>` : ""}
      ${logHtml}
      ${st.demo ? action("openBoard:" + r.project, tr(`打开 ${r.project} 产品公告牌`, `Open ${r.project} board`), "ClipboardList") : ""}
      ${r.status === "error" && plotOfCivic(st.civic, "mcp") >= 0 ? action("openCivic:mcp", tr("检查 MCP 工坊高开销配置", "Inspect MCP Foundry"), "Wrench") : ""}
      ${action("bay:" + r.bay, tr(`查看 ${shortBayName(r.bay)} 车间电源`, `Inspect ${shortBayName(r.bay)} bay power`), "Zap")}`,
      "resident",
    );
  } else if (panel === "civic" && st.selectedCivic) {
    const kind = st.selectedCivic;
    view(
      civicMeta(kind, en).name,
      civicDrawerView(st.civic, kind, st.city.projects, en, civicHex(kind)),
      "civicPanel",
    );
  } else if (panel === "build") {
    if (isCivicPlot(civicPlot)) {
      const existing = civicAtPlot(st.civic, civicPlot);
      view(
        existing
          ? civicMeta(existing, en).name
          : tr("后排研发空地 · 建造基建", "R&D plot · Build civic"),
        buildCivicPickerView(st.civic, civicPlot, en, allCivicHex()),
        "civicPanel",
      );
    } else {
      view(
        tr("研发基建建造", "Build R&D facilities"),
        note(
          tr(
            "点击后排任意发光地块（+）建造图书馆、记忆馆、技能塔或 MCP 工坊，建好后可直接挂载到下游产品装配线。",
            "Click any rear glowing plot (+) to build Library, Memory Vault, Skill Spire, or MCP Foundry and mount it to product lines.",
          ),
        ),
      );
    }
  } else if (panel === "legend") {
    view(tr("视觉形态图例", "Visual morphology legend"), legendHtml(), "civicPanel");
  } else if (
    panel === "roster" ||
    panel === "attention" ||
    panel === "fallback"
  ) {
    const urgent = panel === "attention";
    view(
      urgent ? tr("待处理产线", "Attention") : tr("全厂工人名册", "All workers"),
      (!world
        ? note(tr("3D 不可用，使用工人名册。", "3D unavailable. Using roster."))
        : "") +
        (st.city.truncated
          ? note(tr("仅最近 120 条", "Latest 120 only"))
          : "") +
        list(urgent ? trouble() : st.crew),
    );
  } else if (panel === "skin") {
    view(
      tr("选择世界主题", "Choose world theme"),
      action("theme:foundry", tr("钢铁港 · 夜间工业城", "Foundry · Night"), "Moon") +
        action("theme:polar", tr("极地站 · 白昼科研站", "Polar · Day"), "Snowflake"),
    );
  } else if (panel === "source") {
    if (__REVIEW__) {
      view(
        tr("评审模式 · R03", "Review mode · R03"),
        note(
          tr(
            "仅含模拟数据。刷新页面即可恢复初始工厂，不读写本机配置或数据库。",
            "Synthetic data only. Reload to restore the initial factory; no local files touched.",
          ),
        ),
      );
      return;
    }
    view(
      tr("数据来源", "Data source"),
      action("demo", tr("R03 流水线演练", "R03 Simulation"), "Bot") +
        (bridge
          ? action(
              "local",
              pending
                ? tr("读取中…", "Reading…")
                : tr("本机只读快照", "Local snapshot"),
              "Database",
            )
          : note(
              tr(
                "本机快照在原生 Swift/WebKit macOS App 中提供。",
                "Local snapshots require the native Swift/WebKit macOS app.",
              ),
            )),
    );
  } else if (panel === "help") {
    view(
      tr("操控与快捷键", "Controls"),
      note(
        tr(
          "拖动平移 · 滚轮缩放 · 右键拖动旋转 · 数字 0 回全厂",
          "Drag to pan · scroll to zoom · right drag to orbit · 0 for overview",
        ),
      ) +
        note(
          tr(
            "上游点车间看独立电源 · 点工人查模型/Effort与Jump · 下游点产品看总览与专属公告牌",
            "Click bays for power · click workers for model/effort & Jump · click products for overview & scoped board",
          ),
        ) +
        note(
          "⌘ K　" + tr("全局检索", "Search") + "　　 Space　" + tr("暂停", "Pause"),
        ) +
        action("legend", tr("打开视觉形态图例", "Open visual legend"), "Eye") +
        action("language", en ? "简体中文" : "English", "Layers3"),
    );
  } else if (panel === "search") {
    view(
      tr("全局检索", "Search factory"),
      `<input id="query" aria-label="Search" placeholder="${tr("工人 / 模型 / Effort / 产品 / 基建 / Skill", "Workers / models / effort / products / skills")}"><div id="results"></div>`,
    );
    const input = $("#query") as HTMLInputElement;
    const update = () => {
      const q = input.value.trim().toLowerCase();
      const matchedProducts = st.city.projects.filter((p) =>
        (p.name + " " + (p.branch ?? "")).toLowerCase().includes(q),
      );
      const matchedCivics = CIVIC_KINDS.filter((k) => {
        if (plotOfCivic(st.civic, k) < 0) return false;
        const m = civicMeta(k, en);
        const hay = [
          m.name,
          m.subtitle,
          k,
          ...(k === "library"
            ? st.civic.library.map((e) => e.titleZh + " " + e.titleEn)
            : []),
          ...(k === "memory"
            ? st.civic.memory.map((e) => e.summaryZh + " " + e.summaryEn)
            : []),
          ...(k === "skills"
            ? st.civic.skills.map((e) => e.name + " " + e.descZh + " " + e.descEn)
            : []),
          ...(k === "mcp" ? st.civic.mcp.map((e) => e.name) : []),
        ]
          .join(" ")
          .toLowerCase();
        return hay.includes(q);
      });
      const matchedWorkers = st.crew.filter((item) =>
        (
          person(item) +
          " " +
          toolName(item.tool) +
          " " +
          (item.model ?? "") +
          " " +
          (item.shortModel ?? "") +
          " " +
          item.vendor +
          " " +
          item.tier +
          " " +
          item.effort +
          " " +
          item.project +
          " " +
          (item.summaryZh ?? "")
        )
          .toLowerCase()
          .includes(q),
      );
      const prodHtml = matchedProducts
        .map((p) =>
          tag(
            "product:" + p.id,
            p.name,
            `${icon("Box", 16)}<span>${esc(p.name)}<small>${tr("产品总览", "Product")} · ${esc(p.branch ?? "main")}</small></span>`,
            "listRow",
          ),
        )
        .join("");
      const civicHtml = matchedCivics
        .map((k) => {
          const m = civicMeta(k, en);
          return tag(
            "openCivic:" + k,
            m.name,
            `${civicGlyph(k, 16)}<span>${esc(m.name)}<small>${esc(m.subtitle)}</small></span>`,
            "listRow",
          );
        })
        .join("");
      $("#results").innerHTML =
        civicHtml + prodHtml + matchedWorkers.map(workerRow).join("") ||
        note(tr("没有匹配的工人、产品或基建", "No matches found"));
    };
    input.oninput = update;
    input.onkeydown = (e) => {
      if (e.key === "Enter" && !e.isComposing) $("#results button")?.click();
    };
    update();
    input.focus();
  } else $("aside").hidden = true;
}

function render() {
  hud();
  panelView();
  world?.kick();
}

function clearSelection() {
  if (world) {
    world.delivery = undefined;
    world.promotion = undefined;
  }
  st.selectedWorker = undefined;
  st.selectedBay = undefined;
  st.selectedProduct = undefined;
  st.selectedCivic = undefined;
}

function focusWorker(r: Resident) {
  if (r.bayIndex < 3) world?.focusOn(r.x, r.z, 3.35, r.id);
}

function selectWorker(r: Resident) {
  if (!r) return;
  clearSelection();
  st.mode = "factory";
  st.selectedWorker = r.id;
  logExpanded = false;
  panel = "person";
  world?.rewire();
  focusWorker(r);
  render();
}

function selectBay(bayId: AgentBayId) {
  clearSelection();
  st.mode = "power";
  st.selectedBay = bayId;
  panel = "bay";
  const [bx, bz] = AGENT_BAY_POS[bayId];
  world?.focusOn(bx + 2.0, bz + 1.5, 1.52);
  world?.rebuild();
  render();
}

function selectProduct(projectId: string, tab: "overview" | "board" = "overview") {
  clearSelection();
  st.mode = "factory";
  st.selectedProduct = projectId;
  activeBoardProject = projectId;
  productTab = tab;
  panel = "product";
  const slot = st.productSlots.indexOf(projectId);
  if (tab === "board") {
    world?.showBoard(Math.max(0, slot));
  } else if (slot >= 0) {
    const [px, pz] = PRODUCT_DOCKS[slot];
    world?.focusOn(px + 2.2, pz - 1.5, 1.38);
    world?.rebuild();
  }
  render();
}

function openProductBoard(projectId: string) {
  clearSelection();
  st.mode = "factory";
  activeBoardProject = projectId;
  st.selectedProduct = projectId;
  panel = "productBoard";
  const slot = st.productSlots.indexOf(projectId);
  world?.showBoard(Math.max(0, slot));
  render();
}

function openCivic(kind: CivicKind) {
  const idx = plotOfCivic(st.civic, kind);
  if (idx < 0) {
    clearSelection();
    st.mode = "build";
    const free = ([0, 1, 2, 3] as const).find((p) => !civicAtPlot(st.civic, p));
    civicPlot = free ?? 1;
    panel = "build";
    world?.home();
    world?.rewire();
    toast(
      tr(
        `尚未建造${civicMeta(kind, false).name}，请选后排空地建造`,
        `${civicMeta(kind, true).name} is not built yet — pick a rear R&D plot`,
      ),
    );
    render();
    return;
  }
  clearSelection();
  civicPlot = idx;
  st.mode = "factory";
  st.selectedCivic = kind;
  panel = "civic";
  world?.focusOn(CIVIC_PLOTS[idx][0] + 2.0, CIVIC_PLOTS[idx][1] + 2.0, 1.48);
  world?.rewire();
  render();
}

function overview(mode: Mode) {
  clearSelection();
  st.mode = mode;
  panel = mode === "build" ? "build" : "";
  if (mode === "build") civicPlot = -1;
  world?.home();
  world?.rebuild();
}

function load(raw?: Snapshot) {
  st.boards = newBoards();
  st.demo = !raw;
  st.city = raw ? projectCity(raw) : sim.city;
  st.productSlots = raw
    ? layoutProducts(st.city.projects, st.productSlots)
    : sim.productSlots;
  st.crew = population(st.city, st.productSlots, st.demo);
  overview("factory");
  if (!st.city.projects.length)
    toast(tr("24 小时内暂无会话", "No sessions in the last 24 hours"));
  render();
}

host.receiveCity = (value) => {
  pending = false;
  if (value) load(value);
  else {
    panelView();
    toast(tr("本机没有可读的 CodePal 历史库", "No readable CodePal history"));
  }
};
host.appVisible = (visible) => {
  if (world) {
    world.suspended = !visible;
    world.last = 0;
    world.kick();
  }
};

function command(input: string) {
  const parts = input.split(":"),
    key = parts[0],
    value = parts[1],
    extra = parts[2],
    r = currentWorker();
  if (key === "mode" || key === "home") $("#hint").hidden = true;
  if (
    (panel === "productBoard" || (panel === "product" && productTab === "board")) &&
    world &&
    !["archive", "distill"].includes(key) &&
    (world.delivery || world.promotion)
  ) {
    world.delivery = undefined;
    world.promotion = undefined;
    world.rewire();
  }

  if (key === "openBoard") {
    return openProductBoard(value || activeBoardProject);
  } else if (key === "product") {
    return selectProduct(value, "overview");
  } else if (key === "prodTab" && st.selectedProduct) {
    return selectProduct(
      st.selectedProduct,
      value === "board" ? "board" : "overview",
    );
  } else if (key === "bay") {
    return selectBay(value as AgentBayId);
  } else if (key === "replay") {
    st.boards = newBoards();
    st.civic.library = st.civic.library.filter((x) => !x.promotedFromBoard);
    st.civic.skills = st.civic.skills.filter((x) => !x.promotedFromBoard);
    world?.rebuild();
    return openProductBoard(value || activeBoardProject);
  } else if (key === "reader" && st.demo) {
    const b = st.boards[value];
    const idx = Number(extra);
    if (b && b.members[idx]) b.reader = b.members[idx];
  } else if (key === "publish" && st.demo) {
    const b = st.boards[value];
    if (b && publish(b, Number(extra))) {
      world?.rebuild();
      toast(
        tr(
          `${b.projectId} 摘要已发布 · 仅本产品供货车间可见`,
          `${b.projectId} brief shared · Scoped to product line`,
        ),
      );
    }
  } else if (key === "retrieve" && st.demo) {
    const b = st.boards[value];
    const idx = Number(extra);
    if (b && retrieve(b, idx)) {
      const from = st.crew.find((x) => x.id === b.notes[idx].source)!;
      const to = st.crew.find((x) => x.id === b.reader)!;
      const pSlot = Math.max(0, st.productSlots.indexOf(b.projectId));
      world?.rebuild();
      world?.showBoard(pSlot, [from, to]);
      toast(
        `${from.name} (${shortBayName(from.bay)}) → ${to.name} (${shortBayName(to.bay)}) · ${tr("模拟取回", "Simulated retrieval")}`,
      );
    }
  } else if (key === "archive" && st.demo) {
    const b = st.boards[value];
    const idx = Number(extra);
    const note = b?.notes[idx];
    if (!b || !note?.published) return;
    const src = st.crew.find((x) => x.id === note.source);
    const res = archiveBoardNoteToLibrary(
      st.civic,
      note,
      src?.name ?? "Worker",
      b.projectId,
    );
    if (res.needsBuild) return openCivic("library");
    if (res.ok && markArchived(b, idx)) {
      const pSlot = Math.max(0, st.productSlots.indexOf(b.projectId));
      const targetCivicPlot = plotOfCivic(st.civic, "library");
      world?.rebuild();
      world?.showBoard(pSlot, world.delivery, {
        fromProductSlot: pSlot,
        targetCivicPlot,
        color: st.skin.civic[0],
      });
      toast(
        tr(
          "已沉淀入后排图书馆 · 原生会话不受影响",
          "Archived to Grand Library · Native sessions untouched",
        ),
      );
    }
  } else if (key === "distill" && st.demo) {
    const b = st.boards[value];
    const idx = Number(extra);
    const note = b?.notes[idx];
    if (!b || !note?.published) return;
    const src = st.crew.find((x) => x.id === note.source);
    const res = distillBoardNoteToSkill(st.civic, note, src?.tool ?? "claude");
    if (res.needsBuild) return openCivic("skills");
    if (res.ok && markDistilled(b, idx)) {
      const pSlot = Math.max(0, st.productSlots.indexOf(b.projectId));
      const targetCivicPlot = plotOfCivic(st.civic, "skills");
      world?.rebuild();
      world?.showBoard(pSlot, world.delivery, {
        fromProductSlot: pSlot,
        targetCivicPlot,
        color: st.skin.civic[2],
      });
      toast(
        tr(
          "已提炼为跨工具 Skill 规则 · 存入技能塔",
          "Distilled into cross-agent Skill · Stored in Skill Spire",
        ),
      );
    }
  } else if (key === "openCivic") {
    return openCivic(value as CivicKind);
  } else if (key === "civicPlot") {
    const idx = Number(value);
    civicPlot = idx;
    const built = civicAtPlot(st.civic, idx);
    if (st.mode !== "build" && built) return openCivic(built);
    st.mode = "build";
    panel = "build";
    st.selectedCivic = built;
    world?.rewire();
  } else if (key === "buildCivic") {
    const plotIdx = Number(value),
      kind = extra as CivicKind;
    if (buildCivic(st.civic, plotIdx, kind)) {
      persistCivic();
      world?.rebuild();
      toast(
        tr(
          `已建成${civicMeta(kind, false).name} · 已挂载至下游产品线`,
          `Built ${civicMeta(kind, true).name} · Mounted to product lines`,
        ),
      );
      return openCivic(kind);
    }
  } else if (key === "demolish") {
    const plotIdx = Number(value);
    if (demolishCivic(st.civic, plotIdx)) {
      persistCivic();
      st.selectedCivic = undefined;
      world?.rebuild();
      toast(tr("已拆除，地块恢复可建造状态", "Cleared plot"));
    }
  } else if (key === "mount") {
    const kind = value as CivicKind,
      projectId = extra;
    if (toggleMount(st.civic, kind, projectId)) {
      persistCivic();
      world?.rebuild();
    }
  } else if (key === "toggleLib") {
    const item = st.civic.library.find((x) => x.id === value);
    if (item) {
      item.active = !item.active;
      world?.rebuild();
    }
  } else if (key === "pinMem") {
    const item = st.civic.memory.find((x) => x.id === value);
    if (item) item.pinned = !item.pinned;
  } else if (key === "archMem") {
    const item = st.civic.memory.find((x) => x.id === value);
    if (item) {
      item.archived = !item.archived;
      world?.rebuild();
    }
  } else if (key === "toggleSkill") {
    const item = st.civic.skills.find((x) => x.id === value);
    if (item) {
      item.enabled = !item.enabled;
      world?.rebuild();
    }
  } else if (key === "toggleMcp") {
    const item = st.civic.mcp.find((x) => x.id === value);
    if (item) {
      item.enabled = !item.enabled;
      world?.rebuild();
    }
  } else if (key === "jump") {
    const target = st.crew[Number(value)];
    if (target)
      toast(
        tr(
          `演练：将唤起原生宿主（${target.hostApp ?? toolName(target.tool)}）· 不注入提示词`,
          `Demo: would focus native host (${target.hostApp ?? toolName(target.tool)}) · no injection`,
        ),
      );
  } else if (key === "toggleLog") {
    logExpanded = !logExpanded;
  } else if (
    ["search", "roster", "attention", "help", "source", "skin", "legend"].includes(
      key,
    )
  ) {
    panel = panel === key && key === "legend" ? "" : key;
  } else if (key === "language") {
    en = !en;
    save("en", en);
  } else if (key === "local" && bridge && !pending) {
    pending = true;
    bridge.postMessage("snapshot");
  } else if (key === "demo") {
    load();
  } else if (key === "mode" || key === "home" || key === "close") {
    if (
      key === "close" &&
      ["search", "roster", "attention", "help", "skin", "source", "legend"].includes(
        panel,
      )
    )
      panel = st.selectedWorker
        ? "person"
        : st.selectedProduct
          ? "product"
          : st.selectedBay
            ? "bay"
            : st.selectedCivic
              ? "civic"
              : "";
    else overview(key === "mode" ? (value as Mode) : "factory");
  } else if (key === "plan") {
    overview("build");
  } else if (key === "theme") {
    st.skin = value === "polar" ? skins.polar : skins.foundry;
    save("polar", !st.skin.night);
    world?.rebuild();
    panel = st.selectedWorker
      ? "person"
      : st.selectedProduct
        ? "product"
        : st.selectedCivic
          ? "civic"
          : "";
  } else if (key === "r") {
    return selectWorker(st.crew[Number(value)]);
  } else if (key === "follow" && r) {
    focusWorker(r);
  } else if (key === "turn" && world) {
    world.yaw += Math.PI / 4;
  } else if (key === "plus" || key === "minus") {
    world?.zoomBy(key === "plus" ? 1.32 : 1 / 1.32);
  } else if (key === "play") {
    st.playing = !st.playing;
  } else if (key === "eco") {
    st.eco = !st.eco;
    save("eco", st.eco);
    world?.resolution();
    toast(
      st.eco
        ? tr("节能模式 · 最高 12 帧", "Eco · 12 FPS cap")
        : tr("标准模式", "Standard"),
    );
  } else if (key === "speed") {
    st.speed = st.speed === 1 ? 2 : st.speed === 2 ? 4 : 1;
  }
  render();
}

root.onclick = (e) => {
  const button = (e.target as Element).closest<HTMLButtonElement>(
    "button[data-act]",
  );
  if (button) command(button.dataset.act!);
};

if (world) {
  world.click = (hit: Hit | null) => {
    if (!hit) command("close");
    else if ("person" in hit)
      selectWorker(st.crew.find((r) => r.id === hit.person)!);
    else if ("productBoard" in hit) openProductBoard(hit.productBoard);
    else if ("product" in hit) {
      const pid = st.productSlots[hit.product];
      if (pid) selectProduct(pid, "overview");
    } else if ("bay" in hit) selectBay(hit.bay);
    else if ("civicPlot" in hit) command("civicPlot:" + hit.civicPlot);
  };
  world.change = () => {
    projectPins();
    const now = performance.now();
    if (now - previous > 360) {
      previous = now;
      const needle = $('[data-act="turn"] svg');
      if (needle)
        needle.style.transform = "rotate(" + (-world!.yaw + 0.34) + "rad)";
    }
  };
}

host.findResident = () => command("search");
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") command("close");
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    command("search");
  }
  if (e.target instanceof HTMLInputElement || e.isComposing) return;
  if (e.key === " " && !(e.target instanceof HTMLButtonElement)) {
    e.preventDefault();
    command("play");
  }
  if (e.key === "0") command("home");
});
render();
