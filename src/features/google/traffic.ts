import { and, asc, between, eq, inArray, min, sql } from "drizzle-orm";
import { isPriceQuery } from "@/lib/phrases";
import { evened } from "@/lib/text";
import { db } from "@/platform/db/client";
import { analyticsRow, connectionTest, type GoogleKind, searchRow, site } from "@/platform/db/schema";
import { isHeld, stateOf } from "./access";
import { isAiSource } from "./analytics";
import { addDays, addMonths } from "@/lib/days";
import { AI_SINCE } from "./search";

// What the screens show of what was read. A figure that Google gave nothing for is null, which reads "no data"; a zero is
// only ever a counted one.

export const WINDOW_DAYS = 28;
export type Pair = { now: number | null; before: number | null };
type Window = { from: string; to: string; prevFrom: string; prevTo: string };
/** The 28 days that end on `to`, and the 28 before them. */
export const windowOf = (to: string): Window => ({ from: addDays(to, 1 - WINDOW_DAYS), to, prevFrom: addDays(to, 1 - 2 * WINDOW_DAYS), prevTo: addDays(to, -WINDOW_DAYS) });

export const isBrandQuery = (query: string, names: string[]) => {
  const said = evened(query).toLowerCase();
  return names.some((name) => evened(name).length >= 3 && said.includes(evened(name).toLowerCase()));
};

/**
 * A source as the page shows it: its state, and until which day its stored data reach. What was stored of another property
 * than the chosen one is not shown, also before the worker has started it over.
 */
export async function sourceOf(siteId: string, kind: GoogleKind) {
  const { row, state } = (await stateOf(siteId)).find((one) => one.kind === kind)!;
  const held = isHeld(row);
  return { state, until: held ? (row?.dataUntil ?? null) : null, zone: row?.timeZone ?? null, property: row?.property ?? row?.dataProperty ?? null, sync: held ? (row?.sync ?? {}) : {}, matches: row?.facts.matches };
}
export type SourceView = Awaited<ReturnType<typeof sourceOf>>;

/** A figure of 28 days needs 28 days: how many of them there are when the stored days begin inside the window. */
const collectedOf = (first: string | null, { from, to }: Window) => (first === null || first <= from ? null : Math.max(0, (Date.parse(to) - Date.parse(first)) / 86_400_000 + 1));
const NOTHING: Pair = { now: null, before: null };

/** The last day of the window asked for; null when no stored day reaches it, so that fewer days never read as 28. */
const endOf = (until: string | null, end?: string) => (!until || (end && end > until) ? null : (end ?? until));

type Grain = typeof searchRow.$inferSelect.grain;
/** Impressions and clicks of a window by the first key of a grain, the most shown first; an empty map: Google gave no row. */
async function bySearchKey(siteId: string, grain: Grain, scope: "all" | "ai", from: string, to: string, { limit, keys }: { limit?: number; keys?: string[] } = {}) {
  const key = sql<string>`coalesce(${searchRow.keys}->>0, '')`;
  const query = db
    .select({ key, impressions: sql<number>`sum(${searchRow.impressions})::int`, clicks: sql<number>`sum(${searchRow.clicks})::int` })
    .from(searchRow)
    .where(and(eq(searchRow.siteId, siteId), eq(searchRow.grain, grain), eq(searchRow.scope, scope), between(searchRow.day, from, to), keys && inArray(key, keys)))
    .groupBy(sql`1`)
    .orderBy(sql`2 desc`, sql`1`);
  const rows = await (limit ? query.limit(limit) : query);
  return new Map(rows.map(({ key, ...sums }) => [key, sums]));
}
type Sums = Awaited<ReturnType<typeof bySearchKey>>;
const sumOf = (rows: Sums, field: "impressions" | "clicks", keep: (key: string) => boolean = () => true) =>
  rows.size ? [...rows].reduce((sum, [key, row]) => sum + (keep(key) ? row[field] : 0), 0) : null;

const TOP = 10;
const top = (now: Sums, before: Sums, covered: boolean) => [...now].slice(0, TOP).map(([key, row]) => ({ key, ...row, before: covered ? (before.get(key)?.impressions ?? null) : null }));

