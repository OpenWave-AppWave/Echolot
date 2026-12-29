import { and, asc, between, desc, eq, inArray, isNotNull, isNull, max, min, ne, notInArray, or, sql } from "drizzle-orm";
import { addDays, dayIn } from "@/lib/days";
import { pageOf } from "@/lib/own-address";
import { phraseOf } from "@/lib/phrases";
import { db } from "@/platform/db/client";
import { WORKING_SCOPES } from "@/platform/db/question-kinds";
import { isHeld } from "@/platform/db/google-schema";
import { servesPlace } from "@/platform/db/listing";
import { finding, followedPhrase, googleSource, phrase, positionReading, run, runStep, searchRow, site, siteChange, type SURFACES, topic } from "@/platform/db/schema";
import { type Baseline, beforeZero, byPlace, courseOf, DAYS_NEEDED, daysBehind, firstReadings, headlineOf, HIT, inFirstTen, leftFirstTen, mediansOf, movedOf, type Place, type Rivals, valueOn, verdictOf, withoutRest } from "./history";
import { NO_LISTING, ON_MAPS, READ_MAPS } from "./place";
import { firstDayOf, pageChanges, readingDay } from "./plan";

export type Surface = (typeof SURFACES)[number];

/** The code of the finding about two of our pages for one phrase, and what it keeps. */
export const RIVAL_CODE = "pages_compete";
export type RivalDetails = Rivals & { followedId: string; phrase: string; topicId: string | null };

/** Every phrase that was ever followed with all it was read with, the point zero of the site and the days its pages changed. */
async function historyOf(siteId: string, surface: Surface) {
  const [found] = await db.select({ zone: site.timeZone, businessType: site.businessType, locationCode: site.locationCode }).from(site).where(eq(site.id, siteId));
  if (!found || (surface === "maps" && !servesPlace(found))) return null;
  const [rows, readings, [zero], changes, firstDay] = await Promise.all([
    db
      .select({ id: followedPhrase.id, phraseId: followedPhrase.phraseId, text: phrase.text, origin: phrase.origin, service: phrase.service, purpose: followedPhrase.purpose, city: followedPhrase.city, core: followedPhrase.core, addedAt: followedPhrase.addedAt, endedAt: followedPhrase.endedAt, topicId: topic.id, topic: topic.question })
      .from(followedPhrase).innerJoin(phrase, eq(phrase.id, followedPhrase.phraseId)).leftJoin(topic, and(eq(topic.id, phrase.topicId), or(isNull(topic.scope), inArray(topic.scope, [...WORKING_SCOPES]))))
      .where(and(eq(followedPhrase.siteId, siteId), surface === "maps" ? ON_MAPS : undefined)).orderBy(desc(followedPhrase.purpose), asc(phrase.text)),
    // shortcut: every day of every phrase is read; about 70 000 rows a year for 200 phrases, take the last weeks and the first ones apart then.
    db.select().from(positionReading).where(and(eq(positionReading.siteId, siteId), eq(positionReading.surface, surface))).orderBy(asc(positionReading.day)),
    db.select({ at: run.createdAt }).from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "point_zero"), ne(run.status, "failed"))).limit(1),
    db.select({ at: siteChange.at }).from(siteChange).where(pageChanges(siteId)),
    firstDayOf(siteId),
  ]);
  const of = Map.groupBy(readings, ({ followedId }) => followedId);
  const changeDays = changes.map(({ at }) => dayIn(at, found.zone)).sort();
  const zeroDay = zero ? dayIn(zero.at, found.zone) : null;
  const phrases = rows.map((one) => {
    const all = of.get(one.id) ?? [];
    // One that was taken up again starts anew from then.
    const since = dayIn(one.addedAt, found.zone);
    const days = all.filter(({ day }) => day >= since);
    /** Read in another place than at point zero: held against its own first readings, and not counted with the others. */
    const isMoved = one.core && !!zero && one.addedAt > zero.at && rows.some(({ id, phraseId, addedAt }) => id !== one.id && phraseId === one.phraseId && addedAt < one.addedAt);
    const read = days.filter(({ problem }) => !problem);
    const before = one.core && zeroDay ? beforeZero(all.filter(({ problem }) => !problem), zeroDay) : null;
    return { ...one, isMoved, days, read, before, first: firstReadings(read, changeDays) };
  });
  return { zone: found.zone, zero: zero ? { at: zero.at, day: zeroDay! } : null, changeDays, firstDay, phrases };
}

/**
 * The phrases that are followed: the value of each, what it is held against and whether it changed. A day that was not read is
 * said, never as a place. Null in Maps for a firm that serves no place.
 */
