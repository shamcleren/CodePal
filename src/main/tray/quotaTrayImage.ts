import type { AccountQuotaProvider, QuotaMenuGroup } from "../../shared/accountQuotaTypes";
import { quotaGlyphAtlas } from "./quotaGlyphAtlas";
import { quotaProviderMarks } from "./quotaProviderMarks";

const height = 46;
const markWidth = 32;
const markGap = 7;
const columnGap = 9;
const groupGap = 21;
const glyphHeight = { stacked: 21, single: 28 } as const;

const marks = {
  codex: Buffer.from(quotaProviderMarks.codex, "base64"),
  cursor: Buffer.from(quotaProviderMarks.cursor, "base64"),
  antigravity: Buffer.from(quotaProviderMarks.antigravity, "base64"),
  claude: Buffer.from(quotaProviderMarks.claude, "base64"),
} satisfies Record<AccountQuotaProvider, Buffer>;

function decodeAtlas(atlas: typeof quotaGlyphAtlas.stacked | typeof quotaGlyphAtlas.single) {
  return new Map(Object.entries(atlas).map(([char, [width, data]]) =>
    [char, { width: Number(width), alpha: Buffer.from(data, "base64") }]));
}

const glyphs = {
  stacked: decodeAtlas(quotaGlyphAtlas.stacked),
  single: decodeAtlas(quotaGlyphAtlas.single),
};

export function quotaTrayBitmap(groups: QuotaMenuGroup[]) {
  if (!groups.length) return null;
  const runs = groups.map(({ provider, columns, stale }) => ({
    mark: marks[provider],
    opacity: stale ? 0.55 : 1,
    columns: columns.map((column) => {
      const values = [column.top, column.bottom, column.center].filter((value): value is string => Boolean(value));
      const style = values.length > 1 ? "stacked" : "single";
      const rowHeight = glyphHeight[style];
      const rows = values.map((text, i) => {
        const letters = [...text].flatMap((char) => glyphs[style].get(char) ?? []);
        const width = letters.reduce((sum, letter) => sum + letter.width, 0);
        const y = style === "single" ? (height - rowHeight) / 2 : 1 + i * 23;
        return { letters, width, y, height: rowHeight };
      });
      return { rows, width: Math.max(0, ...rows.map((row) => row.width)) };
    }),
  }));
  const width = runs.reduce((sum, group) => sum + markWidth + markGap
    + group.columns.reduce((total, column) => total + column.width, 0)
    + Math.max(0, group.columns.length - 1) * columnGap, 0) + (runs.length - 1) * groupGap;
  const pixels = Buffer.alloc(width * height * 4);

  function blit(alpha: Buffer, w: number, h: number, x: number, y: number, opacity = 1) {
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        pixels[((y + dy) * width + x + dx) * 4 + 3] = Math.round(alpha[dy * w + dx] * opacity);
      }
    }
  }

  let x = 0;
  for (const { mark, columns, opacity } of runs) {
    blit(mark, markWidth, height, x, 0);
    x += markWidth + markGap;
    for (const [i, column] of columns.entries()) {
      for (const row of column.rows) {
        let start = x;
        for (const glyph of row.letters) {
          blit(glyph.alpha, glyph.width, row.height, start, row.y, opacity);
          start += glyph.width;
        }
      }
      x += column.width + (i < columns.length - 1 ? columnGap : 0);
    }
    x += groupGap;
  }
  return { pixels, width, height };
}
