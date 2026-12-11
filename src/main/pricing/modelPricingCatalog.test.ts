import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  historyRowsFromManifestPayload,
  mergeManifestHistory,
  normalizePricingHistoryRow,
  rowsFromManifestPayload,
} from "../../shared/pricingManifest";

type PricingManifest = {
  pricing?: Array<Record<string, unknown>>;
  pricingHistory?: Array<Record<string, unknown>>;
};

const repoRoot = path.resolve(__dirname, "../../..");
const manifestPath = path.join(repoRoot, "docs", "model-pricing.json");

const REQUIRED_MODEL_IDS = [
  "gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.1-terra",
  "claude-fable-5-2", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5",
  "gemini-4-carbon", "gemini-4-argon", "gemini-4-neon", "gemini-4-hydrogen",
  "gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.1-pro-preview",
  "deepseek-flash", "deepseek-v4-pro", "kimi-k3", "kimi-k3.1-pro",
];
const REQUIRED_OPENAI_GPT_5_4_MODEL_IDS = ["gpt-5.4", "gpt-5.4-mini"];

function loadManifest(): PricingManifest {
  return JSON.parse(fs.readFileSync(manifestPath, "utf8")) as PricingManifest;
}

function pricingModelIds(manifest: PricingManifest): string[] {
  return (manifest.pricing ?? [])
    .map((entry) => (typeof entry.modelId === "string" ? entry.modelId.trim() : ""))
    .filter(Boolean);
}

function currentPricingRows(manifest: PricingManifest): Array<Record<string, unknown>> {
  return (manifest.pricing ?? []).filter((entry) => entry.isCurrent !== false);
}

describe("model pricing manifest", () => {
  it("has unique model ids and numeric price fields", () => {
    const manifest = loadManifest();
    const ids = pricingModelIds(manifest);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);

    for (const entry of manifest.pricing ?? []) {
      expect(typeof entry.modelId).toBe("string");
      expect(typeof entry.displayName).toBe("string");
      for (const field of [
        "inputPerMillion",
        "outputPerMillion",
        "cacheReadPerMillion",
        "cacheCreationPerMillion",
      ]) {
        const value = entry[field];
        expect(typeof value, `${String(entry.modelId)}.${field}`).toBe("string");
        expect(Number.isFinite(Number(value)), `${String(entry.modelId)}.${field}`).toBe(true);
      }
    }
  });

  it("includes current officially priced agent models", () => {
    const ids = new Set(currentPricingRows(loadManifest()).map((row) => row.modelId));
    expect(REQUIRED_MODEL_IDS.filter((modelId) => !ids.has(modelId))).toEqual([]);
    expect(ids.has("mimo-v2.5")).toBe(false);
    expect(ids.has("mimo-v2.5-pro")).toBe(false);
    for (const deprecated of ["gpt-5.3-codex", "gpt-5.4-nano", "gemini-2.5-pro", "gemini-2.5-flash"]) {
      expect(ids.has(deprecated)).toBe(false);
    }
  });

  it.each([
    ["gpt-6.2-astra", "8", "40", "0.40", "10"],
    ["gpt-6.2-sol", "2", "10", "0.10", "2.50"],
    ["claude-sonnet-5-5", "2", "10", "0.10", "2.50"],
    ["gemini-4-hydrogen", "1.50", "7.50", "0.075", "0"],
    ["gemini-3.8-flash", "0.75", "3.75", "0.075", "0"],
    ["gemini-3.6-flash", "0.75", "3.75", "0.075", "0"],
    ["gemini-3.5-flash-lite", "0.30", "2.50", "0.03", "0"],
    ["gemini-3.1-pro-preview", "2.00", "12.00", "0.20", "0"],
    ["deepseek-flash", "0.30", "1.20", "0.006", "0"],
  ])("prices %s at the public standard rate", (modelId, input, output, cacheRead, cacheWrite) => {
    expect(currentPricingRows(loadManifest()).find((row) => row.modelId === modelId)).toMatchObject({
      inputPerMillion: input,
      outputPerMillion: output,
      cacheReadPerMillion: cacheRead,
      cacheCreationPerMillion: cacheWrite,
    });
  });

  it("retains the last known prices of models removed from the current table", () => {
    const rows = rowsFromManifestPayload(loadManifest());
    expect(rows.find((row) => row.modelId === "gpt-6-astra")).toMatchObject({
      inputPerMillion: "10",
      outputPerMillion: "50",
      cacheReadPerMillion: "1",
      cacheCreationPerMillion: "12.50",
      isCurrent: false,
    });
    for (const modelId of ["gpt-5.5", "claude-fable-5", "claude-fable-5-1", "claude-opus-4-8", "claude-opus-5"]) {
      expect(rows.find((row) => row.modelId === modelId)?.isCurrent).toBe(false);
    }
  });

  it("covers current OpenAI GPT-5.4 models with standard short-context pricing", () => {
    const rows = currentPricingRows(loadManifest());
    const byModelId = new Map(rows.map((row) => [row.modelId, row]));

    expect(REQUIRED_OPENAI_GPT_5_4_MODEL_IDS.filter((modelId) => !byModelId.has(modelId))).toEqual([]);
    expect(byModelId.get("gpt-5.4")).toMatchObject({
      inputPerMillion: "2.50",
      outputPerMillion: "15",
      cacheReadPerMillion: "0.25",
      cacheCreationPerMillion: "0",
    });
    expect(byModelId.get("gpt-5.4-mini")).toMatchObject({
      inputPerMillion: "0.75",
      outputPerMillion: "4.50",
      cacheReadPerMillion: "0.075",
      cacheCreationPerMillion: "0",
    });

  });

  it("has no duplicate current display names", () => {
    const rows = currentPricingRows(loadManifest());
    const displayNames = rows
      .map((entry) => (typeof entry.displayName === "string" ? entry.displayName.trim() : ""))
      .filter(Boolean);
    expect(new Set(displayNames).size).toBe(displayNames.length);
    expect(displayNames).not.toContain("Claude Opus 4");
  });

  it("has valid pricingHistory rows with unique model/effectiveFrom keys", () => {
    const manifest = loadManifest();
    const pricing = rowsFromManifestPayload(manifest);
    const explicitHistory = historyRowsFromManifestPayload(manifest);
    expect(pricing.length).toBeGreaterThan(0);
    for (const entry of manifest.pricingHistory ?? []) {
      expect(normalizePricingHistoryRow(entry)).not.toBeNull();
    }

    const merged = mergeManifestHistory(pricing, explicitHistory);
    const keys = merged.map((row) => `${row.modelId}\u0000${row.effectiveFrom}`);
    expect(new Set(keys).size).toBe(keys.length);
    const missing = REQUIRED_MODEL_IDS.filter((modelId) =>
      merged.every((row) => row.modelId !== modelId),
    );
    expect(missing).toEqual([]);
  });
});
