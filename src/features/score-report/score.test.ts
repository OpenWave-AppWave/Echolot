import { describe, expect, it } from "vitest";
import type { Points, StagePoints } from "./rubric";
import { bottleneckOf, isHeldBack, scoreOf, weightsFor } from "./score";

const stages = (...points: (Points | null)[]): StagePoints[] => points.map((one, i) => ({ stage: (i + 1) as StagePoints["stage"], points: one, verdict: one === null ? null : one === 0 ? "gap" : one === 3 ? "works" : "partial", decided: [], missing: one === null || one === 3 ? [] : [`missing_${i + 1}`], unread: [] }));

describe("[R.12] the score", () => {
  it("equals the sum counted by hand", () => {
    // 2x20 + 1x25 + 3x20 + 2x15 + 1x20 = 175, a third of it is 58.3
    expect(scoreOf(stages(2, 1, 3, 2, 1), "national_service")).toBe(58);
    // For a local firm: 2x20 + 1x30 + 3x20 + 2x10 + 1x20 = 170, a third of it is 56.7
    expect(scoreOf(stages(2, 1, 3, 2, 1), "local_service")).toBe(57);
  });
  it("runs from 0 to 100, and a local firm moves 5 points of weight from stage 4 to stage 2", () => {
    for (const type of ["local_service", "national_service", "ecommerce", "personal_brand"] as const) {
      expect([scoreOf(stages(0, 0, 0, 0, 0), type), scoreOf(stages(3, 3, 3, 3, 3), type)]).toEqual([0, 100]);
      expect(Object.values(weightsFor(type))).toEqual(type === "local_service" ? [20, 30, 20, 10, 20] : [20, 25, 20, 15, 20]);
    }
  });
  it("is rounded once, at the end", () => expect(scoreOf(stages(1, 1, 1, 1, 1), "ecommerce")).toBe(33));
  it("does not exist while one stage has no points", () => expect(scoreOf(stages(3, 3, null, 3, 3), "ecommerce")).toBeNull());
});

describe("[R.11] the bottleneck", () => {
  it("is the lowest stage, and of two equal ones the higher in the funnel", () => {
    expect(bottleneckOf(stages(2, 1, 3, 1, 2))).toEqual({ state: "known", stage: 2, points: 1, isWeakest: false, needsAccess: false, isUnseen: false, holdsLater: false, because: "missing_2" });
  });
  it("does not exist when every stage has its three points", () => expect(bottleneckOf(stages(3, 3, 3, 3, 3))).toEqual({ state: "none" }));
  it("is only the weakest when its own word is works", () => {
    const all = stages(3, 3, 2, 3, 3);
    all[2].verdict = "works";
    expect(bottleneckOf(all)).toMatchObject({ stage: 3, isWeakest: true });
  });
  it("is no flaw when only somebody with access can see what is missing", () => {
    const all = stages(2, 2, 3, 3, 3);
    Object.assign(all[0], { verdict: "needs_access", missing: [], unread: ["bing_current"] });
    expect(bottleneckOf(all)).toMatchObject({ stage: 1, needsAccess: true, because: "bing_current" });
  });
  it("is not known while an unread stage may be lower", () => {
    expect(bottleneckOf(stages(2, 1, null, 3, 3))).toEqual({ state: "unknown", unread: [3] });
    expect(bottleneckOf(stages(null, 0, 3, 3, 3))).toEqual({ state: "unknown", unread: [1] });
    expect(bottleneckOf(stages(null, null, null, null, null))).toMatchObject({ state: "unknown" });
    // Nothing is lower than 0, and everything above it was read.
    expect(bottleneckOf(stages(2, 0, null, 3, 3))).toMatchObject({ state: "known", stage: 2 });
  });
  it("shuts the funnel for stages 4 and 5 with 0 points at stage 1 or 3, and at no other", () => {
    expect(bottleneckOf(stages(0, 1, 2, 2, 2))).toMatchObject({ stage: 1, holdsLater: true });
    expect(bottleneckOf(stages(1, 0, 2, 2, 2))).toMatchObject({ stage: 2, holdsLater: false });
    const shut = stages(1, 1, 0, 2, 2);
    expect([1, 2, 3, 4, 5, null].map((stage) => isHeldBack(stage, shut))).toEqual([false, false, false, true, true, false]);
    expect(isHeldBack(5, stages(1, 0, 1, 0, 0))).toBe(false);
  });
});
