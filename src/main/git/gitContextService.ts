import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { ProjectDailyGitActivity, ProjectGitStatus } from "../../shared/gitContextTypes";
import { isUnknownProjectPath } from "../../shared/projectAttribution";

const execFileAsync = promisify(execFile);

const GIT_TIMEOUT_MS = 2_500;
const GIT_MAX_BUFFER = 512 * 1024;
const STATUS_CACHE_TTL_MS = 15_000;
const WORKTREE_CACHE_TTL_MS = 5 * 60_000;
const DAILY_CACHE_TTL_MS = 60_000;
const MAX_CONCURRENT_GIT_PROBES = 4;
const MAX_CACHE_ENTRIES = 100;
const MAX_DIRTY_FILES = 20;
const MAX_DAILY_SUBJECTS = 4;

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(1, limit), items.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const index = nextIndex;
        nextIndex += 1;
        results[index] = await worker(items[index]);
      }
    }),
  );
  return results;
}

function setBounded<K, V>(map: Map<K, V>, key: K, value: V) {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= MAX_CACHE_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

type ExecGit = (cwd: string, args: string[]) => Promise<string>;

async function defaultExecGit(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", ["-C", cwd, ...args], {
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: GIT_MAX_BUFFER,
    env: {
      ...process.env,
      // Critical: never acquire .git/index.lock while coding agents may be modifying the repo.
      GIT_OPTIONAL_LOCKS: "0",
      LC_ALL: "C",
    },
  });
  return stdout;
}

export function parsePorcelainStatus(output: string): {
  branch?: string;
  dirtyCount: number;
  dirtyFiles: string[];
} {
  const lines = output.split(/\r?\n/);
  let branch: string | undefined;
  const dirtyFiles: string[] = [];
  let dirtyCount = 0;

  for (const rawLine of lines) {
    if (!rawLine) continue;
    if (rawLine.startsWith("## ")) {
      const header = rawLine.slice(3).trim();
      if (header.startsWith("HEAD (no branch)")) {
        branch = "HEAD";
      } else if (header.startsWith("No commits yet on ")) {
        branch = header.slice("No commits yet on ".length).trim();
      } else {
        const dotIdx = header.indexOf("...");
        branch = (dotIdx >= 0 ? header.slice(0, dotIdx) : header).split(/\s+/)[0]?.trim() || undefined;
      }
      continue;
    }
    if (rawLine.length >= 4) {
      dirtyCount += 1;
      if (dirtyFiles.length < MAX_DIRTY_FILES) {
        const filePart = rawLine.slice(3).trim();
        const renamedArrow = filePart.lastIndexOf(" -> ");
        const cleanFile = (renamedArrow >= 0 ? filePart.slice(renamedArrow + 4) : filePart).replace(/^"|"$/g, "");
        if (cleanFile) dirtyFiles.push(cleanFile);
      }
    }
  }

  return { branch, dirtyCount, dirtyFiles };
}

function localDayKey(timestampMs: number): string {
  const d = new Date(timestampMs);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function parseGitLogNumstat(
  projectPath: string,
  output: string,
): ProjectDailyGitActivity[] {
  const byDay = new Map<
    string,
    {
      commitCount: number;
      files: Set<string>;
      insertions: number;
      deletions: number;
      subjects: string[];
    }
  >();

  let currentDay: string | null = null;
  for (const line of output.split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (line.startsWith("COMMIT\t")) {
      const parts = line.split("\t");
      const epochSec = Number(parts[1]);
      const subject = parts.slice(2).join("\t").trim();
      if (!Number.isFinite(epochSec)) {
        currentDay = null;
        continue;
      }
      currentDay = localDayKey(epochSec * 1000);
      const bucket = byDay.get(currentDay) ?? {
        commitCount: 0,
        files: new Set<string>(),
        insertions: 0,
        deletions: 0,
        subjects: [],
      };
      bucket.commitCount += 1;
      if (subject && bucket.subjects.length < MAX_DAILY_SUBJECTS) {
        bucket.subjects.push(subject);
      }
      byDay.set(currentDay, bucket);
      continue;
    }
    if (!currentDay) continue;
    const parts = line.split("\t");
    if (parts.length >= 3) {
      const bucket = byDay.get(currentDay);
      if (!bucket) continue;
      const ins = parts[0] === "-" ? 0 : Number(parts[0]);
      const del = parts[1] === "-" ? 0 : Number(parts[1]);
      const file = parts.slice(2).join("\t").trim();
      if (Number.isFinite(ins)) bucket.insertions += ins;
      if (Number.isFinite(del)) bucket.deletions += del;
      if (file) bucket.files.add(file);
    }
  }

  return [...byDay.entries()]
    .map(([dayKey, data]) => ({
      projectPath,
      dayKey,
      commitCount: data.commitCount,
      filesChanged: data.files.size,
      insertions: data.insertions,
      deletions: data.deletions,
      latestSubjects: data.subjects,
    }))
    .sort((a, b) => b.dayKey.localeCompare(a.dayKey));
}

function normalizeProjectPath(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || isUnknownProjectPath(trimmed)) return null;
  return trimmed.replace(/\/+$/, "") || "/";
}

