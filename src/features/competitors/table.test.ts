import { expect, it } from "vitest";
import { addDays } from "@/lib/days";
import { type Day, type Held, tableFrom, type TableInput } from "./table";
import type { AiByFirm, Counted, Firm } from "./types";

const ZERO = "2026-09-07";
const TODAY = "2026-11-05";
const zeroAt = new Date(`${ZERO}T06:00:00Z`);
const now = new Date(`${TODAY}T06:00:00Z`);
const firm = (id: string, more: Partial<Firm> = {}): Firm => ({ id, name: id, host: `${id}.example`, alsoHosts: [], listingId: "1", since: zeroAt, ...more });
const links = (count: number, at: Date, isWhole = true): Counted => ({ count, at, isWhole });
const votes = (reviews: number, at: Date, id = "1") => ({ id, reviews, rating: 4.6, at });
const NONE: Held = { listing: { now: null, then: null, why: "no_listing" }, clean: { now: null, then: null, why: "no_access" } };
const ours = { name: "Serwis Kowalski", host: "example.com", ...NONE };
/** Mondays and Thursdays between two days: 2026-09-07 is a Monday. */
const readOn = (from: string, to: string) => Array.from({ length: 100 }, (_, i) => addDays(ZERO, i)).filter((day) => day >= from && day <= to && [1, 4].includes(new Date(`${day}T12:00:00Z`).getUTCDay()));
const phrase = (name: string, organic: Record<string, number>, rank: number | null, { from = ZERO, to = TODAY } = {}): Day[] => readOn(from, to).map((day) => ({ followedId: name, phrase: name, day, rank, problem: null, top: { organic, paid: [] } }));
const table = (more: Partial<TableInput>) => tableFrom({ us: ours, firms: [{ firm: firm("a"), held: NONE }], ai: null, days: [], today: TODAY, zeroDay: ZERO, zeroAt, ...more });

it("[J.2] one row for ours and each firm in the order of the list, four figures, and no total", () => {
  const ai: AiByFirm = { zero: { at: zeroAt }, newest: { at: now }, firms: [{ id: null, now: { hits: 5, of: 60 }, since: null }, { id: "b", now: { hits: 0, of: 60 }, since: null }, { id: "a", now: { hits: 14, of: 60 }, since: { then: { hits: 9, of: 48 }, now: { hits: 12, of: 48 } } }] };
  const held: Held = { listing: { now: votes(90, now), then: votes(60, zeroAt), why: "not_read" }, clean: { now: links(41, now), then: links(30, zeroAt), why: "not_read" } };
  const { rows } = table({ ai, firms: [{ firm: firm("b"), held: NONE }, { firm: firm("a"), held }], days: phrase("naprawa", { "a.example": 2 }, 5) });
  expect(rows.map(({ id }) => id)).toEqual([null, "b", "a"]);
  expect(rows[2]).toEqual({
    id: "a", name: "a", host: "a.example",
    recommended: { now: { value: { hits: 14, of: 60 }, at: now }, why: null, since: { then: { hits: 9, of: 48 }, now: { hits: 12, of: 48 }, at: zeroAt } },
    above: { now: { value: { hits: 1, of: 1 }, at: new Date("2026-11-05T12:00:00Z") }, why: null, since: { then: { hits: 1, of: 1 }, now: { hits: 1, of: 1 }, at: zeroAt } },
    reviews: { now: { value: { count: 90, rating: 4.6 }, at: now }, why: null, since: { then: { count: 60, rating: 4.6 }, now: { count: 90, rating: 4.6 }, at: zeroAt } },
    domains: { now: { value: { count: 41, isWhole: true }, at: now }, why: null, since: { then: { count: 30, isWhole: true }, now: { count: 41, isWhole: true }, at: zeroAt } },
  });
  // Nobody recommends it: that was counted, so it is zero and not "no data".
  expect(rows[1].recommended).toMatchObject({ now: { value: { hits: 0, of: 60 } } });
});

