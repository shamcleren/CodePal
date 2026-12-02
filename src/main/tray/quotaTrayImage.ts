import type { AccountQuotaProvider, QuotaMenuGroup } from "../../shared/accountQuotaTypes";
import { quotaGlyphAtlas } from "./quotaGlyphAtlas";
import { quotaProviderMarks } from "./quotaProviderMarks";

const height = 38;
const glyphHeight = 17;
const markWidth = 28;
const markGap = 5;
const columnGap = 6;
const groupGap = 16;

const marks = {
  codex: Buffer.from(quotaProviderMarks.codex, "base64"),
  cursor: Buffer.from(quotaProviderMarks.cursor, "base64"),
  antigravity: Buffer.from(quotaProviderMarks.antigravity, "base64"),
} satisfies Record<AccountQuotaProvider, Buffer>;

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
        let start = x;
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
