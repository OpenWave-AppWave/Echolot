import { expect, it } from "vitest";
import { addDays } from "@/lib/days";
import { swapOf, type SwapInput } from "./swap";
import type { AiRun, Firm } from "./types";

const TODAY = "2026-11-05";
const now = new Date(`${TODAY}T09:00:00Z`);
const firm = (id: string, more: Partial<Firm> = {}): Firm => ({ id, name: `Firma ${id}`, host: `${id}.example`, alsoHosts: [], listingId: null, since: new Date("2026-08-01"), ...more });
const FIVE = ["a", "b", "c", "d", "e"].map((id) => firm(id));
/** Mondays and Thursdays of the last weeks. */
const DAYS = Array.from({ length: 28 }, (_, i) => addDays(TODAY, -i)).filter((day) => [1, 4].includes(new Date(`${day}T12:00:00Z`).getUTCDay()));
const LISTED = Object.fromEntries(FIVE.map(({ host }, i) => [host!, i + 1]));
const phrases = (tops: Record<string, number>[], days = DAYS) => tops.flatMap((organic, i) => days.map((day) => ({ followedId: `${i}`, phrase: `${i}`, day, rank: 15, problem: null, top: { organic, paid: [] } })));
const swap = (more: Partial<SwapInput>) => swapOf({ firms: FIVE, left: [], refused: [], days: [], runs: [], ofFirms: new Set(["nowy.example"]), never: ["example.com"], today: TODAY, now, ...more });
/** The new one is above us on two phrases, the last of the five on one. */
const TWO = phrases([{ ...LISTED, "nowy.example": 6 }, { "a.example": 1, "b.example": 2, "c.example": 3, "d.example": 4, "nowy.example": 5 }]);

it("[J.1] a firm above us for four weeks on more phrases than the last of the list is proposed with both numbers", () => {
  expect(swap({ days: TWO })).toEqual({ key: "nowy.example", kind: "swap", from: "google", name: "nowy.example", host: "nowy.example", instead: { id: "e", name: "Firma e" }, theirs: { hits: 2, of: 2 }, listed: { name: "Firma e", hits: 1, of: 2 }, before: null });
  // Three weeks are not four, and as many phrases are not more.
  expect(swap({ days: TWO.filter(({ day }) => day > addDays(TODAY, -21)) })).toBeNull();
  expect(swap({ days: phrases([{ ...LISTED, "nowy.example": 6 }]) })).toBeNull();
  // In the first of the four weeks it was not there yet.
  expect(swap({ days: TWO.map((one) => (one.day > addDays(TODAY, -21) ? one : { ...one, top: { organic: LISTED, paid: [] } })) })).toBeNull();
  expect(swap({ days: TWO, firms: FIVE.slice(0, 4) })).toBeNull();
  expect(swap({ days: TWO, firms: [firm("e")] })).toMatchObject({ kind: "add", instead: null, listed: { hits: 1, of: 2 } });
  expect(swap({ days: TWO, firms: [] })).toMatchObject({ kind: "add", instead: null, listed: null });
});

it("[J.1] never a portal, a website of a kind nobody knows, our own, or another website of a listed firm", () => {
  expect(swap({ days: TWO, ofFirms: new Set() })).toBeNull();
  const as = (host: string) => TWO.map((one) => ({ ...one, top: { organic: Object.fromEntries(Object.entries(one.top.organic).map(([key, rank]) => [key === "nowy.example" ? host : key, rank])), paid: [] } }));
  for (const host of ["facebook.com", "example.com", "drugi.example"]) expect(swap({ days: as(host), ofFirms: new Set([host]), firms: FIVE.map((one) => (one.id === "a" ? { ...one, alsoHosts: ["drugi.example"] } : one)) }), host).toBeNull();
});

it("[J.1] not now and a firm that was taken off stay away for 90 days", () => {
  const ago = (days: number) => new Date(now.getTime() - days * 86_400_000);
  for (const [days, isAway] of [[89, true], [91, false]] as const) {
    expect(swap({ days: TWO, refused: [{ key: "nowy.example", at: ago(days).toISOString() }] }) === null, `${days}`).toBe(isAway);
    expect(swap({ days: TWO, left: [{ name: "Nowy", host: "nowy.example", listingId: null, until: ago(days) }] }) === null, `${days}`).toBe(isAway);
  }
});

it("[J.1] in the answers it takes two measurements a month apart, and a name alone asks for its address first", () => {
  const run = (at: string, others: AiRun["others"]): AiRun => ({ at: new Date(at), of: 60, firms: FIVE.map(({ id }, i) => ({ id, hits: 10 - i })), others });
  const named = (hits: number) => [{ name: "Nowy Serwis", host: null, hits }];
  const month = (now: AiRun["others"], then = now, at = "2026-10-05T06:00:00Z") => swap({ runs: [run("2026-11-04T06:00:00Z", now), run(at, then)] });
  expect(month(named(9))).toEqual({ key: "nowyserwis", kind: "address", from: "answers", name: "Nowy Serwis", host: null, instead: null, theirs: { hits: 9, of: 60 }, listed: { name: "Firma e", hits: 6, of: 60 }, before: new Date("2026-10-05T06:00:00Z") });
  expect(month([{ name: "Nowy", host: "nowy.example", hits: 9 }])).toMatchObject({ kind: "swap", key: "nowy.example", instead: { id: "e" } });
  expect(month([{ name: "Ktoś", host: "nieznany.example", hits: 9 }])).toBeNull();
  expect(month(named(6))).toBeNull();
  expect(month(named(9), named(6))).toBeNull();
  expect(month(named(9), named(9), "2026-10-20T06:00:00Z")).toBeNull();
  expect(month([{ name: "firma A", host: null, hits: 9 }])).toBeNull();
});
