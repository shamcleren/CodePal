#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");

const HELP = `CodePal Automated Release Cut — safe version bump + regression gate + tag

Usage:
  node scripts/release-cut.mjs <version> [--commit] [--push] [--skip-e2e]

Examples:
  node scripts/release-cut.mjs 1.4.0              # Bump files, scaffold notes if needed, run full verify:gate
  node scripts/release-cut.mjs 1.4.0 --commit     # Also create release commit + annotated tag v1.4.0
  node scripts/release-cut.mjs 1.4.0 --push       # Commit, tag, and push current branch + tag (triggers Release CI)
`;

function run(command, args) {
  console.log(`[release:cut] $ ${[command, ...args].join(" ")}`);
  const res = spawnSync(command, args, { cwd: projectRoot, stdio: "inherit" });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`Command failed (${res.status}): ${command} ${args.join(" ")}`);
  }
}

function updateJsonVersion(filePath, version, isLockfile = false) {
  const raw = fs.readFileSync(filePath, "utf8");
  const parsed = JSON.parse(raw);
  parsed.version = version;
  if (isLockfile && parsed.packages?.[""]) {
    parsed.packages[""].version = version;
  }
  fs.writeFileSync(filePath, JSON.stringify(parsed, null, 2) + "\n", "utf8");
}

function updateHomebrewCaskVersion(version) {
  const caskPath = path.join(projectRoot, "packaging", "homebrew", "codepal.rb");
  if (!fs.existsSync(caskPath)) return;
  const content = fs.readFileSync(caskPath, "utf8");
  const updated = content.replace(/^(\s*version\s+)"[^"]+"/m, `$1"${version}"`);
  fs.writeFileSync(caskPath, updated, "utf8");
}

function ensureReleaseNotes(tag) {
  const notesPath = path.join(projectRoot, "docs", "release", "notes", `release-notes-${tag}.md`);
  if (fs.existsSync(notesPath)) return notesPath;
  fs.mkdirSync(path.dirname(notesPath), { recursive: true });
  fs.writeFileSync(
    notesPath,
    `## CodePal ${tag}\n\n- Summary of key user-facing changes.\n\n中文｜本次版本核心更新摘要。\n`,
    "utf8",
  );
  console.log(`[release:cut] Scaffolded ${path.relative(projectRoot, notesPath)} — edit before pushing.`);
  return notesPath;
}

function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes("-h") || args.includes("--help")) {
    console.log(HELP);
    process.exit(0);
  }

  const rawVersion = args[0].replace(/^v/, "").trim();
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(rawVersion)) {
    console.error(`Invalid semver version: "${args[0]}"`);
    process.exit(1);
  }
  const tag = `v${rawVersion}`;
  const doPush = args.includes("--push");
  const doCommit = doPush || args.includes("--commit");
  const skipE2e = args.includes("--skip-e2e");

  updateJsonVersion(path.join(projectRoot, "package.json"), rawVersion, false);
  updateJsonVersion(path.join(projectRoot, "package-lock.json"), rawVersion, true);
  updateHomebrewCaskVersion(rawVersion);
  const notesPath = ensureReleaseNotes(tag);

  const gateArgs = ["scripts/verify-gate.mjs", "--tag", tag];
  if (skipE2e) gateArgs.push("--skip-e2e");
  run("node", gateArgs);

  if (doCommit) {
    const filesToStage = [
      "package.json",
      "package-lock.json",
      path.relative(projectRoot, notesPath),
    ];
    const caskRel = path.join("packaging", "homebrew", "codepal.rb");
    if (fs.existsSync(path.join(projectRoot, caskRel))) {
      filesToStage.push(caskRel);
    }
    run("git", ["-c", "core.fsmonitor=false", "add", ...filesToStage]);
    run("git", ["-c", "core.fsmonitor=false", "commit", "-m", `Release CodePal ${tag}`]);
    run("git", ["-c", "core.fsmonitor=false", "tag", "-a", tag, "-m", `Release CodePal ${tag}`]);
  }

  if (doPush) {
    const branchRes = spawnSync("git", ["-c", "core.fsmonitor=false", "rev-parse", "--abbrev-ref", "HEAD"], {
      cwd: projectRoot,
      encoding: "utf8",
    });
    const branch = branchRes.stdout.trim();
    if (branch !== "main") {
      throw new Error(`Refusing --push from non-main branch "${branch}". Merge to main first.`);
    }
    run("git", ["-c", "core.fsmonitor=false", "push", "origin", "main", "--follow-tags"]);
    run("git", ["-c", "core.fsmonitor=false", "push", "origin", tag]);
  }

  console.log(`\n[release:cut] ✅ Ready for ${tag}.`);
}

main();