/** Search Console in the 28 days that end on `end`, or on the last day it has data for. Null: there is no day to end on. */
export async function searchTraffic(siteId: string, end?: string) {
  const source = await sourceOf(siteId, "gsc");
  const to = endOf(source.until, end);
  if (!to) return null;
  const window = windowOf(to);
  const [[{ first }], [about]] = await Promise.all([
    db.select({ first: min(searchRow.day) }).from(searchRow).where(and(eq(searchRow.siteId, siteId), eq(searchRow.grain, "total"), eq(searchRow.scope, "all"))),
    db.select({ brand: site.brand, variants: site.brandVariants }).from(site).where(eq(site.id, siteId)),
  ]);
  const collected = collectedOf(first, window);
  /** The days before are compared with only when the stored days reach back over all of them. */
  const covered = first !== null && first <= window.prevFrom;
  // shortcut: price and brand queries are picked in code from every distinct query of the window, bounded by CAP rows per report and month.
  const part = async (from: string, until: string) => {
    const [days, ai, queries] = await Promise.all([bySearchKey(siteId, "total", "all", from, until), bySearchKey(siteId, "total", "ai", from, until), bySearchKey(siteId, "query", "all", from, until)]);
    return { days, ai, queries };
  };
  const [now, before, pages] = await Promise.all([part(window.from, window.to), part(window.prevFrom, window.prevTo), bySearchKey(siteId, "page", "all", window.from, window.to, { limit: TOP })]);
  const pagesBefore = await bySearchKey(siteId, "page", "all", window.prevFrom, window.prevTo, { keys: [...pages.keys()] });
  const daily = await db.select({ day: searchRow.day, scope: searchRow.scope, impressions: searchRow.impressions, clicks: searchRow.clicks }).from(searchRow).where(and(eq(searchRow.siteId, siteId), eq(searchRow.grain, "total"), between(searchRow.day, window.from, window.to))).orderBy(asc(searchRow.day));
  const pair = (of: (one: typeof now) => number | null): Pair => (collected === null ? { now: of(now), before: covered ? of(before) : null } : NOTHING);
  const names = [about?.brand ?? "", ...(about?.variants ?? [])].filter((name) => evened(name).length >= 3);
  const isBrand = (query: string) => isBrandQuery(query, names);
  const matching = (keep: (key: string) => boolean) => ({ impressions: pair(({ queries }) => sumOf(queries, "impressions", keep)), clicks: pair(({ queries }) => sumOf(queries, "clicks", keep)) });
  /** The most shown ten and the sum of the others, so that the rows add up to the figure. */
  const named = (keep: (key: string) => boolean) => {
    const all = [...now.queries].filter(([key]) => keep(key)).map(([key, row]) => ({ key, value: row.impressions }));
    const rest = all.slice(TOP);
    return { rows: all.slice(0, TOP), others: rest.length, otherValue: rest.reduce((sum, row) => sum + row.value, 0) };
  };
  /** No row of the AI scope is no impression, once the scope was read and Google has the days. */
  const ai = (one: typeof now, from: string) => (source.sync.history && from >= AI_SINCE && one.days.size ? (sumOf(one.ai, "impressions") ?? 0) : null);
  const days = daily.filter(({ scope }) => scope === "all");
  return {
    ...window,
    collected,
    impressions: pair((one) => sumOf(one.days, "impressions")),
    clicks: pair((one) => sumOf(one.days, "clicks")),
    ai: (collected === null ? { now: ai(now, window.from), before: covered ? ai(before, window.prevFrom) : null } : NOTHING) satisfies Pair,
    price: matching(isPriceQuery),
    /** Null: the firm has no name of three letters or more to look for. */
    brand: names.length ? matching(isBrand) : null,
    named: { price: named(isPriceQuery), brand: named(isBrand) },
    days: days.map(({ day, impressions }) => ({ day, value: impressions })),
    clicksDaily: days.map(({ day, clicks }) => ({ day, value: clicks })),
    aiDaily: daily.filter(({ scope }) => scope === "ai").map(({ day, impressions }) => ({ day, value: impressions })),
    queries: top(now.queries, before.queries, covered),
    pages: top(pages, pagesBefore, covered),
  };
}
export type SearchTraffic = NonNullable<Awaited<ReturnType<typeof searchTraffic>>>;

