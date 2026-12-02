import { describe, expect, it } from "vitest";
import { cursorQuotaTrayBitmap } from "./quotaTrayImage";

describe("Cursor menu status image", () => {
  it("appends a compact provider mark without changing the original icon", () => {
    const base = Buffer.alloc(38 * 38 * 4, 255);
    const image = cursorQuotaTrayBitmap(base)!;
    expect(image.height).toBe(38);
    expect(image.width - 38).toBeLessThanOrEqual(38);
    for (let row = 0; row < image.height; row++) {
      const baseStart = row * 38 * 4;
      const imageStart = row * image.width * 4;
      expect(image.pixels.subarray(imageStart, imageStart + 38 * 4))
        .toEqual(base.subarray(baseStart, baseStart + 38 * 4));
    }
    const centerAlpha = image.pixels[(18 * image.width + 59) * 4 + 3];
    expect(centerAlpha).toBeGreaterThan(0);
  });
});
