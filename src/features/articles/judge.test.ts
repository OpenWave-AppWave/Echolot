import { expect, it } from "vitest";
import { dueVerdict, verdictOf } from "./judge";

const nothing = { index: null, firstTen: null, clicks: null, cited: null, visits: null };
const seen = { ...nothing, index: "in" as const, firstTen: { hits: 0, of: 2 }, clicks: { count: 0, days: 26 }, cited: { hits: 0, of: 9 }, visits: { count: 0, days: 28 } };

it("[B.8] is due on day 28 and on day 90, each once", () => {
  const from = new Date("2026-01-01T10:00:00Z");
  const on = (day: number) => new Date(from.getTime() + day * 86_400_000);
  const given = (day: 28 | 90) => ({ day, at: on(day).toISOString(), word: "works" as const, why: null, with: null, figures: nothing });
  expect([27, 28, 60, 90].map((day) => dueVerdict(from, [], on(day)))).toEqual([null, 28, 28, 90]);
  expect(dueVerdict(from, [given(28)], on(60))).toBeNull();
  expect(dueVerdict(from, [given(28)], on(91))).toBe(90);
  expect(dueVerdict(from, [given(90)], on(200))).toBeNull();
  // A corrected text is judged anew, and what was said of the old one stays.
  expect(dueVerdict(on(100), [given(28), given(90)], on(129))).toBe(28);
});

it("[B.8] says one word, and never takes missing data for a zero", () => {
  expect(verdictOf(28, nothing, null, "found").word).toBe("unknown");
  expect(verdictOf(28, seen, null, "found").word).toBe("too_early");
  expect(verdictOf(90, seen, null, "found")).toMatchObject({ word: "improve", why: "not_seen" });
  expect(verdictOf(28, { ...seen, index: "out" }, "/inna", "found")).toMatchObject({ word: "improve", why: "not_indexed" });
  expect(verdictOf(28, seen, "/inna", "found")).toMatchObject({ word: "join", with: "/inna" });
  for (const more of [{ clicks: { count: 3, days: 26 } }, { visits: { count: 1, days: 28 } }, { cited: { hits: 1, of: 9 } }, { firstTen: { hits: 1, of: 2 } }]) expect(verdictOf(90, { ...seen, ...more }, "/inna", "found").word).toBe("works");
});

it("[B.8] that nobody uses it is said only when something was read, and a page that is gone comes first", () => {
  expect(verdictOf(90, { ...nothing, index: "in" }, null, "found").word).toBe("unknown");
  expect(verdictOf(90, { ...nothing, clicks: { count: 0, days: 28 } }, null, "found")).toMatchObject({ word: "improve", why: "not_seen" });
  for (const outcome of ["missing", "elsewhere"] as const) expect(verdictOf(28, { ...seen, clicks: { count: 3, days: 28 } }, null, outcome)).toMatchObject({ word: "improve", why: "gone" });
  expect(verdictOf(28, seen, null, "unread").word).toBe("too_early");
});
