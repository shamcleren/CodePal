// A recorded event is a piece of evidence, never an instruction to a client.
export const stages = ["设计", "装配", "质检", "交付"] as const;
export const tools = ["Claude Code", "Codex", "Cursor", "Antigravity"] as const;
export type Tool = (typeof tools)[number];
export type Stage = 0 | 1 | 2 | 3;
export type Status = "ok" | "waiting" | "error" | "working";
export type Event = {
  phase: Stage;
  at: string;
  actor: number;
  kind: Status;
  title: string;
  detail: string;
  proof: string;
};
export interface Product {
  id: string;
  color: number;
  lot: string;
  feature: string;
  branch: string;
  team: [string, Tool][];
  history: Event[];
}

export const products: Product[] = [
  {
    id: "CodePal",
    color: 0x5ef3d4,
    lot: "CP-042",
    feature: "日志滚动修复",
    branch: "fix/scroll-anchor",
    team: [
      ["Cleo", "Claude Code"],
      ["Pip", "Codex"],
      ["Kit", "Cursor"],
    ],
    history: [
      {
        phase: 0,
        at: "14:36",
        actor: 0,
        kind: "ok",
        title: "确定滚动锚点",
        detail:
          "翻看历史时保留首条可见消息的位置，只有手动回到底部才跟随新消息。",
        proof: "ADR-018  ·  已确认",
      },
      {
        phase: 1,
        at: "14:42",
        actor: 1,
        kind: "ok",
        title: "补丁已生成",
        detail: "改用消息 ID 定位可见行，消除并发追加导致的行号漂移。",
        proof: "SessionList.tsx  ·  +26 −11",
      },
      {
        phase: 2,
        at: "14:49",
        actor: 2,
        kind: "ok",
        title: "并发追加测试通过",
        detail: "连续追加 20 条记录，首条可见消息的位置没有改变。",
        proof: "append.spec.ts  ·  20/20 PASS",
      },
      {
        phase: 2,
        at: "14:52",
        actor: 2,
        kind: "error",
        title: "缩放窗口后，日志偏移 3 行",
        detail:
          "窗口从 1280 缩到 960，首条可见消息从第 42 条跳到第 45 条。追加测试已通过，缩放回归仍未解决。",
        proof: "resize.spec.ts:86  ·  expected 42, got 45",
      },
    ],
  },
  {
    id: "Atlas",
    color: 0x84c2ff,
    lot: "AT-118",
    feature: "本地服务升级",
    branch: "feat/native-daemon",
    team: [
      ["Nova", "Antigravity"],
      ["Rex", "Cursor"],
    ],
    history: [
      {
        phase: 0,
        at: "13:05",
        actor: 0,
        kind: "ok",
        title: "确认离线启动约定",
        detail: "桌面窗口关闭后，采集器可以独立运行。",
        proof: "ADR-021  ·  已确认",
      },
      {
        phase: 1,
        at: "13:28",
        actor: 1,
        kind: "ok",
        title: "组件已构建",
        detail: "构建服务端与状态读取工具。",
        proof: "atlasd  ·  build 118",
      },
      {
        phase: 2,
        at: "14:10",
        actor: 0,
        kind: "ok",
        title: "冷启动检查通过",
        detail: "在无网络、无窗口的环境完成了 12 次冷启动测试。",
        proof: "launch.spec  ·  12/12 PASS",
      },
      {
        phase: 3,
        at: "14:37",
        actor: 1,
        kind: "ok",
        title: "测试包已交付",
        detail: "本地构建记录已生成，测试包可供内部验收。尚未公开发布。",
        proof: "Atlas-118.zip  ·  artifact #118",
      },
    ],
  },
  {
    id: "Helix",
    color: 0xffab60,
    lot: "HX-075",
    feature: "工具启动优化",
    branch: "chore/mcp-guard",
    team: [
      ["Ember", "Claude Code"],
      ["Dot", "Cursor"],
    ],
    history: [
      {
        phase: 0,
        at: "13:48",
        actor: 0,
        kind: "ok",
        title: "定位重复启动",
        detail: "三个编辑窗口重复启动了相同的本地工具。",
        proof: "startup.log  ·  3 instances",
      },
      {
        phase: 1,
        at: "14:21",
        actor: 1,
        kind: "ok",
        title: "已合并重复请求",
        detail: "同一工作树内复用初始化结果。不同工作树的配置仍然隔离。",
        proof: "tools.ts  ·  +37 −16",
      },
      {
        phase: 1,
        at: "14:57",
        actor: 1,
        kind: "working",
        title: "正在构建冷启动样本",
        detail: "Dot 正在补充多窗口启动样例，等待下一条构建记录。",
        proof: "fixtures/multi-window  ·  running",
      },
    ],
  },
  {
    id: "Orbit",
    color: 0xc1a3ff,
    lot: "OR-209",
    feature: "记忆检索范围",
    branch: "exp/fts-memory",
    team: [
      ["Flux", "Codex"],
      ["Milo", "Antigravity"],
    ],
    history: [
      {
        phase: 0,
        at: "14:15",
        actor: 1,
        kind: "ok",
        title: "检索样本已整理",
        detail: "选取 32 条中英混合查询，保留了跨工程同名文件样本。",
        proof: "queries.json  ·  32 samples",
      },
      {
        phase: 0,
        at: "14:45",
        actor: 0,
        kind: "waiting",
        title: "默认只搜当前项目吗？",
        detail:
          "Flux 在原生工具中等你确认检索边界。公告牌可以讨论方案，回复仍需回到原生会话。",
        proof: "Codex  ·  Orbit / exp/fts-memory",
      },
    ],
  },
];

