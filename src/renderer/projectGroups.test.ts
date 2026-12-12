import { describe, expect, it } from "vitest";
import { sessionRecordToRow } from "./sessionRows";
import { groupSessionsByProject, moveProjectKey, orderProjectGroups } from "./projectGroups";

describe("projectGroups", () => {
  it("groups equivalent paths and disambiguates projects with the same directory name", () => {
    const paths = ["/work/web/app/", "/work/web/app", "/test/web/app", "/work/dashboard"];
    const rows = paths.map((projectPath, index) => sessionRecordToRow({
      id: String(index), tool: "codex", status: "running", projectPath, updatedAt: 1000,
    }));
    const groups = groupSessionsByProject(rows, "Unknown");
    expect(groups.map(({ name }) => name)).toEqual(["work/web/app", "test/web/app", "dashboard"]);
    expect(groups[0].sessions).toEqual(rows.slice(0, 2));
  });

  it("moves a project key before another project key", () => {
    expect(moveProjectKey(["CodePal", "gateway", "unknown"], "unknown", "CodePal")).toEqual([
      "unknown",
      "CodePal",
      "gateway",
    ]);
  });

  it("moves a project key after another project key", () => {
    expect(moveProjectKey(["CodePal", "gateway", "unknown"], "CodePal", "unknown", "after")).toEqual([
      "gateway",
      "unknown",
      "CodePal",
    ]);
  });

  it("keeps order stable for missing or identical drag targets", () => {
    const order = ["CodePal", "gateway", "unknown"];

    expect(moveProjectKey(order, "missing", "CodePal")).toEqual(order);
    expect(moveProjectKey(order, "CodePal", "missing")).toEqual(order);
    expect(moveProjectKey(order, "CodePal", "CodePal")).toEqual(order);
  });

  it("orders known groups first and appends new groups in incoming order", () => {
    expect(orderProjectGroups([
      { key: "CodePal" },
      { key: "gateway" },
      { key: "new" },
    ], ["gateway", "missing", "CodePal"])).toEqual([
      { key: "gateway" },
      { key: "CodePal" },
      { key: "new" },
    ]);
  });

});
