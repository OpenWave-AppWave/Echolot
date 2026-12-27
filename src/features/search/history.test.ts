import { describe, expect, it } from "vitest";
import { addDays } from "@/lib/days";
import { beforeZero, byPlace, courseOf, firstReadings, headlineOf, leftFirstTen, mediansOf, movedOf, placeOf, type Read, rivalsOf, shortMaps, valueOn, verdictOf } from "./history";

const FIRST = "2026-12-01";
const dec = (day: number) => addDays(FIRST, day - 1);
const GAP = "gap";
/** Read and found in none of 20 places; a text is how many places there were. */
const OUT = null;
type Cell = number | typeof GAP | typeof OUT | `${number}`;
/** One cell a day from December 1; a day that was not read is left out, as the view does. */
const days = (cells: Cell[], from = 1): Read[] => cells.flatMap((cell, i) => (cell === GAP ? [] : [{ day: dec(from + i), rank: typeof cell === "number" ? cell : null, depth: typeof cell === "string" ? Number(cell) : 20 }]));
const same = (cell: Cell, times: number) => Array.from({ length: times }, () => cell);

// Fourteen recorded days of three phrases; point zero is measured on December 8 and nothing is read on December 12.
//                 1   2   3   4    5    6    7    8  9  10 11 12   13 14
const A = days([   5,  5,  6,  4,   5,   12,  5,   5, 1, 5, 6, GAP, 5, 4]);
const B = days([   12, 11, 14, OUT, 13,  12,  15,  9, 8, 9, 7, GAP, 8, 9]);
const C = days([   2,  3,  3,  2,   GAP, GAP, GAP, 3, 3, 4, 3, GAP, 2, 3]);
const ZERO = dec(8);
const at = (read: Read[], day: string) => {
  const until = read.filter((one) => one.day <= day);
  const [value, baseline] = [valueOn(until, day), beforeZero(until, ZERO)];
  return { value, baseline, verdict: value && baseline && verdictOf(mediansOf(until), baseline) };
};

describe("[G.3] fourteen recorded days give what was computed by hand", () => {
  it("the value is the median of the seven newest readings, and point zero of the last seven before it", () => {
    // A: 1 4 5 5 5 5 6. B: 7 8 8 9 9 9 15. C, with December 4 for the missing one: 2 2 3 3 3 3 4.
    expect([A, B, C].map((read) => at(read, dec(14)).value)).toEqual(["4-10", "4-10", "1-3"]);
    // A: 4 5 5 5 5 6 12. B: 11 12 12 13 14 15 and one absent. C: four readings, without the oldest 2 3 3.
    expect([A, B, C].map((read) => at(read, dec(14)).baseline)).toEqual([
      { kind: "zero", place: "4-10", days: 7, from: dec(1), to: dec(7) },
      { kind: "zero", place: "11-20", days: 7, from: dec(1), to: dec(7) },
      { kind: "zero", place: "1-3", days: 3, from: dec(2), to: dec(4) },
    ]);
  });

  it("the headline counts the first ten now and at point zero, and a phrase without enough readings is in neither", () => {
    const rows = [A, B, C].map((read) => at(read, dec(14)));
    expect(headlineOf(rows, true)).toEqual({ hits: 3, of: 3, few: 0, before: { hits: 2, first: 0 }, up: 0, down: 0, wavering: { up: 0, down: 0 } });
    // Seven values below the reference that are not one range are said, not called "no change".
    expect(headlineOf([{ value: "beyond", baseline: rows[0].baseline, verdict: { state: "moving", side: "down" } }], true)).toMatchObject({ down: 0, wavering: { up: 0, down: 1 } });
    const few = at(days([1, 1, 1], 5), dec(14));
    expect(few.value).toBeNull();
    expect(headlineOf([...rows, few], true)).toMatchObject({ hits: 3, of: 3, few: 1, before: { hits: 2 } });
    // Before point zero there is only the present.
    expect(headlineOf([{ value: "1-3", baseline: null, verdict: null }], false)).toMatchObject({ hits: 1, of: 1, before: null });
    expect(headlineOf([], true)).toMatchObject({ of: 0, before: null });
  });

  it("a jump of one day changes nothing, and a day without a reading is a gap in the chart", () => {
    // A stood first on December 9.
    expect(at(A, dec(9))).toMatchObject({ value: "4-10", verdict: { state: "same" } });
    expect(courseOf([A, B, C], dec(1), dec(14)).map(({ day, hits, of, isRead }) => [Number(day.slice(-2)), hits, of, isRead])).toEqual([
      [7, 1, 2, true], [8, 1, 2, true], [9, 1, 2, true], [10, 2, 3, true], [11, 3, 3, true], [12, 3, 3, false], [13, 3, 3, true], [14, 3, 3, true],
    ]);
  });

  it("a change counts after values of seven days in another range, not before", () => {
    // The value of B is in the first ten from December 11, so the 17th is the seventh day of it.
    const longer = [...B, ...days([8, 8, 8, 8], 15)];
    expect(at(longer, dec(14)).verdict).toEqual({ state: "same" });
    expect(at(longer, dec(16)).verdict).toEqual({ state: "same" });
    const lasting = at(longer, dec(17));
    expect(lasting.verdict).toEqual({ state: "changed", side: "up" });
    expect(headlineOf([lasting], true)).toMatchObject({ up: 1, down: 0 });
  });
});

