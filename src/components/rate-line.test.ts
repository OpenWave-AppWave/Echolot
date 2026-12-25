// Synced from design-system/ by design-system/sync.mjs. Do not edit here: change the design system and sync.
import { describe, expect, it } from "vitest";
import { axisTicks, labelled, runsOf, spread, stopsOf, timeAxis } from "./rate-line";

const day = (date: string) => Date.parse(date) / 86_400_000;

describe("timeAxis", () => {
  it("places days by their real distance, whatever their order", () => {
    const { at } = timeAxis(["2026-12-11", "2026-12-01", "2026-12-03"]);
    expect(["2026-12-01", "2026-12-03", "2026-12-11"].map((d) => at(day(d)))).toEqual([0, 20, 100]);
  });
  it("puts a single day in the middle", () => {
    expect(timeAxis(["2026-12-01"]).at(day("2026-12-01"))).toBe(50);
  });
});

describe("axisTicks", () => {
  it("marks each day of 31, then weeks from the first day", () => {
    expect(axisTicks(day("2026-12-01"), day("2026-12-31"))).toHaveLength(31);
    expect(axisTicks(day("2026-12-01"), day("2027-01-01"))).toEqual(["2026-12-01", "2026-12-08", "2026-12-15", "2026-12-22", "2026-12-29"].map(day));
    expect(axisTicks(day("2026-12-01"), day("2026-12-01"))).toEqual([day("2026-12-01")]);
  });
  it("marks the first of each month past half a year, over the turn of a year", () => {
    expect(axisTicks(day("2026-08-01"), day("2027-02-28"))).toEqual(["2026-08-01", "2026-09-01", "2026-10-01", "2026-11-01", "2026-12-01", "2027-01-01", "2027-02-01"].map(day));
    expect(axisTicks(day("2026-08-15"), day("2027-02-28"))[0]).toBe(day("2026-09-01"));
  });
});

describe("runsOf", () => {
  it("cuts the line at a missing result and keeps zero as a result", () => {
    const runs = runsOf([null, 3, 0, null, null, 5, null].map((value) => ({ value })));
    expect(runs.map((run) => run.map(({ value }) => value))).toEqual([[3, 0], [5]]);
  });
  it("has nothing to draw without a result", () => {
    expect(runsOf([{ value: null }])).toEqual([]);
  });
});

describe("stopsOf", () => {
  it("joins measurements and events of one day and sorts the days", () => {
    const stops = stopsOf([{ date: "2026-12-20", value: 2 }, { date: "2026-12-01", value: 1 }], [{ date: "2026-12-20", value: 5 }], [{ date: "2026-12-10", label: "a" }, { date: "2026-12-20", label: "b" }, { date: "2026-12-20", label: "c" }]);
    expect(stops.map(({ date, first, second, events }) => [date, first?.value, second?.value, events])).toEqual([
      ["2026-12-01", 1, undefined, []],
      ["2026-12-10", undefined, undefined, ["a"]],
      ["2026-12-20", 2, 5, ["b", "c"]],
    ]);
  });
});

describe("labelled", () => {
  it("always names the last and the first day, and others only where they fit", () => {
    expect(labelled([0, 5, 50, 95, 100], 20)).toEqual([0, 2, 4]);
  });
  it("gives up the first when it stands under the last", () => {
    expect(labelled([90, 100], 20)).toEqual([1]);
    expect(labelled([50], 20)).toEqual([0]);
  });
});

describe("spread", () => {
  it("leaves labels that do not touch at their lines", () => {
    expect(spread([{ at: 100, size: 16 }, { at: 40, size: 16 }], 188)).toEqual([92, 32]);
  });
  it("moves labels apart and keeps them inside", () => {
    expect(spread([{ at: 100, size: 16 }, { at: 100, size: 32 }], 188)).toEqual([92, 108]);
    expect(spread([{ at: 188, size: 16 }, { at: 186, size: 16 }, { at: 0, size: 16 }], 188)).toEqual([172, 156, 0]);
  });
});
