import { and, between, count, desc, eq, gte, inArray, isNull, lt, lte, max, min, ne, or, type SQL, sql } from "drizzle-orm";
import { addDays } from "@/lib/days";
import { localInstant } from "@/lib/local-time";
import { db } from "@/platform/db/client";
import { botAddressList, botHit, logDay, logSource, site } from "@/platform/db/schema";
import { LIST_NAMES } from "@/platform/providers/bot-addresses";
import { BOTS, type BotClass, CLASSES, tokensOf } from "./bots";
import { cleanPath } from "./clean";
import { type BotFigure, WEEK_FIGURES } from "./metrics";
import { isLogStale, silentSince } from "./silence";
import { FRESH_LIST_MS } from "./verify";

// What the screens say of the visits. The database counts them; no screen loads them all. Every figure is a lower bound: an
// answer from a cache in front of the server is in no log.

export const PERIOD_DAYS = 28;
export const WEEK_DAYS = 7;
const SHOWN = 10;
const ROWS = 20;

const verified = eq(botHit.verdict, "verified");
const isPage = and(verified, eq(botHit.kind, "page"))!;
/** The bot has the page: it was sent, or it had it already. */
const isOpened = or(between(botHit.status, 200, 299), eq(botHit.status, 304))!;
const isRedirect = and(between(botHit.status, 300, 399), ne(botHit.status, 304))!;
/** How nginx marks a visitor who left before the answer. */
const HUNG_UP = 499;
const isHungUp = eq(botHit.status, HUNG_UP);
const isError = and(gte(botHit.status, 400), ne(botHit.status, HUNG_UP))!;
const counted = (what: SQL) => sql<number>`count(*) filter (where ${what})::int`;
/** What became of the requests that opened nothing. */
const REFUSED = { errors: counted(isError), redirects: counted(isRedirect), hungUp: counted(isHungUp), unanswered: counted(isNull(botHit.status)) };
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

/** What sends lines of this site by itself, without its token. Null: nothing may. `silentSince`: its last call, once it is too long ago. */
export async function liveSource(siteId: string, now = new Date()) {
  const [found] = await db
    .select({ kind: logSource.kind, heartbeatAt: logSource.heartbeatAt, lineAt: logSource.lineAt, writtenAt: logSource.writtenAt, backlogBytes: logSource.backlogBytes, testStartedAt: logSource.testStartedAt, limitedAt: logSource.limitedAt, clockAheadAt: logSource.clockAheadAt })
    .from(logSource)
    .where(eq(logSource.siteId, siteId));
  return found ? { ...found, silentSince: silentSince(found, now) } : null;
}

/** How the sender of a website stands. Null: there is none. */
export const senderState = (source: Awaited<ReturnType<typeof liveSource>>, now: Date) => (!source ? null : !source.heartbeatAt ? "waiting" : source.silentSince ? "silent" : isLogStale(source, now) ? "stale" : "working");

/** The logs as one of the sources of a website. Files say what was: they are given, and nothing is connected. */
export async function logsState(siteId: string, now = new Date()) {
  const [source, logs] = await Promise.all([liveSource(siteId, now), logsOf(siteId)]);
  const sender = senderState(source, now);
  return { state: sender === "working" ? ("on" as const) : sender === "silent" || sender === "stale" ? ("broken" as const) : ("off" as const), isWaiting: sender === "waiting", hasDays: logs !== null };
}

/** Lists that nobody could read for a week or ever: their bots cannot be confirmed now. */
async function listsOf(now: Date) {
  const rows = await db.select({ name: botAddressList.name, readAt: botAddressList.readAt }).from(botAddressList);
  const readAt = (name: string) => rows.find((one) => one.name === name)?.readAt ?? null;
  const stale = LIST_NAMES.filter((name) => (readAt(name)?.getTime() ?? 0) < now.getTime() - FRESH_LIST_MS);
  const read = rows.flatMap((one) => one.readAt ?? []);
  return { stale: BOTS.filter(({ list }) => list && stale.includes(list)).map(({ token }) => token), readAt: read.length ? new Date(Math.min(...read.map(Number))) : null };
}