describe("[G.3] the value of a phrase", () => {
  it("needs seven readings within 28 days", () => {
    expect(valueOn(days(same(5, 6)), dec(6))).toBeNull();
    expect(valueOn(days(same(5, 7)), dec(7))).toBe("4-10");
    // Three weeks without readings: the old ones leave one by one, and the value goes with them.
    expect(valueOn(days(same(5, 7)), dec(28))).toBe("4-10");
    expect(valueOn(days(same(5, 7)), dec(29))).toBeNull();
    expect(mediansOf(days([...same(5, 7), ...same(GAP, 22), 5])).at(-1)).toEqual({ day: dec(30), place: null });
  });

  it("a website that is in none of the places stands behind every place", () => {
    expect(placeOf(days([OUT, OUT, 3]))).toBe("beyond");
    expect(placeOf(days([OUT, 4, 3]))).toBe("4-10");
    // All that Google had were six places.
    expect(placeOf(days(["6"]))).toBe("beyond");
  });

  it("results that ended at place 14 prove only that it is not in the first ten", () => {
    expect(placeOf(days(["14", "14", 5]))).toBe("past10");
    expect(placeOf(days(["14", OUT, OUT]))).toBe("beyond");
    expect(placeOf(days(["14", 12, 5]))).toBe("11-20");
    expect(placeOf(days(["14", 5, 5]))).toBe("4-10");
    expect(["beyond", "past10", "1-3", "11-20", "4-10"].sort((a, b) => byPlace(a as never, b as never))).toEqual(["1-3", "4-10", "11-20", "past10", "beyond"]);
  });
});

describe("[G.3] what a phrase is held against", () => {
  it("of an even number of days the oldest is left out, and the number used is said", () => {
    expect(beforeZero(days([8, 10, 11, 14]), dec(5))).toMatchObject({ place: "11-20", days: 3, from: dec(2) });
    expect(beforeZero(days([14, 8, 9, OUT]), dec(5))).toMatchObject({ place: "4-10", days: 3 });
    expect(beforeZero(days([8, 10, 11]), dec(4))).toMatchObject({ place: "4-10", days: 3 });
  });

  it("only the seven newest readings of the 28 days before point zero count, and one or two are too few", () => {
    expect(beforeZero(days([1, ...same(15, 7), 1]), dec(9))).toMatchObject({ place: "11-20", days: 7, from: dec(2), to: dec(8) });
    expect(beforeZero(days([5, 5]), dec(3))).toBeNull();
    // The oldest of three is 28 days before point zero, then 29.
    const three = days([5, GAP, 5, 5]);
    expect(beforeZero(three, dec(29))).toMatchObject({ days: 3, from: dec(1) });
    expect(beforeZero(three, dec(30))).toBeNull();
  });

  it("[E.3] without them the first seven readings are, whatever comes after", () => {
    expect(firstReadings([], [])).toBeNull();
    expect(firstReadings(days(same(5, 6)), [])).toBeNull();
    expect(firstReadings(days([5, GAP, 5, 5, 5, 5, 5, 12, 1, 1, 1]), [])).toEqual({ kind: "first", place: "4-10", days: 7, from: dec(1), to: dec(8) });
  });

  it("[E.3] a change of the website ends the collecting, one before the first reading does not", () => {
    expect(firstReadings(days([5, 5, 5, 1, 1, 1, 1], 2), [dec(5)])).toMatchObject({ days: 3, place: "4-10", to: dec(4) });
    expect(firstReadings(days([5, 5, 5, 5], 2), [dec(6)])).toMatchObject({ days: 3, from: dec(3) });
    expect(firstReadings(days([5, 5, 5], 2), [dec(1), dec(2)])).toBeNull();
    // One day proves nothing: with too few readings before the change, the collecting starts again after it.
    expect(firstReadings(days([OUT, 8, 8, 8, 8, 8, 8, 8]), [dec(2)])).toEqual({ kind: "first", place: "4-10", days: 7, from: dec(2), to: dec(8) });
    expect(firstReadings(days([OUT, 8, 8]), [dec(2)])).toBeNull();
    expect(firstReadings(days(same(5, 8)), [dec(12)])).toMatchObject({ days: 7 });
  });
});

