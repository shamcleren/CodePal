#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");

const args = process.argv.slice(2);
const skipE2e = args.includes("--skip-e2e");
const skipGitCheck = args.includes("--skip-git-check");
const consistencyOnly = args.includes("--consistency-only");
const tagFlagIdx = args.indexOf("--tag");
const expectedTag = tagFlagIdx >= 0 ? args[tagFlagIdx + 1] : undefined;

function runStep(label, command, cmdArgs) {
  console.log(`\n[verify:gate] ▶ ${label}`);
  const result = spawnSync(command, cmdArgs, {
    cwd: projectRoot,
    stdio: "inherit",
    env: process.env,
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`[verify:gate] FAILED at step "${label}" (exit ${result.status})`);
  }
  console.log(`[verify:gate] ✓ ${label}`);
}

function verifyReleaseConsistency(tag) {
  console.log(`\n[verify:gate] ▶ Release consistency check (${tag})`);
  if (!/^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(tag)) {
    throw new Error(`Invalid release tag "${tag}" (expected vX.Y.Z)`);
  }
  const expectedVersion = tag.slice(1);

  const pkg = JSON.parse(fs.readFileSync(path.join(projectRoot, "package.json"), "utf8"));
  if (pkg.version !== expectedVersion) {
    throw new Error(`package.json version "${pkg.version}" does not match tag "${tag}"`);
  }

  const lock = JSON.parse(fs.readFileSync(path.join(projectRoot, "package-lock.json"), "utf8"));
  if (lock.version !== expectedVersion || lock.packages?.[""]?.version !== expectedVersion) {
    throw new Error(`package-lock.json version does not match tag "${tag}"`);
  }

  const caskPath = path.join(projectRoot, "packaging", "homebrew", "codepal.rb");
  if (fs.existsSync(caskPath)) {
    const caskText = fs.readFileSync(caskPath, "utf8");
    if (!caskText.includes(`version "${expectedVersion}"`)) {
      throw new Error(`packaging/homebrew/codepal.rb version does not match "${expectedVersion}"`);
    }
  }

  const notesPath = path.join(projectRoot, "docs", "release", "notes", `release-notes-${tag}.md`);
  if (!fs.existsSync(notesPath)) {
    throw new Error(`Missing release notes file: ${path.relative(projectRoot, notesPath)}`);
  }
  const notes = fs.readFileSync(notesPath, "utf8").trim();
  if (notes.length < 20) {
    throw new Error(`Release notes file ${path.relative(projectRoot, notesPath)} is too short or empty.`);
  }
  if (/<(script|iframe|div|span|table)\b/i.test(notes)) {
    throw new Error(`Release notes ${path.relative(projectRoot, notesPath)} must be plain Markdown (no raw HTML blocks).`);
  }
  console.log(`[verify:gate] ✓ Release consistency check (${tag})`);
}

function main() {
  if (expectedTag) {
    verifyReleaseConsistency(expectedTag);
  }
  if (consistencyOnly) {
    if (!expectedTag) {
      throw new Error("--consistency-only requires --tag vX.Y.Z");
    }
    console.log("\n[verify:gate] ✅ Release metadata consistency passed.");
    return;
  }

  runStep("ESLint", "npm", ["run", "lint"]);
  runStep("Model pricing manifest check", "npm", ["run", "pricing:check"]);
  runStep("Companion CLI smoke check", "node", ["scripts/codepal-cli.mjs", "--help"]);
  runStep("Owner MCP stdio", "npm", ["test", "--prefix", "scripts/owner-mcp"]);
  runStep("Unit & integration tests", "npm", ["test"]);
  runStep("Production build", "npm", ["run", "build"]);

  if (!skipE2e) {
    runStep("Electron E2E suite", "npm", ["run", "test:e2e"]);
  } else {
    console.log("\n[verify:gate] ↷ Skipping Electron E2E (--skip-e2e)");
  }

  if (!skipGitCheck) {
    runStep("Git diff hygiene", "git", ["-c", "core.fsmonitor=false", "diff", "--check"]);
  }

  console.log("\n[verify:gate] ✅ All regression gates passed.");
}

main();