type Row = typeof analyticsRow.$inferSelect;
type Tested = { day: string | null; source: string | null; page: string | null };

/** The sessions of the connection tests, taken out of the rows of a window: a test is never counted as a customer. */
function withoutTests(rows: Row[], tests: Tested[]) {
  const out = rows.map((row) => ({ ...row }));
  let removed = 0;
  for (const test of tests) {
    const found = out.find((row) => row.report === "ai" && row.day === test.day && row.source === test.source && row.page === (test.page ?? "") && row.sessions > 0);
    if (!found) continue;
    found.sessions--;
    removed++;
    const all = out.find((row) => row.report === "all" && row.day === test.day && row.sessions > 0);
    if (all) all.sessions--;
  }
  return { rows: out, removed };
}

const arrivedTests = (siteId: string) => db.select({ day: connectionTest.day, source: connectionTest.source, page: connectionTest.page }).from(connectionTest).where(and(eq(connectionTest.siteId, siteId), eq(connectionTest.status, "arrived")));
// shortcut: a window is summed in code; its rows are bounded by CAP per report and month.
const rowsOf = (siteId: string, from: string, to: string) => db.select().from(analyticsRow).where(and(eq(analyticsRow.siteId, siteId), between(analyticsRow.day, from, to))).orderBy(asc(analyticsRow.day));
const firstDay = async (siteId: string) => (await db.select({ first: min(analyticsRow.day) }).from(analyticsRow).where(and(eq(analyticsRow.siteId, siteId), eq(analyticsRow.report, "all"))))[0].first;

/** Sessions of a window with the tests taken out; null when no day of it has data. */
async function analyticsWindow(siteId: string, from: string, to: string) {
  const [stored, tests] = await Promise.all([rowsOf(siteId, from, to), arrivedTests(siteId)]);
  const { rows, removed } = withoutTests(stored, tests);
  const has = rows.some(({ report }) => report === "all");
  const sessions = (report: Row["report"]) => (has ? rows.filter((row) => row.report === report).reduce((sum, row) => sum + row.sessions, 0) : null);
  return { rows, removed, has, sessions };
}

/** A key event that a visit from a search engine or an assistant ended in. */
export const isEnquiry = (row: Pick<Row, "report" | "source" | "medium">) => row.report === "key_event" && (row.medium === "organic" || isAiSource(row.source));

const groupBy = (rows: Row[], key: (row: Row) => string, value: (row: Row) => number) => rows.reduce((found, row) => found.set(key(row), (found.get(key(row)) ?? 0) + value(row)), new Map<string, number>());
const topOf = (now: Map<string, number>, before: Map<string, number>, covered: boolean) =>
  [...now].filter(([, value]) => value > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, TOP).map(([key, value]) => ({ key, now: value, before: covered ? (before.get(key) ?? 0) : null }));

