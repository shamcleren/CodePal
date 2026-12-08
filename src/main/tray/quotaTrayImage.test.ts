import { describe, expect, it } from "vitest";
import { quotaTrayBitmap } from "./quotaTrayImage";

describe("quota menu image", () => {
  it("stacks two readings without widening the item versus one large reading", () => {
    const single = quotaTrayBitmap([{ provider: "antigravity", columns: [{ top: "100%" }] }])!;
    const stacked = quotaTrayBitmap([{ provider: "antigravity", columns: [{ top: "100%", bottom: "61%" }] }])!;
    expect(stacked.height).toBe(single.height);
    expect(stacked.width).toBeLessThan(single.width);
    const rowInk = (y: number) => stacked.pixels.subarray(y * stacked.width * 4, (y + 1) * stacked.width * 4)
      .some((alpha, index) => index >= 39 * 4 && alpha !== 0);
    expect(Array.from({ length: 23 }, (_, y) => y).some(rowInk)).toBe(true);
    expect(Array.from({ length: 23 }, (_, y) => y + 23).some(rowInk)).toBe(true);
  });

  it("centers a single displayed value regardless of whether it is the short or long window", () => {
    const short = quotaTrayBitmap([{ provider: "codex", columns: [{ top: "61%" }] }])!;
    const long = quotaTrayBitmap([{ provider: "codex", columns: [{ bottom: "61%" }] }])!;
    const center = quotaTrayBitmap([{ provider: "codex", columns: [{ center: "61%" }] }])!;
    expect(short.pixels.equals(center.pixels)).toBe(true);
    expect(long.pixels.equals(center.pixels)).toBe(true);
  });

  it("preserves distinct provider marks when the values match", () => {
    const make = (provider: "codex" | "cursor" | "antigravity" | "claude") =>
      quotaTrayBitmap([{ provider, columns: [{ center: "61%" }] }])!.pixels.toString("base64");
    expect(new Set([make("codex"), make("cursor"), make("antigravity"), make("claude")]).size).toBe(4);
  });
});
