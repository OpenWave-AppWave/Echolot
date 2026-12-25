import { describe, expect, it } from "vitest";
import { DONE_ITEMS, type DoneInput, doneListOf } from "./done-list";

const at = new Date("2026-12-01T10:00:00Z");
const today = new Date("2026-12-24T10:00:00Z");
const best: DoneInput = { zero: { at, status: "done" }, today, register: { confirmed: 5, unconfirmed: 0, disagreements: 0 }, probe: { pages: 3, enters: true, opens: true, same: true }, titles: "good", bing: "access", listing: "read", accessibility: 100 };
const row = (given: Partial<DoneInput>, item: (typeof DONE_ITEMS)[number]) => doneListOf({ ...best, ...given }).find((one) => one.item === item)!;

describe("[A.DoD] the definition of done of one site", () => {
  it("has the eleven items and, even at its best, verifies only what the app saw whole", () => {
    const rows = doneListOf(best);
    expect(rows.map(({ item }) => item)).toEqual([...DONE_ITEMS]);
    expect(rows.filter(({ state }) => state === "verified").map(({ item }) => item)).toEqual(["probe", "report"]);
    expect(rows.filter(({ state }) => state === "needs_access").map(({ item }) => item)).toEqual(["consistency_test", "indexing", "listing", "monitoring"]);
  });

  it("says of each item whether it speaks of point zero or of today, with that date", () => {
    for (const one of doneListOf(best)) expect(one.at).toBe(one.asOf === "today" ? today : at);
    expect(row({}, "probe")).toMatchObject({ asOf: "point_zero", values: { pages: 3 } });
    expect(row({}, "register").asOf).toBe("today");
    expect(row({}, "after_deploy")).toMatchObject({ state: "not_verified", note: "after_deploy" });
  });

  it.each([
    ["an unknown part", { probe: { pages: 3, enters: true, opens: true, same: null } }, "probe_unknown"],
    ["a flaw", { probe: { pages: 3, enters: true, opens: true, same: false } }, "probe_flaws"],
    ["no studied page", { probe: { pages: 0, enters: true, opens: true, same: true } }, "probe_unknown"],
    ["nothing asked", { probe: null }, "probe_unknown"],
    ["a partial run", { zero: { at, status: "partial" as const } }, "probe_unknown"],
  ])("never verifies the probe with %s", (_, given, note) => expect(row(given, "probe")).toMatchObject({ state: "not_verified", note }));

  it("never calls the register, Lighthouse or the indexes verified", () => {
    for (const item of ["register", "lighthouse", "indexing", "listing"] as const) expect(row({}, item).state).not.toBe("verified");
    expect(row({ register: null }, "register").note).toBe("register_unread");
    expect(row({ accessibility: null }, "lighthouse").note).toBe("lighthouse_none");
    expect(row({ titles: "wrong" }, "indexing").note).toBe("indexing_old");
    expect(row({ titles: "missing" }, "indexing").note).toBe("indexing_missing");
    expect(row({ titles: "unknown" }, "indexing").note).toBe("indexing_unknown");
    for (const [bing, state, also] of [["access", "needs_access", "bing_access"], ["wrong", "not_verified", "bing_old"], ["good", "not_verified", "bing_ok"], ["unknown", "not_verified", "bing_unknown"]] as const) expect(row({ bing }, "indexing")).toMatchObject({ state, note: "indexing_ok", also });
    for (const listing of ["missing", "map", "uncertain", "unread"] as const) expect(row({ listing }, "listing").note).toBe(`listing_${listing}`);
  });
});
