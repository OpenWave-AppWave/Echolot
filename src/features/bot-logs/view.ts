import { and, count, desc, eq, gte, inArray, lt, lte, max, min, ne, type SQL, sql } from "drizzle-orm";
import { addDays } from "@/lib/days";
import { localInstant } from "@/lib/local-time";
import { db } from "@/platform/db/client";
import { botAddressList, botHit, logDay, site } from "@/platform/db/schema";
import { LIST_NAMES } from "@/platform/providers/bot-addresses";
import { BOTS, type BotClass, CLASSES, tokensOf } from "./bots";
import { cleanPath } from "./clean";
import type { BotFigure } from "./metrics";

// What the screens say of the visits. The database counts them; no screen loads them all. Every figure is a lower bound: an
// answer from a cache in front of the server is in no log.

export const PERIOD_DAYS = 28;
export const WEEK_DAYS = 7;
const SHOWN = 10;
const ROWS = 20;

const verified = eq(botHit.verdict, "verified");
const isPage = eq(botHit.kind, "page");
const isError = gte(botHit.status, 400);
const inClass = (group: BotClass) => inArray(botHit.bot, tokensOf(group));

/** Runs of days that follow one another. */
export function runsOf(days: string[]): { from: string; to: string }[] {
  const runs: { from: string; to: string }[] = [];
  for (const day of days) {
    const last = runs.at(-1);
    if (last && addDays(last.to, 1) === day) last.to = day;
    else runs.push({ from: day, to: day });
  }
  return runs;
}

/** Which days the logs hold, and which visit came last. Null: nothing was given yet. */
export async function logsOf(siteId: string) {
  const [[days], [last]] = await Promise.all([
    db.select({ from: min(logDay.day), to: max(logDay.day), count: count(), receivedAt: max(logDay.receivedAt) }).from(logDay).where(eq(logDay.siteId, siteId)),
    db.select({ bot: botHit.bot, at: botHit.at }).from(botHit).where(and(eq(botHit.siteId, siteId), verified)).orderBy(desc(botHit.at)).limit(1),
  ]);
  return days.from && days.to ? { from: days.from, to: days.to, count: days.count, receivedAt: days.receivedAt!, last: last ?? null } : null;
}

/** Lists that nobody could read for a week or ever: their bots cannot be confirmed now. */
async function listsOf(now: Date) {
  const rows = await db.select({ name: botAddressList.name, readAt: botAddressList.readAt }).from(botAddressList);
  const readAt = (name: string) => rows.find((one) => one.name === name)?.readAt ?? null;
  const stale = LIST_NAMES.filter((name) => (readAt(name)?.getTime() ?? 0) < now.getTime() - 7 * 86_400_000);
  const read = rows.flatMap((one) => one.readAt ?? []);
  return { stale: BOTS.filter(({ list }) => list && stale.includes(list)).map(({ token }) => token), readAt: read.length ? new Date(Math.min(...read.map(Number))) : null };
}

const FIGURE: Record<BotFigure, SQL> = {
  bot_live_visits: and(verified, isPage, inClass("live"))!,
  bot_search_visits: and(verified, isPage, inClass("search"))!,
  bot_training_visits: and(verified, isPage, inClass("training"))!,
  bot_errors: and(verified, isPage, isError)!,
  bot_unconfirmed: eq(botHit.verdict, "unverified"),
  bot_spoofed: eq(botHit.verdict, "spoofed"),
};