export async function positionsOf(siteId: string, surface: Surface = "google") {
  const [history, found, [{ pausedAt } = { pausedAt: null }]] = await Promise.all([historyOf(siteId, surface), db.select({ details: finding.details }).from(finding).where(and(eq(finding.siteId, siteId), eq(finding.code, RIVAL_CODE))), db.select({ pausedAt: site.autoPausedAt }).from(site).where(eq(site.id, siteId))]);
  if (!history) return null;
  const { zero, changeDays, firstDay, zone } = history;
  const today = dayIn(new Date(), zone);
  const rivals = new Map(found.map(({ details }) => [(details as RivalDetails).followedId, details as RivalDetails]));
  const phrases = history.phrases.filter(({ endedAt }) => !endedAt).map((one) => {
    const value = valueOn(one.read, today);
    // Before point zero there is nothing to hold a phrase against.
    const baseline: Baseline | null = !zero ? null : one.isMoved ? one.first : (one.before ?? one.first);
    const medians = mediansOf(one.read);
    const behind = daysBehind(one.read, today);
    return {
      ...one,
      /** Of the list of point zero, which is measured already. */
      isFixed: one.core && !!zero,
      last: one.read.at(-1) ?? null,
      /** The newest day, when it was not read. */
      gap: one.days.at(-1)?.problem ? one.days.at(-1)! : null,
      collected: behind.length,
      value,
      /** The first and the last day the value rests on. */
      span: value && { from: behind[0].day, to: behind.at(-1)!.day },
      baseline,
      verdict: value && baseline ? verdictOf(medians, baseline) : null,
      leftOn: value && one.purpose === "offer" ? leftFirstTen(medians) : null,
      rivals: (surface === "google" && rivals.get(one.id)) || null,
    };
  });
  const counted = phrases.filter(({ core, isMoved }) => core && !isMoved);
  return {
    today, zone, zero, changeDays, phrases,
    /** The day since which nothing is read by itself. */
    pausedSince: pausedAt && dayIn(pausedAt, zone),
    headline: {
      ...headlineOf(counted, !!zero, HIT[surface]),
      all: counted.length,
      /** How far the collecting is, while there is no value yet. */
      collected: Math.max(0, ...counted.map(({ collected }) => collected)),
      moved: phrases.filter(({ isMoved }) => isMoved).length,
      later: phrases.filter(({ core }) => !core).length,
    },
    /** The headline of each day that had a reading or lacks one that was due, of the last days a chart can hold. */
    course: withoutRest(courseOf(counted.map(({ read }) => read), addDays(today, 1 - CHART_DAYS), today, HIT[surface]), new Set(phrases.flatMap(({ days }) => days.map(({ day }) => day))), (day) => readingDay(day, firstDay, changeDays) === day),
  };
}
const CHART_DAYS = 60;
/** The core phrases in the first ten of Google: today against point zero, or at two moments. The day of point zero keeps the reference it always has. */
export async function phrasesMoved(siteId: string, between?: { from: Date; to: Date }) {
  if (!between) {
    const now = await positionsOf(siteId);
    return now && movedOf(now.headline);
  }
  const history = await historyOf(siteId, "google");
  if (!history?.zero) return null;
  const { zero, zone, changeDays } = history;
  const [from, to] = [dayIn(between.from, zone), dayIn(between.to, zone)];
  const rows = history.phrases.filter(({ core, isMoved, endedAt }) => core && !isMoved && (!endedAt || endedAt > between.to)).map((one) => {
    const read = one.read.filter(({ day }) => day <= to);
    const [value, place, behind] = [valueOn(read, to), valueOn(read, from), daysBehind(read, from)];
    const then: Baseline | null = place && { kind: "first", place, days: behind.length, from: behind[0].day, to: behind.at(-1)!.day };
    const baseline = from === zero.day ? (one.before ?? firstReadings(read, changeDays)) : then;
    return { value, baseline, verdict: value && baseline ? verdictOf(mediansOf(read), baseline) : null };
  });
  return movedOf(headlineOf(rows, true));
}
export type Positions = NonNullable<Awaited<ReturnType<typeof positionsOf>>>;
export type Followed = Positions["phrases"][number];

/** The core phrases by range as point zero found them. One whose place changed since counts with the place it was read in then. */
export async function beforeOf(siteId: string, at: Date, surface: Surface = "google") {
  const history = await historyOf(siteId, surface);
  const core = history?.phrases.filter(({ core, endedAt, isMoved, before }) => core && (before ? !endedAt || endedAt > at : !endedAt && !isMoved)) ?? [];
  if (!core.length) return null;
  const known = core.flatMap(({ before, first }) => before ?? first ?? []);
  return { ranges: Map.groupBy(known, ({ place }) => place), known: known.length, first: known.filter(({ kind }) => kind === "first").length, all: core.length, collected: Math.max(0, ...core.map(({ read }) => Math.min(DAYS_NEEDED, read.length))) };
}

