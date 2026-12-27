import { and, desc, eq, gte, inArray, isNotNull, isNull, max, ne, sql } from "drizzle-orm";
import { addDays, dayIn } from "@/lib/days";
import { localInstant } from "@/lib/local-time";
import { OFFER_KINDS } from "@/platform/db/bing-pages";
import { db } from "@/platform/db/client";
import { indexState, isAlert } from "@/platform/db/inspections";
import { botHit, logDay, page, pageInspection, run, site, siteChange, siteOutage, siteSource } from "@/platform/db/schema";

export type Alert = {
  code: "change" | "outage" | "out_of_index" | "bots_refused" | "no_bot_visits";
  /** Since when it is so, and since when the app says it. */
  since: Date;
  raisedAt: Date;
  values: Record<string, string | number>;
  href: string;
  changeId?: string;
};

const DAY_MS = 86_400_000;
/** A change that nobody marked is an old story after this. */
const CHANGE_DAYS = 30;
const QUIET_DAYS = 7;
const REFUSALS = 2;
/** How nginx marks a visitor who left before the answer. */
const HUNG_UP = 499;

/** The open alerts of a site, told from what is stored: the page, the overview and the menu count the same ones. What stops visitors comes first. */
export async function alertsOf(siteId: string, now = new Date()): Promise<Alert[]> {
  const [[about], [zero]] = await Promise.all([
    db.select({ zone: site.timeZone }).from(site).where(eq(site.id, siteId)),
    db.select({ at: run.finishedAt }).from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "point_zero"), inArray(run.status, ["done", "partial"]))),
  ]);
  if (!about || !zero) return [];
  const [outages, gone, refused, quiet, changes] = await Promise.all([outagesOf(siteId), outOfIndex(siteId, about.zone, now), refusedBots(siteId, now), noBots(siteId, about.zone, now), unmarked(siteId, zero.at, now)]);
  // While nobody gets in, bots do not either: that is one alert and not two.
  const isDown = outages.some(({ code }) => code === "outage");
  const bots = isDown ? [] : outages.length ? outages : refused;
  return [...outages.filter(({ code }) => code === "outage"), ...bots, ...gone, ...quiet, ...changes];
}

async function outagesOf(siteId: string): Promise<Alert[]> {
  const rows = await db.select().from(siteOutage).where(and(eq(siteOutage.siteId, siteId), isNotNull(siteOutage.confirmedAt), isNull(siteOutage.until)));
  return rows.map(({ agent, since, confirmedAt, status, problem, second }) => ({
    code: agent === "browser" ? "outage" : "bots_refused", since, raisedAt: confirmedAt!, href: `/sites/${siteId}/changes`,
    values: { from: "visit", status: status ?? 0, problem: problem ?? "", second: second ?? "none", count: 0 },
  }));
}

/** The offer pages that the two newest inspections did not find in Google. */
async function outOfIndex(siteId: string, zone: string, now: Date): Promise<Alert[]> {
  const rows = await db
    .select({ pageId: page.id, address: page.address, day: pageInspection.day, verdict: pageInspection.verdict })
    .from(pageInspection).innerJoin(page, eq(page.id, pageInspection.pageId)).innerJoin(siteSource, and(eq(siteSource.siteId, page.siteId), eq(siteSource.kind, "gsc"), eq(siteSource.state, "connected")))
    .where(and(eq(page.siteId, siteId), eq(page.studied, true), inArray(page.kind, [...OFFER_KINDS]), gte(pageInspection.day, addDays(dayIn(now, zone), -90))))
    .orderBy(page.address, desc(pageInspection.day));
  return [...Map.groupBy(rows, (one) => one.pageId).values()].flatMap((all): Alert[] => {
    const found = all.findIndex(({ verdict }) => indexState(verdict) !== "out");
    const out = found < 0 ? all : all.slice(0, found);
    if (out.length < 2 || !isAlert(out[0], now)) return [];
    const [first, second] = [out.at(-1)!, out.at(-2)!];
    // Only the day of an inspection is stored, so it counts until that day ends.
    const end = localInstant(addDays(second.day, 1), "00:00", zone);
    return [{ code: "out_of_index", since: localInstant(first.day, "00:00", zone), raisedAt: end < now ? end : now, values: { page: first.address }, href: `/sites/${siteId}/traffic` }];
  });
}

/** Confirmed bots that got an error on a page the app knows. One alone may be a limit of requests. */
async function refusedBots(siteId: string, now: Date): Promise<Alert[]> {
  const known = db.select({ address: sql`rtrim(${page.address}, '/')` }).from(page).where(eq(page.siteId, siteId));
  const hits = await db
    .select({ at: botHit.at })
    .from(botHit)
    .where(and(eq(botHit.siteId, siteId), eq(botHit.verdict, "verified"), eq(botHit.kind, "page"), gte(botHit.status, 400), ne(botHit.status, HUNG_UP), gte(botHit.at, new Date(now.getTime() - DAY_MS)), sql`rtrim(split_part(${botHit.path}, '?', 1), '/') in ${known}`))
    .orderBy(botHit.at);
  if (hits.length < REFUSALS) return [];
  return [{ code: "bots_refused", since: hits[0].at, raisedAt: hits[REFUSALS - 1].at, values: { from: "logs", status: 0, problem: "", second: "none", count: hits.length }, href: `/sites/${siteId}/traffic?figure=bot_errors` }];
}

/** The logs hold each of the last seven days, and no confirmed bot in them. A day without a log is not a day without bots. */
async function noBots(siteId: string, zone: string, now: Date): Promise<Alert[]> {
  const today = dayIn(now, zone);
  const from = addDays(today, -QUIET_DAYS);
  const [days, [{ last }]] = await Promise.all([
    db.$count(logDay, and(eq(logDay.siteId, siteId), gte(logDay.day, from), sql`${logDay.day} < ${today}`)),
    db.select({ last: max(botHit.at) }).from(botHit).where(and(eq(botHit.siteId, siteId), eq(botHit.verdict, "verified"))),
  ]);
  const start = localInstant(from, "00:00", zone);
  if (days < QUIET_DAYS || (last && last >= start)) return [];
  return [{ code: "no_bot_visits", since: last ?? start, raisedAt: localInstant(last ? addDays(dayIn(last, zone), QUIET_DAYS + 1) : today, "00:00", zone), values: { days: QUIET_DAYS }, href: `/sites/${siteId}/traffic` }];
}

/** What changed after point zero and nobody said whether it was meant. A date that moved alone asks nobody. */
async function unmarked(siteId: string, zeroAt: Date | null, now: Date): Promise<Alert[]> {
  const from = new Date(Math.max(now.getTime() - CHANGE_DAYS * DAY_MS, zeroAt?.getTime() ?? 0));
  const rows = await db
    .select({ id: siteChange.id, at: siteChange.at, field: siteChange.field, address: page.address })
    .from(siteChange).leftJoin(page, eq(page.id, siteChange.pageId))
    .where(and(eq(siteChange.siteId, siteId), eq(siteChange.planned, false), isNull(siteChange.markedAt), isNotNull(siteChange.field), ne(siteChange.field, "date"), gte(siteChange.at, from)))
    .orderBy(desc(siteChange.at), siteChange.id);
  return rows.map(({ id, at, field, address }) => ({ code: "change", since: at, raisedAt: at, values: { field: field!, page: address ?? "" }, href: `/sites/${siteId}/changes`, changeId: id }));
}