/** The visits of the last 28 days that the logs reach, the last seven days as figures. Null: no log was given. */
export async function botVisits(siteId: string, figure?: BotFigure, now = new Date()) {
  const [[about], logs] = await Promise.all([db.select({ timeZone: site.timeZone }).from(site).where(eq(site.id, siteId)), logsOf(siteId)]);
  if (!about || !logs) return null;
  const { timeZone } = about;
  const first = addDays(logs.to, 1 - PERIOD_DAYS);
  const week = addDays(logs.to, 1 - WEEK_DAYS);
  const from = (day: string) => and(eq(botHit.siteId, siteId), gte(botHit.at, localInstant(day, "00:00", timeZone)), lt(botHit.at, localInstant(addDays(logs.to, 1), "00:00", timeZone)))!;
  // The zone stands in the query itself: as a value it would make the grouped expression another one.
  const day = sql<string>`to_char(${botHit.at} at time zone ${sql.raw(`'${timeZone.replace(/[^\w/+-]/g, "")}'`)}, 'YYYY-MM-DD')`;
  const counted = (what: SQL) => sql<number>`count(*) filter (where ${what})::int`;
  const [covered, perDay, bots, routes, [extra], rows, lists] = await Promise.all([
    db.select({ day: logDay.day }).from(logDay).where(and(eq(logDay.siteId, siteId), gte(logDay.day, first), lte(logDay.day, logs.to))).orderBy(logDay.day),
    db.select({ day, ...(Object.fromEntries(Object.entries(FIGURE).map(([name, what]) => [name, counted(what)])) as Record<BotFigure, SQL<number>>), pages: counted(and(verified, isPage)!) }).from(botHit).where(from(first)).groupBy(day).orderBy(day),
    db.select({ bot: botHit.bot, verified: counted(verified), unverified: counted(FIGURE.bot_unconfirmed), spoofed: counted(FIGURE.bot_spoofed), last: sql<Date | null>`max(${botHit.at}) filter (where ${verified})`.mapWith(botHit.at) }).from(botHit).where(from(first)).groupBy(botHit.bot).orderBy(desc(counted(verified)), botHit.bot),
    db.select({ path: botHit.path, all: count(), live: counted(inClass("live")), search: counted(inClass("search")), training: counted(inClass("training")), errors: counted(isError), of: sql<number>`count(*) over ()::int` }).from(botHit).where(and(from(first), verified, isPage)).groupBy(botHit.path).orderBy(desc(count()), botHit.path).limit(SHOWN),
    db.select({ robots: counted(eq(botHit.kind, "robots")), llms: counted(eq(botHit.kind, "llms")), markdown: counted(eq(botHit.kind, "markdown")), cached: counted(eq(botHit.fromCache, true)) }).from(botHit).where(and(from(first), verified)),
    figure ? db.select({ hash: botHit.hash, at: botHit.at, bot: botHit.bot, path: botHit.path, status: botHit.status }).from(botHit).where(and(from(week), FIGURE[figure])).orderBy(desc(botHit.at), botHit.hash).limit(ROWS) : [],
    listsOf(now),
  ]);
  const has = new Set(covered.map((one) => one.day));
  const part = (start: string) => {
    const end = addDays(start, WEEK_DAYS - 1);
    const inside = (one: string) => one >= start && one <= end;
    const sum = (name: BotFigure | "pages") => perDay.filter((one) => inside(one.day)).reduce((all, one) => all + one[name], 0);
    return { from: start, to: end, days: [...has].filter(inside).length, sum };
  };
  const start = logs.from > first ? logs.from : first;
  const all: string[] = [];
  for (let one = start; one <= logs.to; one = addDays(one, 1)) all.push(one);
  const quiet = (one: string) => !perDay.some((row) => row.day === one && row.pages > 0);
  return {
    timeZone, logs, from: start, week: part(week), before: part(addDays(week, -WEEK_DAYS)),
    charts: CLASSES.map((group) => ({ group, days: perDay.flatMap((one) => (one[`bot_${group}_visits`] > 0 ? [{ day: one.day, value: one[`bot_${group}_visits`] }] : [])) })),
    bots, routes, routesOf: routes[0]?.of ?? 0, files: extra, rows, lists,
    missing: runsOf(all.filter((one) => !has.has(one))), quiet: runsOf(all.filter((one) => has.has(one) && quiet(one))),
    /** Bots came and none could be confirmed: the log may hold the addresses of a proxy. */
    isDoubtful: bots.length > 0 && bots.every((one) => !one.verified),
  };
}
export type BotVisits = NonNullable<Awaited<ReturnType<typeof botVisits>>>;

/** The confirmed visits to one page in the same 28 days, by bot. `address`: as the app keeps it. */
export async function pageVisits(siteId: string, address: string) {
  const [[about], logs] = await Promise.all([db.select({ timeZone: site.timeZone }).from(site).where(eq(site.id, siteId)), logsOf(siteId)]);
  const path = cleanPath(address)?.split("?")[0].replace(/\/+$/, "");
  if (!about || !logs || path === undefined) return null;
  const from = addDays(logs.to, 1 - PERIOD_DAYS);
  const bots = await db
    .select({ bot: botHit.bot, count: count(), last: max(botHit.at), status: sql<number | null>`(array_agg(${botHit.status} order by ${botHit.at} desc))[1]` })
    .from(botHit)
    .where(and(eq(botHit.siteId, siteId), gte(botHit.at, localInstant(from, "00:00", about.timeZone)), verified, ne(botHit.kind, "file"), sql`rtrim(split_part(${botHit.path}, '?', 1), '/') = ${path}`))
    .groupBy(botHit.bot)
    .orderBy(desc(count()), botHit.bot);
  return { timeZone: about.timeZone, from: logs.from > from ? logs.from : from, to: logs.to, bots };
}
