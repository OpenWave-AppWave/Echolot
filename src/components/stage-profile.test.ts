// Synced from design-system/ by design-system/sync.mjs. Do not edit here: change the design system and sync.
import { describe, expect, it } from "vitest";
import { profileRows } from "./stage-profile";

const step = (key: string, points: number | null) => (points === null ? { key, verdict: null } : { key, verdict: "x", score: { points, of: 3 } });

describe("profileRows", () => {
  it("holds up to the step where the chain stops, and nothing leads on from there", () => {
    const rows = profileRows([step("a", 3), step("b", 1), step("c", 3)], "b");
    expect(rows.map(({ stops }) => stops)).toEqual([false, true, false]);
    expect(rows.map(({ leadsOn }) => leadsOn)).toEqual([true, false, false]);
  });
  it("holds to the end without a stop, and the last step leads nowhere", () => {
    expect(profileRows([step("a", 3), step("b", 3)]).map(({ leadsOn }) => leadsOn)).toEqual([true, false]);
    expect(profileRows([step("a", 3), step("b", 3)], "gone").map(({ stops }) => stops)).toEqual([false, false]);
  });
  it("does not say that the chain holds where a step was not read", () => {
    expect(profileRows([step("a", 3), step("b", 3), step("c", null), step("d", 3)]).map(({ leadsOn }) => leadsOn)).toEqual([true, false, false, false]);
  });
  it("draws one part for each point there is to get, one whole without a score and none without a verdict", () => {
    const [some, none, unread, plain] = profileRows([step("a", 2), step("b", 0), step("c", null), { key: "d", verdict: "x" }]);
    expect(some.parts).toEqual([true, true, false]);
    expect(none.parts).toEqual([false, false, false]);
    expect(unread.parts).toBeNull();
    expect(plain.parts).toEqual([true]);
  });
});