export function createGitContextService(options?: {
  execGit?: ExecGit;
  now?: () => number;
  existsSync?: (p: string) => boolean;
}) {
  const execGit = options?.execGit ?? defaultExecGit;
  const now = options?.now ?? (() => Date.now());
  const exists = options?.existsSync ?? ((p: string) => fs.existsSync(p));

  const statusCache = new Map<string, ProjectGitStatus>();
  const worktreeCache = new Map<string, { at: number; isWorktree: boolean }>();
  const pendingStatus = new Map<string, Promise<ProjectGitStatus>>();
  const dailyCache = new Map<string, { at: number; rows: ProjectDailyGitActivity[] }>();
  const pendingDaily = new Map<string, Promise<ProjectDailyGitActivity[]>>();

  async function probeStatus(projectPath: string): Promise<ProjectGitStatus> {
    const checkedAt = now();
    if (!exists(projectPath)) {
      return { projectPath, isGitRepo: false, isWorktree: false, dirtyCount: 0, dirtyFiles: [], checkedAt };
    }
    try {
      const cachedWorktree = worktreeCache.get(projectPath);
      const needsWorktreeCheck =
        !cachedWorktree || checkedAt - cachedWorktree.at >= WORKTREE_CACHE_TTL_MS;
      const statusPromise = execGit(projectPath, ["status", "--porcelain=v1", "-b"]);
      const gitDirsPromise = needsWorktreeCheck
        ? execGit(projectPath, ["rev-parse", "--git-dir", "--git-common-dir"]).catch(() => "")
        : null;
      const [statusOut, gitDirsOut] = gitDirsPromise
        ? await Promise.all([statusPromise, gitDirsPromise])
        : [await statusPromise, null];
      const parsed = parsePorcelainStatus(statusOut);
      let isWorktree = cachedWorktree?.isWorktree ?? false;
      if (gitDirsOut !== null) {
        const dirLines = gitDirsOut.trim().split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        isWorktree =
          dirLines.length >= 2 &&
          path.resolve(projectPath, dirLines[0]) !== path.resolve(projectPath, dirLines[1]);
        setBounded(worktreeCache, projectPath, { at: checkedAt, isWorktree });
      }

      return {
        projectPath,
        isGitRepo: true,
        ...(parsed.branch ? { branch: parsed.branch } : {}),
        isWorktree,
        dirtyCount: parsed.dirtyCount,
        dirtyFiles: parsed.dirtyFiles,
        checkedAt,
      };
    } catch {
      worktreeCache.delete(projectPath);
      return { projectPath, isGitRepo: false, isWorktree: false, dirtyCount: 0, dirtyFiles: [], checkedAt };
    }
  }

  async function getProjectGitStatuses(projectPaths: readonly string[]): Promise<Record<string, ProjectGitStatus>> {
    const unique = [...new Set(projectPaths.map(normalizeProjectPath).filter((p): p is string => Boolean(p)))].slice(0, 30);
    const currentNow = now();
    const entries = await mapWithConcurrency(
      unique,
      MAX_CONCURRENT_GIT_PROBES,
      async (projectPath) => {
        const cached = statusCache.get(projectPath);
        if (cached && currentNow - cached.checkedAt < STATUS_CACHE_TTL_MS) {
          return [projectPath, cached] as const;
        }
        let task = pendingStatus.get(projectPath);
        if (!task) {
          task = probeStatus(projectPath)
            .then((result) => {
              setBounded(statusCache, projectPath, result);
              return result;
            })
            .finally(() => {
              pendingStatus.delete(projectPath);
            });
          pendingStatus.set(projectPath, task);
        }
        return [projectPath, await task] as const;
      },
    );
    return Object.fromEntries(entries);
  }

  async function getProjectDailyGitActivity(
    projectPaths: readonly string[],
    startMs: number,
    endMs: number,
  ): Promise<ProjectDailyGitActivity[]> {
    const unique = [...new Set(projectPaths.map(normalizeProjectPath).filter((p): p is string => Boolean(p)))].slice(0, 20);
    const currentNow = now();
    const startSec = Math.floor(startMs / 1000);
    const endSec = Math.ceil(endMs / 1000);

    const results = await mapWithConcurrency(
      unique,
      MAX_CONCURRENT_GIT_PROBES,
      async (projectPath) => {
        if (!exists(projectPath)) return [];
        const cacheKey = `${projectPath}:${Math.floor(startSec / 3600)}:${Math.floor(endSec / 3600)}`;
        const cached = dailyCache.get(cacheKey);
        if (cached && currentNow - cached.at < DAILY_CACHE_TTL_MS) {
          return cached.rows;
        }
        let task = pendingDaily.get(cacheKey);
        if (!task) {
          task = execGit(projectPath, [
            "log",
            `--since=@${startSec}`,
            `--until=@${endSec}`,
            "--no-merges",
            "--numstat",
            "--format=COMMIT%x09%ct%x09%s",
            "-n",
            "200",
          ])
            .then((out) => {
              const rows = parseGitLogNumstat(projectPath, out);
              setBounded(dailyCache, cacheKey, { at: currentNow, rows });
              return rows;
            })
            .catch(() => [])
            .finally(() => {
              pendingDaily.delete(cacheKey);
            });
          pendingDaily.set(cacheKey, task);
        }
        return task;
      },
    );
    return results.flat();
  }

  return {
    getProjectGitStatuses,
    getProjectDailyGitActivity,
  };
}
