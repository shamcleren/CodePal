// Per-product scoped engineering bulletin boards (Simulation only).
// Every product/repository owns its own isolated board; retrieval is strictly scoped to that product's contributors.
export interface BoardNote {
  id: string;
  source: string;
  topicZh: string;
  topicEn: string;
  detailZh: string;
  detailEn: string;
  libraryTitleZh: string;
  libraryTitleEn: string;
  skillName: string;
  skillDescZh: string;
  skillDescEn: string;
  published: boolean;
  retrievedBy: Set<string>;
  archivedToLibrary: boolean;
  distilledToSkill: boolean;
}

export interface ProductBoard {
  projectId: string;
  scopeZh: string;
  scopeEn: string;
  members: string[];
  reader: string;
  notes: BoardNote[];
}

export type BoardsByProject = Record<string, ProductBoard>;

function makeNote(
  id: string,
  source: string,
  published: boolean,
  copy: Omit<
    BoardNote,
    | "id"
    | "source"
    | "published"
    | "retrievedBy"
    | "archivedToLibrary"
    | "distilledToSkill"
  >,
): BoardNote {
  return {
    id,
    source,
    published,
    retrievedBy: new Set<string>(),
    archivedToLibrary: false,
    distilledToSkill: false,
    ...copy,
  };
}

