import { test } from "node:test";
import assert from "node:assert/strict";
import { Board, products, tools, assembled, last } from "./line.ts";

test("stations serve independent sessions and do not prescribe their order", () => {
  const workers = products.flatMap((p) => p.team);
  assert.equal(workers.length, 9);
  assert.equal(workers.filter(([, tool]) => tool === "Cursor").length, 3);
  for (const p of products)
    for (const e of p.history) assert.ok(tools.includes(p.team[e.actor][1]));
  assert.deepEqual(
    products[3].history.map((e) => products[3].team[e.actor][1]),
    ["Antigravity", "Codex"],
  );
});
test("a failed recheck keeps prior work, never creates a delivery", () => {
  const p = products[0];
  assert.deepEqual([...assembled(p, 0)], [0]);
  assert.deepEqual([...assembled(p, 1)], [0, 1]);
  assert.deepEqual([...assembled(p, 3)], [0, 1, 2]);
  assert.equal(last(p).kind, "error");
  assert.ok(assembled(products[1], 3).has(3));
});
test("scope is per product, even when the reader uses the same workstation", () => {
  const [cp, atlas] = products.map((p) => new Board(p));
  const m = cp.fromEvent(3);
  assert.equal(cp.retrieve(m.id, "Pip"), false);
  cp.publish(m.id);
  assert.equal(cp.retrieve(m.id, "Rex"), false);
  assert.equal(cp.retrieve(m.id, "Kit"), false);
  assert.equal(cp.retrieve(m.id, "Pip"), true);
  assert.equal(cp.retrieve(m.id, "Pip"), true);
  assert.equal(cp.fromEvent(3), m);
  assert.ok(
    atlas.list().every((item) => item.project === "Atlas" && item !== m),
  );
  cp.withdraw(m.id);
  assert.equal(cp.retrieve(m.id, "Cleo"), false);
  assert.deepEqual([...m.receipts], ["Pip"]);
});
test("a shared proposal never answers a pending native question", () => {
  const p = products[3],
    before = structuredClone(p),
    b = new Board(p);
  const m = b.fromEvent(1);
  assert.equal(m.type, "提案");
  b.publish(m.id);
  b.retrieve(m.id, "Milo");
  assert.deepEqual(p, before);
  assert.equal(last(p).kind, "waiting");
  assert.equal(b.draft("    "), undefined);
  assert.equal(b.draft("仅在当前项目检索").shared, false);
});
