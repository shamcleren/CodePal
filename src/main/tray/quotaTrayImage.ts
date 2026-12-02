import type { AccountQuotaProvider, QuotaMenuGroup } from "../../shared/accountQuotaTypes";
import { quotaGlyphAtlas } from "./quotaGlyphAtlas";

const height = 38;
const glyphHeight = 17;
const markWidth = 28;
const markGap = 5;
const columnGap = 6;
const groupGap = 11;

type Point = readonly [number, number];
type Face = { vertices: readonly Point[]; alpha: number };
const cube: Face[] = [
  { vertices: [[14, 5], [27, 12], [14, 19], [1, 12]], alpha: 255 },
  { vertices: [[1, 12], [14, 19], [14, 33], [1, 26]], alpha: 192 },
  { vertices: [[14, 19], [27, 12], [27, 26], [14, 33]], alpha: 124 },
];

function inside({ vertices }: Face, x: number, y: number) {
  return vertices.every(([x0, y0], i) => {
    const [x1, y1] = vertices[(i + 1) % vertices.length];
    return (x1 - x0) * (y - y0) >= (y1 - y0) * (x - x0);
  });
}

function nearLine(x: number, y: number, a: Point, b: Point, radius: number) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy)));
  return (x - a[0] - t * dx) ** 2 + (y - a[1] - t * dy) ** 2 <= radius ** 2;
}

function markAlpha(provider: AccountQuotaProvider, x: number, y: number) {
  if (provider === "cursor") return cube.find((face) => inside(face, x, y))?.alpha ?? 0;
  if (provider === "antigravity") {
    const center = 9 + 0.13 * (x - 14) ** 2;
    return x >= 2 && x <= 26 && Math.abs(y - center) <= 2.2 * Math.hypot(1, 0.26 * (x - 14)) ? 255 : 0;
  }
  const outer = Math.hypot(Math.max(0, Math.abs(x - 14) - 9), Math.max(0, Math.abs(y - 19) - 6));
  const outline = outer <= 4 && outer >= 1.8;
  return (outline || nearLine(x, y, [7, 15], [12, 19], 1.3)
    || nearLine(x, y, [12, 19], [7, 23], 1.3) || nearLine(x, y, [15, 24], [21, 24], 1.3)) ? 255 : 0;
}

const marks = Object.fromEntries((["codex", "cursor", "antigravity"] as const).map((provider) =>
  [provider, Buffer.from(Array.from({ length: markWidth * height }, (_, index) => {
    const x = index % markWidth, y = Math.floor(index / markWidth);
    return Math.round(([0.25, 0.75].flatMap((dx) => [0.25, 0.75].map((dy) => markAlpha(provider, x + dx, y + dy)))
      .reduce((sum, alpha) => sum + alpha, 0)) / 4);
  }))])) as Record<AccountQuotaProvider, Buffer>;

const glyphs = new Map(Object.entries(quotaGlyphAtlas).map(([char, [width, data]]) =>
  [char, { width: Number(width), alpha: Buffer.from(data, "base64") }]));

export function quotaTrayBitmap(groups: QuotaMenuGroup[]) {
  if (!groups.length) return null;
  const runs = groups.map(({ provider, columns }) => ({
    mark: marks[provider],
    columns: columns.map((column) => {
      const rows = (["top", "bottom", "center"] as const).flatMap((slot) => {
        const text = column[slot];
        if (!text) return [];
        const letters = [...text].flatMap((char) => glyphs.get(char) ?? []);
        const width = letters.reduce((sum, letter) => sum + letter.width, 0);
        const y = slot === "center" ? 10 : slot === "top" ? 1 : 19;
        return [{ letters, width, y }];
      });
      return { rows, width: Math.max(0, ...rows.map((row) => row.width)) };
    }),
  }));
  const width = runs.reduce((sum, group) => sum + markWidth + markGap
    + group.columns.reduce((total, column) => total + column.width, 0)
    + Math.max(0, group.columns.length - 1) * columnGap, 0) + (runs.length - 1) * groupGap;
  const pixels = Buffer.alloc(width * height * 4);

  function blit(alpha: Buffer, w: number, h: number, x: number, y: number) {
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        pixels[((y + dy) * width + x + dx) * 4 + 3] = alpha[dy * w + dx];
      }
    }
  }

  let x = 0;
  for (const { mark, columns } of runs) {
    blit(mark, markWidth, height, x, 0);
    x += markWidth + markGap;
    for (const [i, column] of columns.entries()) {
      for (const row of column.rows) {
        let start = x + column.width - row.width;
        for (const glyph of row.letters) {
          blit(glyph.alpha, glyph.width, glyphHeight, start, row.y);
          start += glyph.width;
        }
      }
      x += column.width + (i < columns.length - 1 ? columnGap : 0);
    }
    x += groupGap;
  }
  return { pixels, width, height };
}
