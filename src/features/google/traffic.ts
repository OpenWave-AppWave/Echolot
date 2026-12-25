import { and, asc, between, eq, min, sql } from "drizzle-orm";
import { evened } from "@/lib/text";
import { db } from "@/platform/db/client";
import { analyticsRow, connectionTest, type GoogleKind, searchRow, site } from "@/platform/db/schema";
import { stateOf } from "./access";
import { isAiSource } from "./analytics";
import { addDays, addMonths } from "./days";
import { AI_SINCE } from "./search";

// What the screens show of what was read. A figure that Google gave nothing for is null, which reads "no data"; a zero is
// only ever a counted one.

export const WINDOW_DAYS = 28;
export type Pair = { now: number | null; before: number | null };
type Window = { from: string; to: string; prevFrom: string; prevTo: string };
/** The 28 days that end on `to`, and the 28 before them. */
export const windowOf = (to: string): Window => ({ from: addDays(to, 1 - WINDOW_DAYS), to, prevFrom: addDays(to, 1 - 2 * WINDOW_DAYS), prevTo: addDays(to, -WINDOW_DAYS) });

const PRICE = /(?<!\p{L})(?:cen(?:a|y|ę|ą|ie|nik\p{L}*)?|koszt\p{L}*|ile kosztuj\p{L}*|price\p{L}*|pricing|cost\p{L}*|how much|preis\p{L}*|kosten)(?!\p{L})/iu;
export const isPriceQuery = (query: string) => PRICE.test(evened(query));
export const isBrandQuery = (query: string, names: string[]) => {
  const said = evened(query).toLowerCase();
  return names.some((name) => evened(name).length >= 3 && said.includes(evened(name).toLowerCase()));
};

/** A source as the page shows it: its state, and until which day its stored data reach. */
export async function sourceOf(siteId: string, kind: GoogleKind) {
  const { row, state, code } = (await stateOf(siteId)).find((one) => one.kind === kind)!;
  return { state, code, until: row?.dataUntil ?? null, zone: row?.timeZone ?? null, property: row?.property ?? row?.dataProperty ?? null, sync: row?.sync ?? {}, matches: row?.facts.matches };
}
export type SourceView = Awaited<ReturnType<typeof sourceOf>>;

type Grain = typeof searchRow.$inferSelect.grain;
/** Impressions and clicks of a window by the first key of a grain; an empty map: Google gave no row. */
async function bySearchKey(siteId: string, grain: Grain, scope: "all" | "ai", from: string, to: string) {
  const rows = await db
    .select({ key: sql<string>`coalesce(${searchRow.keys}->>0, '')`, impressions: sql<number>`sum(${searchRow.impressions})::int`, clicks: sql<number>`sum(${searchRow.clicks})::int` })
    .from(searchRow)
    .where(and(eq(searchRow.siteId, siteId), eq(searchRow.grain, grain), eq(searchRow.scope, scope), between(searchRow.day, from, to)))
    .groupBy(sql`1`)
    .orderBy(sql`2 desc`, sql`1`);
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
  const to = end ?? source.until;
  if (!to) return null;
  const window = windowOf(to);
  const [[{ first }], [about]] = await Promise.all([
    db.select({ first: min(searchRow.day) }).from(searchRow).where(and(eq(searchRow.siteId, siteId), eq(searchRow.grain, "total"), eq(searchRow.scope, "all"))),
    db.select({ brand: site.brand, variants: site.brandVariants }).from(site).where(eq(site.id, siteId)),
  ]);
  /** The days before are compared with only when the stored days reach back over all of them. */
  const covered = first !== null && first <= window.prevFrom;
  const [now, before] = await Promise.all(
    ([[window.from, window.to], [window.prevFrom, window.prevTo]] as const).map(async ([from, until]) => {
      const [days, ai, queries, pages] = await Promise.all([bySearchKey(siteId, "total", "all", from, until), bySearchKey(siteId, "total", "ai", from, until), bySearchKey(siteId, "query", "all", from, until), bySearchKey(siteId, "page", "all", from, until)]);
      return { days, ai, queries, pages };
    }),
  );
  const daily = await db.select({ day: searchRow.day, value: searchRow.impressions }).from(searchRow).where(and(eq(searchRow.siteId, siteId), eq(searchRow.grain, "total"), eq(searchRow.scope, "all"), between(searchRow.day, window.from, window.to))).orderBy(asc(searchRow.day));
  const pair = (of: (part: typeof now) => number | null): Pair => ({ now: of(now), before: covered ? of(before) : null });
  const names = [about?.brand ?? "", ...(about?.variants ?? [])];
  const matching = (keep: (key: string) => boolean) => ({ impressions: pair(({ queries }) => sumOf(queries, "impressions", keep)), clicks: pair(({ queries }) => sumOf(queries, "clicks", keep)) });
  /** No row of the AI scope is no impression, once the scope was read and Google has the days. */
  const ai = (part: typeof now, from: string) => (source.sync.history && from >= AI_SINCE && part.days.size ? (sumOf(part.ai, "impressions") ?? 0) : null);
  return {
    source,
    ...window,
    impressions: pair(({ days }) => sumOf(days, "impressions")),
    clicks: pair(({ days }) => sumOf(days, "clicks")),
    ai: { now: ai(now, window.from), before: covered ? ai(before, window.prevFrom) : null } satisfies Pair,
    price: matching(isPriceQuery),
    brand: matching((query) => isBrandQuery(query, names)),
    days: daily,
    queries: top(now.queries, before.queries, covered),
    pages: top(now.pages, before.pages, covered),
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
  const to = end ?? source.until;
  if (!to) return null;
  const window = windowOf(to);
  const [now, before, first] = await Promise.all([analyticsWindow(siteId, window.from, window.to), analyticsWindow(siteId, window.prevFrom, window.prevTo), firstDay(siteId)]);
  const covered = first !== null && first <= window.prevFrom && before.has;
  const pair = (of: (part: typeof now) => number | null): Pair => ({ now: of(now), before: covered ? of(before) : null });
  /** Without a key event in the property there is nothing to count: said, never shown as none. */
  const counts = !!source.sync.keyEvents?.length;
  const enquiries = (part: typeof now) => (part.has && counts ? Math.round(part.rows.filter(isEnquiry).reduce((sum, row) => sum + row.keyEvents, 0)) : null);
  const ai = (part: typeof now) => part.rows.filter((row) => row.report === "ai");
  const events = (part: typeof now) => groupBy(part.rows.filter(isEnquiry), (row) => row.event, (row) => row.keyEvents);
  const days = now.rows.filter((row) => row.report === "all").map(({ day }) => ({ day, value: ai(now).filter((row) => row.day === day).reduce((sum, row) => sum + row.sessions, 0) }));
  return {
    source,
    ...window,
    sessions: pair((part) => part.sessions("all")),
    ai: pair((part) => part.sessions("ai")),
    direct: pair((part) => part.sessions("direct")),
    enquiries: pair(enquiries),
    days,
    sources: topOf(groupBy(ai(now), (row) => row.source, (row) => row.sessions), groupBy(ai(before), (row) => row.source, (row) => row.sessions), covered),
    pages: topOf(groupBy(ai(now), (row) => row.page, (row) => row.sessions), groupBy(ai(before), (row) => row.page, (row) => row.sessions), covered),
    events: topOf(events(now), events(before), covered),
    removed: now.removed,
  };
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
