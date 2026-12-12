import { UNKNOWN_PROJECT_PATH, isUnknownProjectPath, projectDisplayName } from "../shared/projectAttribution";
import type { MonitorSessionRow } from "./monitorSession";

export type ProjectGroupLike = {
  key: string;
};

export type DropPlacement = "before" | "after";

export function moveProjectKey(
  order: readonly string[],
  draggedKey: string,
  targetKey: string,
  placement: DropPlacement = "before",
): string[] {
  if (draggedKey === targetKey) {
    return [...order];
  }

  const fromIndex = order.indexOf(draggedKey);
  const targetIndex = order.indexOf(targetKey);
  if (fromIndex === -1 || targetIndex === -1) {
    return [...order];
  }

  const next = [...order];
  const [dragged] = next.splice(fromIndex, 1);
  const insertIndex = next.indexOf(targetKey);
  next.splice(placement === "after" ? insertIndex + 1 : insertIndex, 0, dragged);
  return next;
}

export function orderProjectGroups<T extends ProjectGroupLike>(
  groups: readonly T[],
  preferredOrder: readonly string[],
): T[] {
  const byKey = new Map(groups.map((group) => [group.key, group]));
  const ordered: T[] = [];
  const seen = new Set<string>();

  for (const key of preferredOrder) {
    const group = byKey.get(key);
    if (!group || seen.has(key)) {
      continue;
    }
    ordered.push(group);
    seen.add(key);
  }

  for (const group of groups) {
    if (!seen.has(group.key)) {
      ordered.push(group);
    }
  }

  return ordered;
}

export type SessionProjectGroup = {
  key: string;
  name: string;
  path?: string;
  sessions: MonitorSessionRow[];
};

export function sessionProjectKey(path?: string) {
  const raw = path?.trim();
  return !raw || isUnknownProjectPath(raw) ? UNKNOWN_PROJECT_PATH : raw.replace(/\/+$/, "") || "/";
}

export function groupSessionsByProject(
  sessions: MonitorSessionRow[],
  unknownProjectLabel: string,
): SessionProjectGroup[] {
  const groups: SessionProjectGroup[] = [];
  const indexByKey = new Map<string, number>();

  const names = new Set<string>();
  const duplicates = new Set<string>();
  for (const session of sessions) {
    const key = sessionProjectKey(session.projectPath);
    const existingIndex = indexByKey.get(key);
    if (existingIndex !== undefined) {
      groups[existingIndex].sessions.push(session);
      continue;
    }

    const name = key === UNKNOWN_PROJECT_PATH ? unknownProjectLabel
      : session.projectName?.trim() || projectDisplayName(key);
    if (names.has(name)) duplicates.add(name);
    names.add(name);
    indexByKey.set(key, groups.length);
    groups.push({
      key,
      name,
      ...(key === UNKNOWN_PROJECT_PATH ? {} : { path: key }),
      sessions: [session],
    });
  }

  // Only extend ambiguous names, keeping the shortest unique path suffix.
  const ambiguous = groups.filter((group) => group.path && duplicates.has(group.name));
  for (const group of ambiguous) {
    const parts = group.key.split("/").filter(Boolean);
    for (let depth = 2; depth <= parts.length; depth++) {
      const suffix = parts.slice(-depth).join("/");
      group.name = suffix;
      if (!ambiguous.some((other) => other !== group && other.key.endsWith("/" + suffix))) break;
    }
  }
  return groups;
}
