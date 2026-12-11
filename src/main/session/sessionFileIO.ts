import fs, { type Dirent, type Stats } from "node:fs";
import path from "node:path";

export type SessionFile = { filePath: string; stat: Stats };

const FILE_SCAN_BATCH = 32;

export async function listRecentSessionFiles(
  root: string,
  limit: number,
  matches: (filePath: string, siblings: Dirent[]) => boolean,
): Promise<SessionFile[]> {
  if (!root) return [];

  const directories = [root];
  const candidates: string[] = [];
  while (directories.length) {
    const batch = directories.splice(-FILE_SCAN_BATCH);
    const listings = await Promise.all(batch.map((directory) =>
      fs.promises.readdir(directory, { withFileTypes: true }).catch(() => []),
    ));
    for (const [index, entries] of listings.entries()) {
      for (const entry of entries) {
        const filePath = path.join(batch[index], entry.name);
        if (entry.isDirectory()) directories.push(filePath);
        else if (entry.isFile() && matches(filePath, entries)) candidates.push(filePath);
      }
    }
  }

  const files: SessionFile[] = [];
  for (let start = 0; start < candidates.length; start += FILE_SCAN_BATCH) {
    const stats = await Promise.all(candidates.slice(start, start + FILE_SCAN_BATCH).map(async (filePath) => {
      const stat = await fs.promises.stat(filePath).catch(() => null);
      return stat?.isFile() ? { filePath, stat } : null;
    }));
    for (const file of stats) if (file) files.push(file);
  }
  return files
    .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs || a.filePath.localeCompare(b.filePath))
    .slice(0, limit)
    .sort((a, b) => a.filePath.localeCompare(b.filePath));
}

export function sessionFileRevision(stat: Stats): string {
  return `${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
}

/** Reads complete lines from the saved byte position. Leave a partial line for the next poll. */
export async function* readSessionLogLines(filePath: string, start: number, size: number) {
  if (start >= size) return;

  const stream = fs.createReadStream(filePath, { start, end: size - 1 });
  const fragments: Buffer[] = [];
  let position = start;
  try {
    for await (const value of stream) {
      const chunk: Buffer = value;
      let lineStart = 0;
      for (let newline = chunk.indexOf(0x0a); newline !== -1; newline = chunk.indexOf(0x0a, lineStart)) {
        const end = chunk.subarray(lineStart, newline);
        const bytes = fragments.length ? Buffer.concat([...fragments, end]) : end;
        fragments.length = 0;
        lineStart = newline + 1;
        yield { line: bytes.toString("utf8"), nextOffset: position + lineStart };
      }
      if (lineStart < chunk.length) fragments.push(chunk.subarray(lineStart));
      position += chunk.length;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}
