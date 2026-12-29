import { expect, it } from "vitest";
import { dueVerdict, verdictOf } from "./judge";

const nothing = { index: null, firstTen: null, clicks: null, cited: null, visits: null };
const seen = { ...nothing, index: "in" as const, firstTen: { hits: 0, of: 2 }, clicks: 0, cited: { hits: 0, of: 9 }, visits: 0 };

it("[B.8] is due on day 28 and on day 90, each once", () => {
  const from = new Date("2026-01-01T10:00:00Z");
  const on = (day: number) => new Date(from.getTime() + day * 86_400_000);
  const given = (day: 28 | 90) => ({ day, at: "", word: "works" as const, why: null, with: null, figures: nothing });
  expect([27, 28, 60, 90].map((day) => dueVerdict(from, [], on(day)))).toEqual([null, 28, 28, 90]);
  expect(dueVerdict(from, [given(28)], on(60))).toBeNull();
  expect(dueVerdict(from, [given(28)], on(91))).toBe(90);
  expect(dueVerdict(from, [given(90)], on(200))).toBeNull();
});

it("[B.8] says one word, and never takes missing data for a zero", () => {
  expect(verdictOf(28, nothing, null).word).toBe("unknown");
  expect(verdictOf(28, seen, null).word).toBe("too_early");
  expect(verdictOf(90, seen, null)).toMatchObject({ word: "improve", why: "not_seen" });
  expect(verdictOf(28, { ...seen, index: "out" }, "/inna")).toMatchObject({ word: "improve", why: "not_indexed" });
  expect(verdictOf(28, seen, "/inna")).toMatchObject({ word: "join", with: "/inna" });
  for (const more of [{ clicks: 3 }, { visits: 1 }, { cited: { hits: 1, of: 9 } }, { firstTen: { hits: 1, of: 2 } }]) expect(verdictOf(90, { ...seen, ...more }, "/inna").word).toBe("works");
});