/** Analytics in the 28 days that end on `end`, or on the last day it has data for. Null: there is no day to end on. */
export async function analyticsTraffic(siteId: string, end?: string) {
  const source = await sourceOf(siteId, "ga4");
  const to = endOf(source.until, end);
  if (!to) return null;
  const window = windowOf(to);
  const [now, before, first] = await Promise.all([analyticsWindow(siteId, window.from, window.to), analyticsWindow(siteId, window.prevFrom, window.prevTo), firstDay(siteId)]);
  const collected = collectedOf(first, window);
  const covered = first !== null && first <= window.prevFrom && before.has;
  const pair = (of: (part: typeof now) => number | null): Pair => (collected === null ? { now: of(now), before: covered ? of(before) : null } : NOTHING);
  /** Without a key event in the property there is nothing to count: said, never shown as none. */
  const counts = !!source.sync.keyEvents?.length;
  const enquiries = (part: typeof now) => (part.has && counts ? Math.round(part.rows.filter(isEnquiry).reduce((sum, row) => sum + row.keyEvents, 0)) : null);
  const ai = (part: typeof now) => part.rows.filter((row) => row.report === "ai");
  const events = (part: typeof now) => groupBy(part.rows.filter(isEnquiry), (row) => row.event, (row) => row.keyEvents);
  const stored = now.rows.filter((row) => row.report === "all").map(({ day }) => day);
  const daily = (rows: Row[], value: (row: Row) => number) => stored.map((day) => ({ day, value: rows.filter((row) => row.day === day).reduce((sum, row) => sum + value(row), 0) }));
  const of = (report: Row["report"]) => now.rows.filter((row) => row.report === report);
  return {
    ...window,
    collected,
    sessions: pair((part) => part.sessions("all")),
    ai: pair((part) => part.sessions("ai")),
    direct: pair((part) => part.sessions("direct")),
    enquiries: pair(enquiries),
    days: daily(ai(now), (row) => row.sessions),
    sessionsDaily: daily(of("all"), (row) => row.sessions),
    directDaily: daily(of("direct"), (row) => row.sessions),
    enquiriesDaily: counts ? daily(now.rows.filter(isEnquiry), (row) => row.keyEvents) : [],
    sources: topOf(groupBy(ai(now), (row) => row.source, (row) => row.sessions), groupBy(ai(before), (row) => row.source, (row) => row.sessions), covered),
    pages: topOf(groupBy(ai(now), (row) => row.page, (row) => row.sessions), groupBy(ai(before), (row) => row.page, (row) => row.sessions), covered),
    events: topOf(events(now), events(before), covered),
    removed: now.removed,
  };
}
const FRESH_DAYS = 7;
type PageCount = { count: number; days: number } | null;
/** Clicks from Google and visits from assistants on one page of the website, in the 28 days before the last stored one and not before `since`. `days`: how many of them were read. Null: none, or the last one is over a week old. */
export async function pageTraffic(siteId: string, url: string, since: string, today: string): Promise<{ clicks: PageCount; visits: PageCount }> {
  const [gsc, ga4] = await Promise.all([sourceOf(siteId, "gsc"), sourceOf(siteId, "ga4")]);
  const { origin, pathname, search } = new URL(url);
  const path = pathname.replace(/(?<=.)\/$/, "");
  const forms = [...new Set([path + search, `${path === "/" ? "" : path}/${search}`])];
  const from = (until: string) => [addDays(until, 1 - WINDOW_DAYS), since].sort().at(-1)!;
  const isOld = (until: string) => until < since || until < addDays(today, -FRESH_DAYS);
  const clicks = async () => {
    if (!gsc.until || isOld(gsc.until)) return null;
    const [days, rows] = await Promise.all([bySearchKey(siteId, "total", "all", from(gsc.until), gsc.until), bySearchKey(siteId, "page", "all", from(gsc.until), gsc.until, { keys: forms.map((form) => origin + form) })]);
    return days.size ? { count: sumOf(rows, "clicks") ?? 0, days: days.size } : null;
  };
  const visits = async () => {
    if (!ga4.until || isOld(ga4.until)) return null;
    const { has, rows } = await analyticsWindow(siteId, from(ga4.until), ga4.until);
    const count = rows.filter(({ report, page }) => report === "ai" && (forms.includes(page) || page === path)).reduce((sum, { sessions }) => sum + sessions, 0);
    return has ? { count, days: (Date.parse(ga4.until) - Date.parse(from(ga4.until))) / 86_400_000 + 1 } : null;
  };
  const [clicked, visited] = await Promise.all([clicks(), visits()]);
  return { clicks: clicked, visits: visited };
}

export type AnalyticsTraffic = NonNullable<Awaited<ReturnType<typeof analyticsTraffic>>>;

/** What Analytics counted as enquiries in a month ("2026-11-01"); null unless its days cover the whole month. */
export async function enquiriesIn(siteId: string, month: string) {
  const source = await sourceOf(siteId, "ga4");
  const last = addDays(addMonths(month, 1), -1);
  const first = await firstDay(siteId);
  if (!source.sync.keyEvents?.length || !source.until || source.until < last || !first || first > month) return null;
  const rows = await rowsOf(siteId, month, last);
  return Math.round(rows.filter(isEnquiry).reduce((sum, row) => sum + row.keyEvents, 0));
}