describe("[G.3] whether it changed", () => {
  const since = (cells: Cell[], before: Cell = 5) => {
    const read = days([...same(before, 7), ...cells]);
    return verdictOf(mediansOf(read), beforeZero(read, dec(8))!);
  };
  it("lower for good, or lower and still moving between ranges, which is never no change", () => {
    expect(since(same(15, 10))).toEqual({ state: "changed", side: "down" });
    expect(since(same(15, 9))).toEqual({ state: "same" });
    // Three values in 11-20, then four beyond: all below, in two ranges.
    expect(since([...same(15, 6), ...same(OUT, 4)])).toEqual({ state: "moving", side: "down" });
    expect(since([...same(8, 5), ...same(2, 5)], OUT)).toEqual({ state: "moving", side: "up" });
  });
  it("one value on the other side, or one that cannot be computed, breaks the seven", () => {
    expect(since([...same(15, 5), ...same(5, 4), ...same(15, 5)])).toEqual({ state: "same" });
    expect(since([...same(15, 7), ...same(GAP, 22), ...same(15, 3)])).toEqual({ state: "same" });
  });
  it("results that end early prove leaving the first ten, and no move behind it", () => {
    expect(since(same("14", 10))).toEqual({ state: "changed", side: "down" });
    expect(since(same("14", 10), 15)).toEqual({ state: "same" });
    expect(since(same("14", 10), OUT)).toEqual({ state: "same" });
  });
});

describe("[G.3] the alert of a phrase that left the first ten", () => {
  const left = (cells: Cell[]) => leftFirstTen(mediansOf(days(cells)));
  it("after seven values in it come seven out of it, whatever point zero was", () => {
    // Seven values need thirteen readings. The fourth 15 moves the median: December 17, and seven values end on the 23rd.
    expect(left([...same(5, 13), ...same(15, 10)])).toBe(dec(17));
    expect(left([...same(5, 13), ...same(15, 9)])).toBeNull();
    expect(left([...same(5, 13), ...same("14", 5), ...same(OUT, 5)])).toBe(dec(17));
  });
  it("not after a short visit, not once it is back, and not over days without a value", () => {
    expect(left([...same(5, 9), ...same(15, 14)])).toBeNull();
    expect(left([...same(5, 13), ...same(15, 10), ...same(5, 4)])).toBeNull();
    expect(left([...same(5, 13), ...same(15, 5), ...same(GAP, 27), ...same(15, 7)])).toBeNull();
  });
});

