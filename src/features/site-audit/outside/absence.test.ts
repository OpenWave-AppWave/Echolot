import { describe, expect, it } from "vitest";
import { denies } from "./absence";
import type { Part, Results } from "./material";

const rows = (count: number) => Array.from({ length: count }, (_, i) => ({ rank: i + 1, url: `https://firma${i}.example/`, host: `firma${i}.example`, title: null, text: null }));
const got = (count: number | null, total: number | null, more: object = {}): Part<Results> => ({ facts: { total, organic: count === null ? null : rows(count), overview: false, sources: [], maps: [], panel: [], questions: [] }, isEmpty: false, problem: null, rawId: "raw", at: new Date(), ...more });

describe("[U.1] an answer says that something is not there only when it was read", () => {
  it("denies with half of what was asked, or with all that Google holds", () => {
    expect(denies(got(5, 1000), 10)).toBe(true);
    expect(denies(got(3, 3), 10)).toBe(true);
    expect(denies(got(15, null), 30)).toBe(true);
  });
  it("says nothing when it is missing, empty, without ordinary results, broken off or short", () => {
    for (const one of [null, got(0, 0), got(0, 500), got(null, 10), got(9, 100, { isPartial: true }), got(4, 1000), got(4, null), got(4, 0)]) expect(denies(one, 10)).toBe(false);
  });
});
