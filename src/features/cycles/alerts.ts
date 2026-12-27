import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, max, ne, sql } from "drizzle-orm";
import { REFUSALS } from "@/features/site-audit/server";
import { addDays, dayIn } from "@/lib/days";
import type { Compared, RoundDeps } from "@/lib/comparison";
import { localInstant } from "@/lib/local-time";
import { OFFER_KINDS } from "@/platform/db/bing-pages";
import { db } from "@/platform/db/client";
import { indexState, isAlert } from "@/platform/db/inspections";
import { botHit, logDay, page, pageInspection, run, site, siteChange, siteOutage, siteSource } from "@/platform/db/schema";
import { type Measured, measuredRuns } from "./round-state";

export type Alert = {
  code: "change" | "outage" | "out_of_index" | "bots_refused" | "bot_errors" | "no_bot_visits" | "presence_down" | "wrong_fact";
  /** Since when it is so, and since when the app says it. */
  since: Date;
  /** Only the day is known. */
  isDay?: boolean;
  raisedAt: Date;
  /** The measurement whose answers it speaks of. */
  measuredAt?: Date;
  /** `presence_down`: `metric`, `hits`, `of`, `thenHits`, `thenOf`, `key`. `wrong_fact`: `platform`, `value`, `known` (empty: the register holds nothing about it), `key`. `key` tells alerts of one code apart. */
  values: Record<string, string | number>;
  href: string;
  changeId?: string;
};

const DAY_MS = 86_400_000;
/** A change that nobody marked is an old story after this. */
const CHANGE_DAYS = 30;
const QUIET_DAYS = 7;
/** One alone may be a limit of requests. */
const AT_LEAST = 2;
/** Three visits of the home page that did not happen: nobody looks. */
const LATE_MS = 15 * 60_000;
/** How nginx marks a visitor who left before the answer. */
const HUNG_UP = 499;

/** Whether the last visit of the home page is too old to speak of now. */
export const isLate = (probedAt: Date | null, now: Date) => !probedAt || now.getTime() - probedAt.getTime() > LATE_MS;

/** The open alerts of a site, told from what is stored: the page, the overview and the menu count the same ones. What stops visitors comes first. */
export async function alertsOf(siteId: string, deps: Pick<RoundDeps, "compare">, now = new Date()): Promise<Alert[]> {
  const [[about], [zero]] = await Promise.all([
    db.select({ zone: site.timeZone, probedAt: site.probedAt, dropPoints: site.alertDropPoints }).from(site).where(eq(site.id, siteId)),
    db.select({ at: run.finishedAt }).from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "point_zero"), inArray(run.status, ["done", "partial"]))),
  ]);
  if (!about || !zero) return [];
  const [outages, gone, refused, quiet, changes, said] = await Promise.all([isLate(about.probedAt, now) ? [] : outagesOf(siteId), outOfIndex(siteId, about.zone, now), refusedBots(siteId, now), noBots(siteId, about.zone, now), unmarked(siteId, zero.at, now), worseSaid(siteId, about.dropPoints, deps)]);
  // While nobody gets in, bots do not either: that is one alert and not two.
  const isDown = outages.some(({ code }) => code === "outage");
  const bots = isDown ? [] : outages.length ? outages : refused;
  return [...outages.filter(({ code }) => code === "outage"), ...bots, ...said, ...gone, ...quiet, ...changes];
}

/** What a second place did not see is no alert: the website may turn away only us. */
export const isSeenByAll = sql`${siteOutage.second} is distinct from 'no_block_seen'`;

async function outagesOf(siteId: string): Promise<Alert[]> {
  const rows = await db.select().from(siteOutage).where(and(eq(siteOutage.siteId, siteId), isNotNull(siteOutage.confirmedAt), isNull(siteOutage.until), isSeenByAll));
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
    return [{ code: "out_of_index", since: localInstant(first.day, "00:00", zone), isDay: true, raisedAt: end < now ? end : now, values: { page: first.address }, href: `/sites/${siteId}/traffic?part=google` }];
  });
}

/** Confirmed bots that were turned away from pages the app knows, or else got other errors there: a page that is gone, a failure. */
async function refusedBots(siteId: string, now: Date): Promise<Alert[]> {
  const known = db.select({ address: sql`rtrim(${page.address}, '/')` }).from(page).where(eq(page.siteId, siteId));
  const hits = await db
    .select({ at: botHit.at, status: botHit.status })
    .from(botHit)
    .where(and(eq(botHit.siteId, siteId), eq(botHit.verdict, "verified"), eq(botHit.kind, "page"), gte(botHit.status, 400), ne(botHit.status, HUNG_UP), gte(botHit.at, new Date(now.getTime() - DAY_MS)), sql`rtrim(split_part(${botHit.path}, '?', 1), '/') in ${known}`))
    .orderBy(botHit.at);
  const refused = hits.filter(({ status }) => REFUSALS.includes(status!));
  const isRefused = refused.length >= AT_LEAST;
  const told = isRefused ? refused : hits;
  if (told.length < AT_LEAST) return [];
  return [{ code: isRefused ? "bots_refused" : "bot_errors", since: told[0].at, raisedAt: told[AT_LEAST - 1].at, values: { from: "logs", status: 0, problem: "", second: "none", count: told.length }, href: `/sites/${siteId}/traffic?figure=bot_errors` }];
}