/** The last reading of Maps passed over the firm, because nothing told which listing is its own. */
export async function hasNoListing(siteId: string) {
  const [last] = await db.select({ code: runStep.errorCode }).from(runStep).innerJoin(run, eq(run.id, runStep.runId)).where(and(eq(run.siteId, siteId), eq(run.kind, "positions"), eq(runStep.key, READ_MAPS), isNotNull(runStep.finishedAt), or(isNull(runStep.errorCode), notInArray(runStep.errorCode, ["already_read", "readings_off"])))).orderBy(desc(run.createdAt)).limit(1);
  return last?.code === NO_LISTING;
}

/** The newest reading of Maps: its day, and where the firm's listing opens when it stood in it for any phrase. Null: never read. */
export async function listingSeen(siteId: string) {
  const read = (await positionsOf(siteId, "maps"))?.phrases.flatMap(({ last }) => last ?? []) ?? [];
  const day = read.map((one) => one.day).sort().at(-1);
  return day ? { day, url: read.find((one) => one.day === day && one.url)?.url ?? null } : null;
}
/** Whether that reading found the firm: what its tutorial counts as done. */
export const listingFound = async (siteId: string) => !!(await listingSeen(siteId))?.url;

/** The phrases of one question that have a value now: whether they stand in the first ten, and with which page of ours on most of the days behind it. */
export async function topicStanding(siteId: string, topicId: string) {
  const now = await positionsOf(siteId);
  return (now?.phrases ?? []).flatMap(({ topicId: of, value, read }) => {
    if (of !== topicId || !value) return [];
    const days = daysBehind(read, now!.today);
    const pages = Map.groupBy(days.flatMap(({ url }) => url ?? []), (url) => pageOf(url));
    return [{ isFirstTen: inFirstTen(value), url: [...pages.values()].find((urls) => urls.length * 2 > days.length)?.at(-1) ?? null }];
  });
}

export type TopicPlaces = { best: Place | null; hits: number; of: number; all: number; collected: number };
/** Of each topic: the best range of its phrases and how many of them stand in the first ten. */
export async function placesByTopic(siteId: string): Promise<{ newest: string | null; topics: Map<string, TopicPlaces> }> {
  const phrases = (await positionsOf(siteId))?.phrases.filter(({ topicId }) => topicId) ?? [];
  const topics = new Map([...Map.groupBy(phrases, ({ topicId }) => topicId!)].map(([id, of]) => {
    const values = of.flatMap(({ value }) => value ?? []);
    return [id, { best: values.sort(byPlace)[0] ?? null, hits: values.filter(inFirstTen).length, of: values.length, all: of.length, collected: Math.max(...of.map(({ collected }) => collected)) }] as const;
  }));
  return { newest: phrases.flatMap(({ last }) => last?.day ?? []).sort().at(-1) ?? null, topics };
}

const CLICK_DAYS = 28;
/**
 * Clicks and impressions of each phrase in the last 28 days that Search Console has. Null: it is not connected. `isShort`: it
 * has fewer days, so nothing is counted. A phrase that is not in the map was not reported: Google leaves out rare ones.
 */
export async function clicksOf(siteId: string) {
  const [source] = await db.select().from(googleSource).where(and(eq(googleSource.siteId, siteId), eq(googleSource.kind, "gsc")));
  if (!isHeld(source)) return null;
  const all = and(eq(searchRow.siteId, siteId), eq(searchRow.scope, "all"));
  const [{ first, last }] = await db.select({ first: min(searchRow.day), last: max(searchRow.day) }).from(searchRow).where(and(all, eq(searchRow.grain, "total")));
  if (!first || !last) return null;
  const from = addDays(last, 1 - CLICK_DAYS);
  const sums = new Map<string, { clicks: number; impressions: number }>();
  if (first <= from)
    for (const row of await db.select({ query: sql<string>`${searchRow.keys}->>0`, clicks: sql<number>`sum(${searchRow.clicks})::int`, impressions: sql<number>`sum(${searchRow.impressions})::int` }).from(searchRow).where(and(all, eq(searchRow.grain, "query"), between(searchRow.day, from, last))).groupBy(sql`1`)) {
      // Search Console tells apart forms that are one phrase here.
      const before = sums.get(phraseOf(row.query));
      sums.set(phraseOf(row.query), { clicks: row.clicks + (before?.clicks ?? 0), impressions: row.impressions + (before?.impressions ?? 0) });
    }
  return { from, to: last, isShort: first > from, sums };
}
export type Clicks = Awaited<ReturnType<typeof clicksOf>>;
