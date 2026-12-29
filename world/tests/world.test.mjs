import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createSimulation,
  demo,
  projectCity,
  layoutProducts,
  inferModelMeta,
} from "../src/domain/model.ts";
import { population } from "../src/domain/life.ts";
import {
  newBoards,
  publish,
  retrieve,
  markArchived,
  markDistilled,
} from "../src/domain/board.ts";
import {
  archiveBoardNoteToLibrary,
  buildCivic,
  civicAtPlot,
  createCivic,
  demolishCivic,
  distillBoardNoteToSkill,
  mountedCivicsForProject,
  plotOfCivic,
  toggleMount,
} from "../src/domain/civic.ts";

test("supply windows stay separate and the shortfall uses the shared pacing model", () => {
  const { windows } = projectCity(demo());
  const [short, weekly] = windows.get("claude");
  assert.equal(short.pace.remainingPercent, 18);
  assert.equal(weekly.pace.remainingPercent, 67);
  assert.equal(short.pace.projectedExhaustionMs, 90 * 60000);
  assert.equal(short.pace.willExhaustBeforeReset, true);
});

test("expired and missing supplies never masquerade as a live empty cell", () => {
  const raw = demo();
  raw.samples = raw.samples.filter((s) => s.provider === "claude");
  for (const s of raw.samples) if (s.label === "5h") s.resetAt = raw.now - 1;
  const { windows } = projectCity(raw);
  assert.equal(windows.get("codex").length, 0);
  assert.equal(windows.get("claude")[0].sample.label, "7d");
  assert.equal(windows.get("claude")[1].stale, true);
  assert.equal(
    projectCity({ ...raw, now: raw.now + 3600001 }).windows.get("claude")[0]
      .stale,
    true,
  );
});

test("a pending session is visible even when a tool reports running", () => {
  const raw = demo();
  raw.sessions[0].pending = true;
  assert.equal(projectCity(raw).projects[0].agents[0].status, "waiting");
});

test("workers populate their upstream CodeAgent bays with 4-axis morphology", () => {
  const { city, productSlots } = createSimulation();
  assert.deepEqual(layoutProducts(city.projects.reverse(), productSlots), productSlots);
  const crew = population(city, productSlots, true);
  assert.equal(crew.length, 9);
  const cleo = crew.find((r) => r.name === "Cleo");
  assert.equal(cleo?.bay, "claude");
  assert.equal(cleo?.vendor, "anthropic");
  assert.equal(cleo?.tier, "flagship");
  assert.equal(cleo?.effort, "xhigh");
  assert.equal(cleo?.project, "CodePal");
  // Cross-vendor routing inside Cursor bay: Kit runs Anthropic Sonnet, Dot runs OpenAI GPT-5.4
  const kit = crew.find((r) => r.name === "Kit");
  const dot = crew.find((r) => r.name === "Dot");
  assert.equal(kit?.bay, "cursor");
  assert.equal(kit?.vendor, "anthropic");
  assert.equal(kit?.tier, "standard");
  assert.equal(dot?.bay, "cursor");
  assert.equal(dot?.vendor, "openai");
  assert.equal(dot?.effort, "none");
  // Lite models on Orbit line
  const flux = crew.find((r) => r.name === "Flux");
  const milo = crew.find((r) => r.name === "Milo");
  assert.equal(flux?.tier, "lite");
  assert.equal(milo?.tier, "lite");
  assert.equal(inferModelMeta("gemini-3-flash").vendor, "google");
  assert.equal(inferModelMeta("gemini-3-flash").tier, "lite");
});

test("every product owns an isolated engineering board scoped strictly to its contributors", () => {
  const boards = newBoards();
  assert.deepEqual(Object.keys(boards), ["CodePal", "Atlas", "Helix", "Orbit"]);
  const cp = boards.CodePal;
  assert.equal(retrieve(cp, 0), false);
  assert.equal(publish(cp, 0), true);
  assert.equal(publish(cp, 0), false);
  assert.equal(cp.notes[0].retrievedBy.size, 0);
  // Retrieval works for CodePal's reader (demo-0 Pip) and rejects workers from Atlas (demo-3)
  assert.equal(retrieve(cp, 0), true);
  assert.equal(retrieve(cp, 0), true);
  assert.equal(cp.notes[0].retrievedBy.size, 1);
  cp.reader = "demo-3";
  assert.equal(retrieve(cp, 0), false);
  // Publishing on CodePal leaves Atlas board untouched
  assert.equal(boards.Atlas.notes.filter((n) => n.published).length, 1);
});

test("rear R&D civic facilities support build, relocate, mount to products, and board compounding", () => {
  const civic = createCivic();
  const boards = newBoards();
  assert.equal(civicAtPlot(civic, 0), "library");
  assert.equal(civicAtPlot(civic, 3), "mcp");
  assert.equal(plotOfCivic(civic, "skills"), -1);
  assert.equal(buildCivic(civic, 1, "skills"), true);
  assert.equal(buildCivic(civic, 2, "skills"), true);
  assert.equal(civicAtPlot(civic, 1), undefined);
  assert.equal(civicAtPlot(civic, 2), "skills");
  assert.ok(mountedCivicsForProject(civic, "CodePal").includes("skills"));
  assert.equal(toggleMount(civic, "skills", "CodePal"), true);
  assert.ok(!mountedCivicsForProject(civic, "CodePal").includes("skills"));

  // Publish CodePal note 0 -> archive to Library + distill to Skill Spire
  assert.equal(publish(boards.CodePal, 0), true);
  const libRes = archiveBoardNoteToLibrary(
    civic,
    boards.CodePal.notes[0],
    "Cleo",
    "CodePal",
  );
  assert.equal(libRes.ok, true);
  assert.equal(markArchived(boards.CodePal, 0), true);
  const skillRes = distillBoardNoteToSkill(
    civic,
    boards.CodePal.notes[0],
    "claude",
  );
  assert.equal(skillRes.ok, true);
  assert.equal(markDistilled(boards.CodePal, 0), true);
  assert.ok(civic.skills.some((s) => s.name === "scroll-anchor-guard"));
  assert.equal(demolishCivic(civic, 2), true);
  assert.equal(plotOfCivic(civic, "skills"), -1);
});
