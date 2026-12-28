import { expect, it } from "vitest";
import { type Candidate, decide, type Group, groupPhrases, inOrder, isSkipped, type Member } from "./grouping";

const one = (text: string, median: number | null, more: Partial<Candidate> = {}): Candidate => ({ text, core: null, urls: [], median, ...more });
const urls = (...names: string[]) => names.map((name) => `https://${name}.example/`);
const groups = (...all: Candidate[]) => Object.fromEntries(groupPhrases(all));

it("[H.2] phrases counted together, in other forms, or answered by three of the same addresses are one group under the most searched", () => {
  expect(groups(one("serwis ekspresów", 90, { core: "naprawa ekspresu" }), one("naprawa ekspresu", 40))).toEqual({ "serwis ekspresów": ["serwis ekspresów", "naprawa ekspresu"] });
  expect(groups(one("naprawa ekspresu", 40), one("naprawy ekspresów", 90))).toEqual({ "naprawy ekspresów": ["naprawy ekspresów", "naprawa ekspresu"] });
  expect(groups(one("a", 9, { urls: urls("x", "y", "z", "v") }), one("b", 5, { urls: urls("z", "x", "y") }))).toEqual({ a: ["a", "b"] });
  expect(Object.keys(groups(one("a", 9, { urls: urls("x", "y", "z") }), one("b", 5, { urls: urls("x", "y", "q") })))).toEqual(["a", "b"]);
});

it("[H.2] a phrase joins the main one and never a member, so near meanings make no chain", () => {
  const found = groups(one("a", 9, { urls: urls("1", "2", "3") }), one("b", 8, { urls: urls("1", "2", "3", "4", "5", "6") }), one("c", 7, { urls: urls("4", "5", "6") }));
  expect(found).toEqual({ a: ["a", "b"], c: ["c"] });
});

it("[H.2] the same phrases give the same groups in whatever order they come, also of a very broad topic", () => {
  const all = Array.from({ length: 400 }, (_, i) => one(`fraza numer ${i}`, i % 7 ? i : null, { core: `temat ${i % 40}` }));
  expect(groupPhrases(all.toReversed())).toEqual(groupPhrases(all));
  expect(groupPhrases(all).size).toBe(40);
});

const page = "https://example.com/naprawa";
const at = (rank: number): Member => ({ text: "x", place: { rank, url: page }, shown: null });
const [none, unread]: Member[] = [{ text: "x", place: "none", shown: null }, { text: "x", place: null, shown: null }];
const of = (members: Member[], more: Partial<Group> = {}) => decide({ members, purpose: "advice", audit: null, isShown: null, ...more });

it("[H.3] an own page stands before a new one, whatever told of it", () => {
  for (const rank of [4, 10, 20]) expect(of([none, at(rank)], { isShown: false })).toEqual({ kind: "improve", url: page });
  expect(of([none, none, { ...none, shown: { url: page, impressions: 12 } }])).toEqual({ kind: "improve", url: page });
  expect(of([none, none], { audit: { isAnswered: true, url: page } })).toEqual({ kind: "improve", url: page });
  // The best place names the page, before the one that was shown more often.
  expect(of([{ ...at(9), shown: { url: "https://example.com/inna", impressions: 900 } }, none]).url).toBe(page);
});

it("[H.3] only follow what stands in the first three for every phrase that was read, and all were", () => {
  expect(of([at(1), at(3)]).kind).toBe("follow");
  expect(of([at(1), at(4)]).kind).toBe("improve");
  expect(of([at(1), unread]).kind).toBe("improve");
});

it("[H.3] that there is no page of our own takes two readings; advice becomes an article and a service its page", () => {
  expect(of([none]).kind).toBe("unknown");
  expect(of([unread, none], { isShown: false }).kind).toBe("unknown");
  expect(of([none, none]).kind).toBe("article");
  expect(of([none], { audit: { isAnswered: false } }).kind).toBe("article");
  expect(of([none], { isShown: false, purpose: "offer" }).kind).toBe("offer_page");
  // One stored sign of the opposite, however weak, and nobody says that there is none.
  expect(of([none, none], { isShown: true }).kind).toBe("unknown");
  expect(of([none, { ...none, seen: page }])).toEqual({ kind: "improve", url: page });
});

it("[H.4] a phrase nobody knows the demand of is last and stays, and is not a zero", () => {
  expect(Object.keys(groups(one("nieznana", null), one("zero", 0), one("znana", 10)))).toEqual(["znana", "zero", "nieznana"]);
  const row = (head: string, purpose: "offer" | "advice", median: number | null, difficulty: number | null) => ({ head, purpose, median, difficulty });
  expect(inOrder([row("rada", "advice", 900, 1), row("bez danych", "offer", null, null), row("trudna", "offer", 50, 70), row("łatwa", "offer", 50, 10)]).map(({ head }) => head)).toEqual(["łatwa", "trudna", "bez danych", "rada"]);
});

it("[H.3] a group is skipped with its main phrase or with most of its phrases, not with one of them", () => {
  const skips = (...all: boolean[]) => isSkipped(all.map((isSkipped) => ({ isSkipped })));
  expect([skips(true, false, false), skips(false, true, true), skips(false, true), skips(false, true, false)]).toEqual([true, true, false, false]);
});