const FIGURE: Record<BotFigure, SQL> = {
  bot_live_visits: and(isPage, isOpened, inClass("live"), eq(botHit.isTest, false))!,
  bot_search_visits: and(isPage, isOpened, inClass("search"))!,
  bot_training_visits: and(isPage, isOpened, inClass("training"))!,
  bot_errors: and(isPage, isError)!,
  bot_redirects: and(isPage, isRedirect)!,
  bot_hung_up: and(isPage, isHungUp)!,
  bot_unconfirmed: eq(botHit.verdict, "unverified"),
  bot_spoofed: eq(botHit.verdict, "spoofed"),
  bot_pages: and(isPage, isOpened)!,
  bot_requests: verified,
  bot_robots: and(verified, eq(botHit.kind, "robots"))!,
  bot_llms: and(verified, eq(botHit.kind, "llms"))!,
  bot_markdown: and(verified, eq(botHit.kind, "markdown"))!,
  bot_cached: and(verified, eq(botHit.fromCache, true))!,
};

export const isOfWeek = (figure: BotFigure) => (WEEK_FIGURES as readonly string[]).includes(figure);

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
  const [covered, perDay, bots, routes, rows, lists] = await Promise.all([
    db.select({ day: logDay.day }).from(logDay).where(and(eq(logDay.siteId, siteId), gte(logDay.day, first), lte(logDay.day, logs.to))).orderBy(logDay.day),
    db.select({ day, ...(Object.fromEntries(Object.entries(FIGURE).map(([name, what]) => [name, counted(what)])) as Record<BotFigure, SQL<number>>), asked: counted(isPage), unanswered: counted(and(isPage, isNull(botHit.status))!) }).from(botHit).where(from(first)).groupBy(day).orderBy(day),
    db.select({ bot: botHit.bot, verified: counted(verified), unverified: counted(FIGURE.bot_unconfirmed), spoofed: counted(FIGURE.bot_spoofed), last: sql<Date | null>`max(${botHit.at}) filter (where ${verified})`.mapWith(botHit.at) }).from(botHit).where(from(first)).groupBy(botHit.bot).orderBy(desc(counted(verified)), botHit.bot),
    db.select({ path: botHit.path, opened: counted(isOpened), live: counted(FIGURE.bot_live_visits), search: counted(FIGURE.bot_search_visits), training: counted(FIGURE.bot_training_visits), ...REFUSED, of: sql<number>`count(*) over ()::int` }).from(botHit).where(and(from(first), isPage)).groupBy(botHit.path).orderBy(desc(counted(isOpened)), desc(count()), botHit.path).limit(SHOWN),
    figure ? db.select({ hash: botHit.hash, at: botHit.at, bot: botHit.bot, path: botHit.path, status: botHit.status }).from(botHit).where(and(from(isOfWeek(figure) ? week : first), FIGURE[figure])).orderBy(desc(botHit.at), botHit.hash).limit(ROWS) : [],
    listsOf(now),
  ]);
  const has = new Set(covered.map((one) => one.day));
  const part = (start: string, of = WEEK_DAYS) => {
    const end = addDays(start, of - 1);
    const inside = (one: string) => one >= start && one <= end;
    const sum = (name: BotFigure | "asked" | "unanswered") => perDay.filter((one) => inside(one.day)).reduce((all, one) => all + one[name], 0);
    return { from: start, to: end, of, days: [...has].filter(inside).length, sum };
  };
  const start = logs.from > first ? logs.from : first;
  const all: string[] = [];
  for (let one = start; one <= logs.to; one = addDays(one, 1)) all.push(one);
  const quiet = (one: string) => !perDay.some((row) => row.day === one && (row.bot_pages > 0 || row.unanswered > 0));
  return {
    timeZone, logs, from: start, week: part(week), before: part(addDays(week, -WEEK_DAYS)), month: part(first, PERIOD_DAYS),
    charts: CLASSES.map((group) => ({ group, days: perDay.flatMap((one) => (one[`bot_${group}_visits`] > 0 ? [{ day: one.day, value: one[`bot_${group}_visits`] }] : [])) })),
    bots, routes, routesOf: routes[0]?.of ?? 0, rows, lists,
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
    .select({ bot: botHit.bot, opened: counted(isOpened), ...REFUSED, last: max(botHit.at), status: sql<number | null>`(array_agg(${botHit.status} order by ${botHit.at} desc))[1]` })
    .from(botHit)
    .where(and(eq(botHit.siteId, siteId), gte(botHit.at, localInstant(from, "00:00", about.timeZone)), verified, ne(botHit.kind, "file"), sql`rtrim(split_part(${botHit.path}, '?', 1), '/') = ${path}`))
    .groupBy(botHit.bot)
    .orderBy(desc(counted(isOpened)), botHit.bot);
  return { timeZone: about.timeZone, from: logs.from > from ? logs.from : from, to: logs.to, bots };
}