/** The logs hold each of the last seven days, and no confirmed bot in them. A day without a log is not a day without bots, and a bot nobody could confirm may have been one. */
async function noBots(siteId: string, zone: string, now: Date): Promise<Alert[]> {
  const today = dayIn(now, zone);
  const from = addDays(today, -QUIET_DAYS);
  const start = localInstant(from, "00:00", zone);
  const [days, [{ last }], doubtful] = await Promise.all([
    db.select({ day: logDay.day }).from(logDay).where(and(eq(logDay.siteId, siteId), lt(logDay.day, today))).orderBy(desc(logDay.day)),
    db.select({ last: max(botHit.at) }).from(botHit).where(and(eq(botHit.siteId, siteId), eq(botHit.verdict, "verified"))),
    db.$count(botHit, and(eq(botHit.siteId, siteId), eq(botHit.verdict, "unverified"), gte(botHit.at, start))),
  ]);
  // How many days up to yesterday the logs hold without a break.
  const gap = days.findIndex(({ day }, i) => day !== addDays(today, -1 - i));
  const held = gap < 0 ? days.length : gap;
  if (held < QUIET_DAYS || doubtful || (last && last >= start)) return [];
  // Nobody ever came: it is so since the logs began, and that day does not move.
  const first = addDays(today, -held);
  return [{ code: "no_bot_visits", since: last ?? localInstant(first, "00:00", zone), isDay: !last, raisedAt: localInstant(last ? addDays(dayIn(last, zone), QUIET_DAYS + 1) : addDays(first, QUIET_DAYS), "00:00", zone), values: { days: QUIET_DAYS }, href: `/sites/${siteId}/traffic?part=bots` }];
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

/** Figures whose drop is an alert. Answers from memory do not follow the website. */
const WATCHED = ["buying_presence", "brand_presence"] as const;
/** `pairs`: where a wrong fact is said. */
type Said = { alert: Pick<Alert, "code" | "values" | "href">; pairs: string[] };
/** What is worse in a measurement than at point zero, by a key that stays from one measurement to the next. */
function worseIn(compared: Compared, siteId: string, dropPoints: number): Map<string, Said> {
  if (compared.state !== "ok") return new Map();
  const drops = WATCHED.flatMap((metric) => compared.figures.filter((one) => one.metric === metric && one.basis === "searched" && one.side === "worse" && Math.round((one.then.hits / one.then.of - one.now.hits / one.now.of) * 1000) >= dropPoints * 10));
  return new Map([
    ...drops.map(({ metric, then, now }): [string, Said] => [`presence ${metric}`, { pairs: [], alert: { code: "presence_down", values: { metric, hits: now.hits, of: now.of, thenHits: then.hits, thenOf: then.of, key: metric }, href: `/sites/${siteId}/ai` } }]),
    ...wrongIn(compared, siteId),
  ]);
}
const wrongIn = (compared: Compared, siteId: string) =>
  compared.state === "ok" ? compared.wrong.map(({ key, platform, value, known, answerId, pairs }): [string, Said] => [`fact ${key}`, { pairs, alert: { code: "wrong_fact", values: { platform, value, known: known ?? "", key }, href: `/sites/${siteId}/ai/answers?answer=${answerId}` } }]) : [];

/** What assistants say worse than at point zero, or wrong for the first time. Each stands once, from the measurement that found it first, until one no longer does. One that nobody read, or that cannot be compared, takes nothing back. */
async function worseSaid(siteId: string, dropPoints: number, { compare }: Pick<RoundDeps, "compare">): Promise<Alert[]> {
  const [zero, ...cycles] = await measuredRuns(siteId);
  const open = new Map<string, { said: Said; first: Measured; from: Measured }>();
  /** Those whose beginning may lie further back. */
  let left: string[] = [];
  /** Pairs that no later measurement read again. Null: there is no later one. */
  let unseen: Set<string> | null = null;
  // shortcut: goes back through every measurement while a question of point zero stays unanswered; keep the figures of each run once there are more than some dozens.
  for (const [i, one] of [...cycles.entries()].reverse()) {
    if (unseen && !left.length && !unseen.size) break;
    const compared = await compare(siteId, zero.id, one.id);
    if (compared.state !== "ok") continue;
    const told = worseIn(compared, siteId, dropPoints);
    const gone = new Set(compared.gone);
    const isUnknown = (said: Said, pairs: Set<string>) => said.pairs.some((pair) => pairs.has(pair));
    // A fact is still wrong where nobody asked again. How far a figure fell only the newest one says.
    const found = [...told].filter(([key, said]) => !open.has(key) && (!unseen || isUnknown(said, unseen)));
    left = left.filter((key) => told.has(key) || isUnknown(open.get(key)!.said, gone));
    for (const key of left) if (told.has(key)) open.get(key)!.first = one;
    for (const [key, said] of found) open.set(key, { said, first: one, from: one });
    left.push(...found.map(([key]) => key));
    // Wrong at point zero, right in between and wrong again.
    if (!unseen && i > 0) for (const [key, said] of wrongIn(await compare(siteId, cycles[i - 1].id, one.id), siteId)) if (!open.has(key)) open.set(key, { said, first: one, from: one });
    unseen = unseen ? unseen.intersection(gone) : gone;
  }
  return [...open.values()].map(({ said: { alert }, first: { at, finishedAt }, from }) => ({ ...alert, since: at, raisedAt: finishedAt ?? at, measuredAt: from.at }));
}
