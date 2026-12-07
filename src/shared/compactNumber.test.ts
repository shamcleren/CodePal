import { describe, expect, it } from "vitest";
import { formatCompactCount } from "./compactNumber";

describe("formatCompactCount", () => {
  it("uses 千 / 万 / 亿 units for Chinese", () => {
    expect(formatCompactCount(999, "zh-CN")).toBe("999");
    expect(formatCompactCount(4_356, "zh-CN")).toBe("4.4千");
    expect(formatCompactCount(9_999, "zh-CN")).toBe("1万");
    expect(formatCompactCount(170_000, "zh-CN")).toBe("17万");
    expect(formatCompactCount(1_234_567, "zh-CN")).toBe("123万");
    expect(formatCompactCount(160_000_000, "zh-CN")).toBe("1.6亿");
    expect(formatCompactCount(4_356_000_000, "zh-CN")).toBe("43.6亿");
    expect(formatCompactCount(2_500_000_000_000, "zh-CN")).toBe("2.5万亿");
  });

  it("uses K / M / B units for English", () => {
    expect(formatCompactCount(999, "en")).toBe("999");
    expect(formatCompactCount(4_356, "en")).toBe("4.4K");
    expect(formatCompactCount(170_000, "en")).toBe("170K");
    expect(formatCompactCount(999_960, "en")).toBe("1M");
    expect(formatCompactCount(1_600_000, "en")).toBe("1.6M");
    expect(formatCompactCount(4_356_000_000, "en")).toBe("4.4B");
    expect(formatCompactCount(-2_000, "en")).toBe("-2K");
  });

  it("honors an explicit fraction-digit limit", () => {
    expect(formatCompactCount(4_356, "en", { maximumFractionDigits: 0 })).toBe("4K");
    expect(formatCompactCount(43_560, "zh-CN", { maximumFractionDigits: 2 })).toBe("4.36万");
  });
});
