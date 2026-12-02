import { quotaGlyphAtlas } from "./quotaGlyphAtlas";

const height = 38;
const glyphHeight = 17;
const baseWidth = 38;
type Point = readonly [number, number];
const faces: Array<{ vertices: Point[]; alpha: number }> = [
  { vertices: [[14, 4], [27, 11], [14, 18], [1, 11]], alpha: 255 },
  { vertices: [[1, 11], [14, 18], [14, 32], [1, 25]], alpha: 192 },
  { vertices: [[14, 18], [27, 11], [27, 25], [14, 32]], alpha: 116 },
];

function contains(vertices: Point[], x: number, y: number): boolean {
  return vertices.every(([x0, y0], i) => {
    const [x1, y1] = vertices[(i + 1) % vertices.length];
    return (x1 - x0) * (y - y0) >= (y1 - y0) * (x - x0);
  });
}

const glyphs = Object.fromEntries(Object.entries(quotaGlyphAtlas).map(([text, [width, data]]) =>
  [text, { width: Number(width), alpha: Buffer.from(data, "base64") }]));
const textWidth = (label: string) => Array.from(label).reduce((sum, char) => sum + (glyphs[char]?.width ?? 0), 0);

export function cursorQuotaTrayBitmap(base: Buffer, values: string[]) {
  const labels = values.slice(0, 4).map((value) => /^(?:100|[0-9]{1,2})%$/.test(value) ? value : "—");
  if (!labels.length || base.length !== baseWidth * height * 4) return null;
  const columns = Array.from({ length: Math.ceil(labels.length / 2) }, (_, i) => labels.slice(i * 2, i * 2 + 2));
  const widths = columns.map((column) => Math.max(...column.map(textWidth)));
  const cubeStart = baseWidth + 7;
  const textStart = cubeStart + 32;
  const width = textStart + widths.reduce((sum, n) => sum + n + 7, 0);
  const pixels = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) base.copy(pixels, y * width * 4, y * baseWidth * 4, (y + 1) * baseWidth * 4);

  // A two-tone template icon keeps the stack legible in both macOS appearances.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < 28; x++) {
      let alpha = 0;
      for (const dx of [0.25, 0.75]) {
        for (const dy of [0.25, 0.75]) {
          alpha += faces.find((face) => contains(face.vertices, x + dx, y + dy))?.alpha ?? 0;
        }
      }
      pixels[(y * width + cubeStart + x) * 4 + 3] = Math.round(alpha / 4);
    }
  }

  let columnX = textStart;
  for (let i = 0; i < columns.length; i++) {
    const column = columns[i];
    for (let row = 0; row < column.length; row++) {
      const y0 = column.length === 1 ? 10 : 1 + row * 18;
      let x0 = columnX + widths[i] - textWidth(column[row]);
      for (const char of column[row]) {
        const glyph = glyphs[char];
        for (let y = 0; y < glyphHeight; y++) {
          for (let x = 0; x < glyph.width; x++) {
            pixels[((y + y0) * width + x0 + x) * 4 + 3] = glyph.alpha[y * glyph.width + x];
          }
        }
        x0 += glyph.width;
      }
    }
    columnX += widths[i] + 7;
  }
  return { pixels, width, height };
}
