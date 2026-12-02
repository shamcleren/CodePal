const height = 38;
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

const cubeStart = baseWidth + 7;
const cubeWidth = 28;
const width = cubeStart + cubeWidth;

export function cursorQuotaTrayBitmap(base: Buffer) {
  if (base.length !== baseWidth * height * 4) return null;
  const pixels = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) base.copy(pixels, y * width * 4, y * baseWidth * 4, (y + 1) * baseWidth * 4);

  // The template alpha mask adapts to both macOS appearances.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < cubeWidth; x++) {
      let alpha = 0;
      for (const dx of [0.25, 0.75]) {
        for (const dy of [0.25, 0.75]) {
          alpha += faces.find((face) => contains(face.vertices, x + dx, y + dy))?.alpha ?? 0;
        }
      }
      pixels[(y * width + cubeStart + x) * 4 + 3] = Math.round(alpha / 4);
    }
  }

  return { pixels, width, height };
}
