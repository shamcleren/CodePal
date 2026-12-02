import { describe, expect, it } from "vitest";
import { quotaTrayBitmap } from "./quotaTrayImage";

describe("quota menu image", () => {
  it("stacks two readings in the width of the wider number instead of expanding the tray", () => {
    const single = quotaTrayBitmap([{ provider: "antigravity", columns: [{ top: "100%" }] }])!;
    const stacked = quotaTrayBitmap([{ provider: "antigravity", columns: [{ top: "100%", bottom: "61%" }] }])!;
    expect(stacked.height).toBe(single.height);
    expect(stacked.width).toBe(single.width);
    const rowInk = (y: number) => stacked.pixels.subarray(y * stacked.width * 4, (y + 1) * stacked.width * 4)
      .some((alpha, index) => index >= 33 * 4 && alpha !== 0);
    expect(Array.from({ length: 18 }, (_, y) => y).some(rowInk)).toBe(true);
    expect(Array.from({ length: 19 }, (_, y) => y + 19).some(rowInk)).toBe(true);
  });

  it("preserves distinct provider marks when the values match", () => {
    const make = (provider: "codex" | "cursor" | "antigravity") =>
      quotaTrayBitmap([{ provider, columns: [{ center: "61%" }] }])!.pixels.toString("base64");
    expect(new Set([make("codex"), make("cursor"), make("antigravity")]).size).toBe(3);
  });
});