describe("[G.2] [G.3] read on Monday and Thursday only", () => {
  // December 3, 2026 is a Thursday.
  const twice = (cells: Cell[]) => cells.flatMap((cell, i) => days([cell], 3 + Math.floor(i / 2) * 7 + (i % 2) * 4));
  it("the seventh reading gives the value, after three weeks", () => {
    const read = twice(same(5, 7));
    expect(read.at(-1)!.day).toBe(dec(24));
    expect(mediansOf(read).map(({ place }) => place)).toEqual([...same(OUT, 6), "4-10"]);
    // One planned reading that failed leaves the value, two do not.
    expect(valueOn(twice([5, 5, GAP, 5, 5, 5, 5, 5]), dec(28))).toBe("4-10");
    expect(valueOn(twice([5, 5, GAP, GAP, 5, 5, 5, 5, 5]), dec(31))).toBeNull();
  });
  it("point zero takes the last readings before it, and three values over seven days are a change, two are none", () => {
    // Point zero on the 25th; from the fourth 15 the median is there: January 7, 11 and 14, seven days.
    const read = twice([...same(5, 7), ...same(15, 6)]);
    const zero = beforeZero(read, dec(25))!;
    expect(zero).toEqual({ kind: "zero", place: "4-10", days: 7, from: dec(3), to: dec(24) });
    const until = (count: number) => verdictOf(mediansOf(read.slice(0, count)), zero);
    expect([until(12), until(13)]).toEqual([{ state: "same" }, { state: "changed", side: "down" }]);
  });
  it("[G.3] a phrase left the first ten after it stood there for three values and is out for three", () => {
    const left = (inside: number, outside: number) => leftFirstTen(mediansOf(twice([...same(5, inside), ...same(15, outside)])));
    // The first value comes with the seventh reading and holds until the third reading outside.
    expect(left(9, 6)).toBe(twice(same(5, 13)).at(-1)!.day);
    expect(left(9, 5)).toBeNull();
  });
});

describe("[G.4] two of our pages for one phrase", () => {
  const [X, Y, Z] = ["https://example.pl/oferta", "https://example.pl/blog", "https://example.pl/cennik"];
  const seen = (pages: (string | string[] | null)[]) => rivalsOf(pages.map((one, i) => ({ day: dec(i + 1), url: one && [one].flat()[0], otherUrls: one ? [one].flat().slice(1) : null })), dec(pages.length));
  it("compete when Google goes from one to the other and back", () => {
    expect(seen([X, X, Y, X])).toEqual({ pages: [X, Y], how: "returned", days: 4 });
    expect(seen([X, null, Y, `${X}?utm_source=google`])).toMatchObject({ how: "returned" });
    // One took over from the other for good, or three stood there in turn.
    expect(seen([X, X, Y, Y])).toBeNull();
    expect(seen([X, Y, Z])).toBeNull();
    expect(seen([])).toBeNull();
  });
  it("compete when both stand in one result on two days", () => {
    expect(seen([[X, Y], Y, [Y, X]])).toMatchObject({ how: "together", days: 2 });
    expect(seen([[X, Y], X, X])).toBeNull();
  });
  it("only within two weeks", () => {
    expect(seen([Y, X, ...Array.from({ length: 13 }, () => X)])).toBeNull();
    expect(seen([X, Y, ...Array.from({ length: 13 }, () => X)])).toBeNull();
  });
});

it("[G.5] the days a short map did not hold the firm are counted, of the last two weeks only", () => {
  const day = (n: number, problem: string | null, surface = "maps") => ({ day: dec(n), surface, problem });
  expect(shortMaps([day(1, "cut_short"), day(2, "cut_short"), day(9, null), day(10, "partial"), day(12, "cut_short"), day(13, "cut_short", "google"), day(15, "cut_short")], dec(15))).toBe(3);
});

it("the headline is better or worse only when its count changed and phrases moved that way for good", () => {
  const head = (hits: number, before: number, up: number, down: number) => movedOf({ hits, of: 10, few: 0, before: { hits: before, first: 0 }, up, down, wavering: { up: 1, down: 1 } });
  expect(head(6, 4, 2, 0)).toEqual({ then: { hits: 4, of: 10 }, now: { hits: 6, of: 10 }, noise: null, side: "better" });
  expect([head(3, 4, 0, 1), head(6, 4, 0, 0), head(4, 4, 1, 0)].map((one) => one?.side)).toEqual(["worse", "same", "same"]);
  expect(movedOf({ hits: 1, of: 1, few: 0, before: null, up: 0, down: 0, wavering: { up: 0, down: 0 } })).toBeNull();
});
