import { and, asc, eq, gte } from "drizzle-orm";
import { addDays, dayIn } from "@/lib/days";
import { isPriceQuery } from "@/lib/phrases";
import { db } from "@/platform/db/client";
import { bingCrawl, bingRow } from "@/platform/db/schema";

// What the screens show of Bing. Its weeks are never added to the days of Google, and every sum is a "at least": Bing gives
// only the top queries and pages of a week.

/** Days of Bing are those of its own zone. */
const ZONE = "America/Los_Angeles";
export const PERIOD_WEEKS = 4;
const SHOWN_WEEKS = 12;
type Row = { day: string; key: string; clicks: number; impressions: number };
/** `weeks`: of the four of the period, those Bing gave anything for. */
export type Sum = { value: number; weeks: number } | null;
export type Pair = { now: Sum; before: Sum };
export type Top = { key: string; impressions: number; clicks: number; /** Null: it was not in the top lists of the four weeks before. */ before: number | null };

function periods(rows: Row[], last: string) {
  const age = (day: string) => Math.floor((Date.parse(last) - Date.parse(day)) / (7 * 86_400_000));
  const part = (from: number) => {
    const its = rows.filter(({ day }) => age(day) >= from && age(day) < from + PERIOD_WEEKS);
    return { rows: its, weeks: new Set(its.map(({ day }) => day)).size };
  };
  return { now: part(0), before: part(PERIOD_WEEKS) };
}
function top(rows: Row[], last: string): Top[] {
  const { now, before } = periods(rows, last);
  const by = (of: Row[]) => Map.groupBy(of, ({ key }) => key);
  const earlier = by(before.rows);
  const sum = (of: Row[], what: "clicks" | "impressions") => of.reduce((all, one) => all + one[what], 0);
  return [...by(now.rows)].map(([key, of]) => ({ key, impressions: sum(of, "impressions"), clicks: sum(of, "clicks"), before: earlier.has(key) ? sum(earlier.get(key)!, "impressions") : null })).sort((a, b) => b.impressions - a.impressions || a.key.localeCompare(b.key));
}

/** Null: no whole week was read. */
export async function bingTraffic(siteId: string, now = new Date()) {
  const today = dayIn(now, ZONE);
  const all = await db.select().from(bingRow).where(and(eq(bingRow.siteId, siteId), gte(bingRow.day, addDays(today, -7 * (SHOWN_WEEKS + 40))))).orderBy(asc(bingRow.day));
  // A week still going on would read as a fall.
  const whole = all.filter(({ day }) => addDays(day, 6) < today);
  const last = whole.at(-1)?.day;
  if (!last) return null;
  const [queries, pages] = (["query", "page"] as const).map((grain) => whole.filter((one) => one.grain === grain));
  const pair = (what: "clicks" | "impressions", counts: (key: string) => boolean = () => true): Pair => {
    const { now: current, before } = periods(queries, last);
    const sum = ({ rows, weeks }: typeof current): Sum => {
      const its = rows.filter(({ key }) => counts(key));
      return its.length ? { value: its.reduce((total, one) => total + one[what], 0), weeks } : null;
    };
    return { now: sum(current), before: sum(before) };
  };
  const listed = top(queries, last);
  const weeks = [...Map.groupBy(queries, ({ day }) => day)].filter(([day]) => day > addDays(last, -7 * SHOWN_WEEKS)).map(([day, of]) => ({ day, impressions: of.reduce((sum, one) => sum + one.impressions, 0), clicks: of.reduce((sum, one) => sum + one.clicks, 0) }));
  const span = weeks.length ? (Date.parse(last) - Date.parse(weeks[0].day)) / (7 * 86_400_000) + 1 : 0;
  return {
    last, from: addDays(last, -7 * (PERIOD_WEEKS - 1)), weeks,
    /** Weeks between the first and the last one shown that Bing gave nothing for. */
    missing: Math.max(0, Math.round(span) - weeks.length),
    impressions: pair("impressions"), clicks: pair("clicks"), price: pair("impressions", isPriceQuery),
    queries: listed.slice(0, 10), priced: listed.filter(({ key }) => isPriceQuery(key)), pages: top(pages, last).slice(0, 10),
  };
}
export type BingTraffic = NonNullable<Awaited<ReturnType<typeof bingTraffic>>>;

/** The visits of Bing's robot in the 28 days that end with the last one it gave. */
export async function bingVisits(siteId: string) {
  const all = await db.select().from(bingCrawl).where(eq(bingCrawl.siteId, siteId)).orderBy(asc(bingCrawl.day));
  const last = all.at(-1)?.day;
  if (!last) return null;
  const days = all.filter(({ day }) => day > addDays(last, -28));
  const errors = days.flatMap((one) => one.errors ?? []);
  return { last, from: addDays(last, -27), days, crawled: days.reduce((sum, one) => sum + one.crawled, 0), errors: errors.length ? errors.reduce((sum, one) => sum + one, 0) : null, known: all.findLast((one) => one.known !== null) ?? null };
}