it("[J.2] what is not known is said with its reason and is never a zero", () => {
  const { rows } = table({ firms: [{ firm: firm("a", { host: null }), held: { ...NONE, clean: { ...NONE.clean, why: "no_website" } } }, { firm: firm("b"), held: NONE }], days: phrase("naprawa", { "b.example": 2 }, 5, { from: "2026-10-19" }) });
  expect(rows.map(({ recommended, above, reviews, domains }) => [recommended, above, reviews, domains].map((cell) => cell && [cell.now, cell.why]))).toEqual([
    [[null, "not_measured"], null, [null, "no_listing"], [null, "no_access"]],
    [[null, "not_measured"], [null, "no_website"], [null, "no_listing"], [null, "no_website"]],
    [[null, "not_measured"], [null, "few_days"], [null, "no_listing"], [null, "no_access"]],
  ]);
});

it("[J.2] a phrase that was added after point zero counts now and moves nothing", () => {
  const old = phrase("stara", { "a.example": 9 }, 4);
  const added = phrase("nowa", { "a.example": 1 }, 4, { from: "2026-10-05" });
  const { rows, phrases } = table({ days: [...old, ...added] });
  expect(rows[1].above).toMatchObject({ now: { value: { hits: 1, of: 2 } }, since: { then: { hits: 0, of: 1 }, now: { hits: 0, of: 1 } } });
  expect(phrases).toEqual([{ phrase: "stara", above: [] }, { phrase: "nowa", above: ["a"] }]);
});

it("[J.2] a firm that joined after point zero has no comparison with it", () => {
  const { rows } = table({ firms: [{ firm: firm("a", { since: new Date("2026-10-01") }), held: NONE }], days: phrase("naprawa", { "a.example": 2 }, 5) });
  expect(rows[1].above).toMatchObject({ now: { value: { hits: 1, of: 1 } }, since: null });
});

it("[J.2] a firm stands above us when one list holds it and not us, however short the list is; two websites are one firm", () => {
  const last = (day: string, organic: Record<string, number>, rank: number | null, more: Partial<Day> = {}): Day => ({ followedId: "x", phrase: "x", day, rank, problem: null, top: { organic, paid: [] }, ...more });
  const days = readOn("2026-10-12", TODAY);
  const told = (organic: Record<string, number>, rank: number | null) => table({ firms: [{ firm: firm("a", { alsoHosts: ["drugi.example"] }), held: NONE }], days: days.map((day) => last(day, organic, rank)) }).rows[1].above?.now?.value.hits;
  expect(told({ "a.example": 14, "inny.example": 1 }, null)).toBe(1);
  expect(told({ "inny.example": 1 }, null)).toBe(0);
  expect(told({ "a.example": 9, "drugi.example": 2 }, 5)).toBe(1);
  expect(told({ "a.example": 9 }, 5)).toBe(0);
  // Four of the seven days decide, and a day that could not be read is none.
  const mixed = days.slice(-8).map((day, i) => last(day, { "a.example": i < 4 ? 1 : 9 }, 5));
  expect(table({ days: mixed }).rows[1].above).toMatchObject({ now: { value: { hits: 0 } } });
  expect(table({ days: mixed.with(7, last(TODAY, {}, null, { problem: "partial", top: null })) }).rows[1].above).toMatchObject({ now: { value: { hits: 1 } } });
  expect(table({ days: mixed.slice(1).with(6, last(TODAY, {}, null, { top: { unread: true } })) }).rows[1].above).toMatchObject({ now: null, why: "few_days" });
});

it("[J.2] a cut list of domains and another listing give no change", () => {
  const cells = (held: Partial<Held>) => table({ firms: [{ firm: firm("a"), held: { ...NONE, ...held } }] }).rows[1];
  expect(cells({ clean: { now: links(1000, now, false), then: links(30, zeroAt), why: "not_read" } }).domains).toMatchObject({ now: { value: { count: 1000, isWhole: false } }, since: null });
  expect(cells({ clean: { now: links(30, now), then: links(30, now), why: "not_read" } }).domains.since).toBeNull();
  expect(cells({ listing: { now: votes(9, now, "2"), then: votes(60, zeroAt), why: "not_read" } }).reviews).toMatchObject({ now: { value: { count: 9 } }, since: null });
});
