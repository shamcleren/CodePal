import { describe, expect, it } from "vitest";
import { cursorQuotaTrayBitmap } from "./quotaTrayImage";

describe("Cursor menu status image", () => {
  const base = Buffer.alloc(38 * 38 * 4);
  it("renders two stacked aligned percentages in a compact monotone image", () => {
    const image = cursorQuotaTrayBitmap(base, ["100%", "64%"])!;
    const hasInk = (y0: number, y1: number) => {
      for (let y = y0; y < y1; y++) {
        for (let x = 80; x < image.width; x++) {
          if (image.pixels[(y * image.width + x) * 4 + 3]) return true;
        }
      }
      return false;
    };
    expect(image.height).toBe(38);
    expect(image.width).toBeLessThan(140);
    expect(hasInk(1, 18)).toBe(true);
    expect(hasInk(19, 36)).toBe(true);
  });

  it("retains the original icon when no Cursor windows are pinned", () => {
    expect(cursorQuotaTrayBitmap(base, [])).toBeNull();
  });
});