export function newBoards(): BoardsByProject {
  return {
    CodePal: {
      projectId: "CodePal",
      scopeZh: "滚动位置修复 · 仅限 CodePal 产线成员",
      scopeEn: "Scroll anchor fix · CodePal line only",
      members: ["demo-0", "demo-1", "demo-2"],
      reader: "demo-0",
      notes: [
        makeNote("cp-0", "demo-1", false, {
          topicZh: "滚动锚点约定",
          topicEn: "Scroll anchor policy",
          detailZh: "向上翻阅历史日志时固定首条可见消息 ID，仅在手动点“回到最新”后恢复自动滚底。",
          detailEn: "Pin the first visible message ID while reading until user clicks 'Jump to latest'.",
          libraryTitleZh: "滚动阅读锚点约定 · 向上翻阅固定首条可见消息",
          libraryTitleEn: "Scroll anchor policy · Pin first visible row while reading",
          skillName: "scroll-anchor-guard",
          skillDescZh: "翻阅长日志时锁定首条可见消息 ID，禁止后台追加抢占滚动条",
          skillDescEn: "Pin first visible message ID while reading so appends never yank scroll.",
        }),
        makeNote("cp-1", "demo-0", true, {
          topicZh: "复现基线",
          topicEn: "Repro baseline",
          detailZh: "90 条记录中追加一条并发消息即可稳定复现滚动跳底；14 项单测已绿，窗口缩放待补。",
          detailEn: "Appending to 90 rows reliably triggers jump; 14 unit tests green, resize pending.",
          libraryTitleZh: "日志滚动回跳复现基线 · 90 条后并发追加触发",
          libraryTitleEn: "Scroll jump repro baseline · Concurrent append after 90 rows",
          skillName: "virtual-list-repro",
          skillDescZh: "使用 90+ 条合成记录与并发追加复现虚拟列表滚动回跳",
          skillDescEn: "Reproduce virtual-list scroll drift with 90+ synthetic rows.",
        }),
        makeNote("cp-2", "demo-2", false, {
          topicZh: "浅色胶囊对比度",
          topicEn: "Light-theme pill contrast",
          detailZh: "“新活动 ↓” 按钮在极地浅色模式下需使用语义 token 边框，避免与底板融色。",
          detailEn: "The 'New activity ↓' pill requires semantic border tokens in light mode.",
          libraryTitleZh: "双主题胶囊按钮对比度规范",
          libraryTitleEn: "Dual-theme floating pill contrast spec",
          skillName: "dual-theme-token-check",
          skillDescZh: "修改悬浮按钮与表格样式时同时验证深色与浅色语义 Token 对比度",
          skillDescEn: "Verify dark and light semantic token contrast after HUD style edits.",
        }),
      ],
    },
    Atlas: {
      projectId: "Atlas",
      scopeZh: "原生守护进程 IPC · 仅限 Atlas 产线成员",
      scopeEn: "Native daemon IPC · Atlas line only",
      members: ["demo-3", "demo-4"],
      reader: "demo-4",
      notes: [
        makeNote("at-0", "demo-3", true, {
          topicZh: "最小只读桥接契约",
          topicEn: "Minimal read-only bridge contract",
          detailZh: "Swift 侧对本地路径与会话 ID 做 SHA-256 截断哈希，页面不可传入任意 SQL 或路径。",
          detailEn: "Hash local paths and session IDs in Swift; never accept arbitrary SQL from page.",
          libraryTitleZh: "ADR-019 Swift WKWebView 最小只读桥接契约",
          libraryTitleEn: "ADR-019 Swift WKWebView minimal read-only bridge contract",
          skillName: "swift-bridge-boundary",
          skillDescZh: "原生 WKWebView 桥接层只暴露固定脱敏快照，禁止透传任意文件路径与 SQL",
          skillDescEn: "Expose fixed sanitized snapshots over WKWebView bridge; never pass raw SQL.",
        }),
        makeNote("at-1", "demo-4", false, {
          topicZh: "WAL 并发读压测",
          topicEn: "SQLite WAL read benchmark",
          detailZh: "只读连接开启 busy_timeout=120ms 在 1000 QPS 下零锁等待，不阻塞主写入进程。",
          detailEn: "Read-only connection with 120ms busy_timeout hits zero lock wait at 1,000 QPS.",
          libraryTitleZh: "SQLite WAL 只读快照并发参数基线",
          libraryTitleEn: "SQLite WAL read-only snapshot concurrency baseline",
          skillName: "sqlite-readonly-probe",
          skillDescZh: "读取本机 history.sqlite 时一律使用 READONLY 模式并设置短超时防阻塞",
          skillDescEn: "Always open history.sqlite in READONLY mode with a short busy timeout.",
        }),
      ],
    },
    Helix: {
      projectId: "Helix",
      scopeZh: "MCP 超时保护 · 仅限 Helix 产线成员",
      scopeEn: "MCP timeout guard · Helix line only",
      members: ["demo-5", "demo-6"],
      reader: "demo-6",
      notes: [
        makeNote("hx-0", "demo-5", true, {
          topicZh: "高开销熔断阈值",
          topicEn: "High-overhead circuit threshold",
          detailZh: "同一 MCP 工具连续 3 次 6000ms 超时应立刻标红停带并提示检查 MCP 工坊，停止盲重试。",
          detailEn: "Halt and flag MCP Foundry after 3 consecutive 6000ms timeouts instead of thrashing.",
          libraryTitleZh: "MCP 工具重试死循环熔断阈值规范",
          libraryTitleEn: "MCP tool-thrash circuit breaker threshold spec",
          skillName: "mcp-thrash-guard",
          skillDescZh: "检测到同一 MCP 连续 3 次超时立刻中止重试并输出诊断摘要",
          skillDescEn: "Stop retrying after 3 consecutive MCP timeouts and emit diagnostics.",
        }),
        makeNote("hx-1", "demo-6", false, {
          topicZh: "Chromium 沙箱超时现场",
          topicEn: "Chromium sandbox timeout trace",
          detailZh: "playwright-browser 在并发截图时偶发沙箱无响应，建议在非 UI 任务中按项目关闭该 MCP。",
          detailEn: "playwright-browser occasionally stalls under concurrent capture; disable where unused.",
          libraryTitleZh: "Playwright MCP 并发超时排查记录",
          libraryTitleEn: "Playwright MCP concurrent timeout troubleshooting note",
          skillName: "mcp-scope-trim",
          skillDescZh: "仅在需要浏览器验收的项目装配重型浏览器 MCP，降低上下文与进程开销",
          skillDescEn: "Mount heavy browser MCPs only to projects requiring UI verification.",
        }),
      ],
    },
    Orbit: {
      projectId: "Orbit",
      scopeZh: "FTS5 双语记忆检索 · 仅限 Orbit 产线成员",
      scopeEn: "FTS5 bilingual memory · Orbit line only",
      members: ["demo-7", "demo-8"],
      reader: "demo-7",
      notes: [
        makeNote("ob-0", "demo-8", true, {
          topicZh: "Trigram 中英召回基线",
          topicEn: "Trigram bilingual recall baseline",
          detailZh: "1,240 条工程记忆下 FTS5 trigram 中英混合检索 P95 为 11ms，零漏召回。",
          detailEn: "FTS5 trigram bilingual search hits 11ms P95 across 1,240 engineering memories.",
          libraryTitleZh: "SQLite FTS5 Trigram 中英记忆检索基准",
          libraryTitleEn: "SQLite FTS5 trigram bilingual memory benchmark",
          skillName: "fts5-trigram-recall",
          skillDescZh: "本机中英混合记忆表统一使用 FTS5 trigram 分词并按项目作用域过滤",
          skillDescEn: "Use FTS5 trigram tokenization with project scoping for bilingual memory.",
        }),
        makeNote("ob-1", "demo-7", false, {
          topicZh: "并发追加基准",
          topicEn: "Concurrent append benchmark",
          detailZh: "20 轮并发写入后索引增量更新耗时 < 4ms，无需后台全量重建。",
          detailEn: "Incremental index update stays under 4ms across 20 concurrent writes.",
          libraryTitleZh: "记忆索引增量写入性能记录",
          libraryTitleEn: "Incremental memory index write performance log",
          skillName: "incremental-index-check",
          skillDescZh: "批量历史回填后验证 FTS5 增量写入耗时与幂等去重",
          skillDescEn: "Verify FTS5 incremental latency and idempotency after history backfill.",
        }),
      ],
    },
  };
}

export function publish(board: ProductBoard, i: number) {
  const note = board.notes[i];
  if (!note || note.published) return false;
  note.published = true;
  return true;
}

export function retrieve(board: ProductBoard, i: number) {
  const note = board.notes[i];
  if (
    !note?.published ||
    note.source === board.reader ||
    !board.members.includes(board.reader)
  )
    return false;
  note.retrievedBy.add(board.reader);
  return true;
}

export function markArchived(board: ProductBoard, i: number) {
  const note = board.notes[i];
  if (!note?.published || note.archivedToLibrary) return false;
  note.archivedToLibrary = true;
  return true;
}

export function markDistilled(board: ProductBoard, i: number) {
  const note = board.notes[i];
  if (!note?.published || note.distilledToSkill) return false;
  note.distilledToSkill = true;
  return true;
}