export const last = (p: Product) => p.history[p.history.length - 1];
export const summary = (e: Event) =>
  e.kind === "waiting"
    ? "待确认"
    : e.kind === "error"
      ? "未通过"
      : e.kind === "working"
        ? "进行中"
        : e.phase === 3
          ? "已交付"
          : "完成";

// Only observed successful steps add a part. A failed recheck does not discard prior work.
export function assembled(p: Product, index: number) {
  return new Set(
    p.history
      .slice(0, index + 1)
      .filter((e) => e.kind === "ok")
      .map((e) => e.phase),
  );
}

export interface Memo {
  id: number;
  project: string;
  lot: string;
  author: string;
  origin: number | null;
  body: string;
  type: "提案" | "记录";
  shared: boolean;
  receipts: Set<string>;
}
export class Board {
  private seq = 0;
  private readonly notes: Memo[] = [];
  readonly product: Product;
  constructor(product: Product) {
    this.product = product;
    // These items are pre-published only in the synthetic fixture.
    const base = this.fromEvent(0);
    this.publish(base.id);
    if (product.id === "CodePal") this.publish(this.fromEvent(2).id);
  }
  list() {
    return this.notes.slice();
  }
  private insert(
    body: string,
    origin: number | null,
    author: string,
    type: Memo["type"],
  ) {
    const memo: Memo = {
      id: ++this.seq,
      project: this.product.id,
      lot: this.product.lot,
      body,
      origin,
      author,
      type,
      shared: false,
      receipts: new Set(),
    };
    this.notes.unshift(memo);
    return memo;
  }
  fromEvent(index: number) {
    const found = this.notes.find((m) => m.origin === index);
    if (found) return found;
    const e = this.product.history[index];
    return this.insert(
      e.title + " · " + e.detail,
      index,
      this.product.team[e.actor][0],
      e.kind === "waiting" ? "提案" : "记录",
    );
  }
  draft(body: string) {
    const value = body.trim();
    if (value && value.length <= 220)
      return this.insert(value, null, "我", "提案");
  }
  publish(id: number) {
    const item = this.notes.find((m) => m.id === id);
    if (item) item.shared = true;
  }
  withdraw(id: number) {
    const item = this.notes.find((m) => m.id === id);
    if (item) item.shared = false;
  }
  retrieve(id: number, name: string) {
    const item = this.notes.find((m) => m.id === id);
    if (
      !item?.shared ||
      item.author === name ||
      !this.product.team.some(([n]) => n === name)
    )
      return false;
    item.receipts.add(name);
    return true;
  }
}
