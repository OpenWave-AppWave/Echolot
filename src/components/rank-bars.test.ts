// Synced from design-system/ by design-system/sync.mjs. Do not edit here: change the design system and sync.
import { describe, expect, it } from "vitest";
import { rankRows } from "./rank-bars";

describe("rankRows", () => {
  it("puts the greatest first and leaves equal ones as they came", () => {
    expect(rankRows([{ id: "a", count: 2 }, { id: "b", count: 8 }, { id: "c", count: 2 }]).map(({ id }) => id)).toEqual(["b", "a", "c"]);
  });
  it("draws each to the scale of the greatest", () => {
    expect(rankRows([{ count: 8 }, { count: 2 }, { count: 0 }]).map(({ share }) => share)).toEqual([1, 0.25, 0]);
  });
  it("draws nothing when nothing was counted", () => {
    expect(rankRows([{ count: 0 }]).map(({ share }) => share)).toEqual([0]);
    expect(rankRows([])).toEqual([]);
  });
});
