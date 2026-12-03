import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  normalizeProjectAttribution,
  type ProjectAttribution,
} from "../../shared/projectAttribution";

type ProjectAttributionInput = {
  workspacePath?: string | null;
  cwd?: string | null;
};

function cleanPath(value: string | null | undefined): string | null {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!path.isAbsolute(trimmed)) return null;
  const resolved = path.resolve(trimmed);
  return resolved === path.resolve(os.homedir()) || path.parse(resolved).root === resolved
    ? null
    : resolved;
}

function directoryForLookup(value: string): string {
  try {
    const stat = fs.statSync(value);
    return stat.isFile() ? path.dirname(value) : value;
  } catch {
    return value;
  }
}

function findGitRoot(startPath: string): string | null {
  let cursor = directoryForLookup(startPath);
  while (true) {
    if (fs.existsSync(path.join(cursor, ".git"))) {
      return cursor;
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) {
      return null;
    }
    cursor = parent;
  }
}

export function normalizeSessionProject(
  projectPath: string | null | undefined,
  projectName?: string | null,
): ProjectAttribution | null {
  return cleanPath(projectPath) ? normalizeProjectAttribution(projectPath, projectName) : null;
}

function attributionForPath(value: string | null | undefined): ProjectAttribution | null {
  const cleaned = cleanPath(value);
  if (!cleaned) return null;
  return normalizeSessionProject(findGitRoot(cleaned)) ?? normalizeSessionProject(cleaned);
}

export function resolveProjectAttribution(
  input: ProjectAttributionInput,
): ProjectAttribution | null {
  return attributionForPath(input.workspacePath) ?? attributionForPath(input.cwd);
}
