import { and, count, eq, gte, inArray, isNotNull, isNull, max, min, or, sql } from "drizzle-orm";
import { addDays, dayIn } from "@/lib/days";
import { localInstant } from "@/lib/local-time";
import { db } from "@/platform/db/client";
import { followedPhrase, phrase, positionReading, run, site, siteChange } from "@/platform/db/schema";
import { planRun } from "@/platform/runs/start-run";
import { StepError } from "@/platform/runs/steps";
import { placeOf } from "./place";

const FROM = "06:00";

/** Readings are daily for so many days from the first one of the site, and for so many after a change on the website. */
const DAILY_DAYS = 7;
const MONDAY_AND_THURSDAY = [1, 4];

/** The first day from `from` on which positions are read. `first`: the day of the first reading of the site; `changes`: the days its pages changed. */
export function readingDay(from: string, first: string | null, changes: string[]): string {
  const isDue = (day: string) =>
    !first || day < addDays(first, DAILY_DAYS) || changes.some((at) => day > at && day <= addDays(at, DAILY_DAYS)) || MONDAY_AND_THURSDAY.includes(new Date(`${day}T12:00:00Z`).getUTCDay());
  let day = from;
  while (!isDue(day)) day = addDays(day, 1);
  return day;
}

/** The changes that bring daily readings and mark the charts: of a studied page, and more than a date that moved alone. */
export const pageChanges = (siteId: string) => and(eq(siteChange.siteId, siteId), isNotNull(siteChange.pageId), sql`${siteChange.field} is distinct from 'date'`);

/** The day of the first reading of a site, in Google or in Maps. */
export async function firstDayOf(siteId: string) {
  const [{ first }] = await db.select({ first: min(positionReading.day) }).from(positionReading).where(and(eq(positionReading.siteId, siteId), isNull(positionReading.problem)));
  return first;
}

/**
 * The hourly look: every site with phrases to follow has its next reading planned, at most one a day, from six in the morning
 * where the site is. Of two times the earlier stays, so a change on the website brings a planned reading forward.
 */
export async function planPositions(now = new Date()) {
  await followTheFirm();
  const active = db.select({ id: followedPhrase.siteId }).from(followedPhrase).where(isNull(followedPhrase.endedAt));
  const sites = await db.select({ id: site.id, zone: site.timeZone }).from(site).where(inArray(site.id, active));
  for (const { id, zone } of sites) {
    const today = dayIn(now, zone);
    const [[{ runs }], first, changes] = await Promise.all([
      db.select({ runs: count() }).from(run).where(and(eq(run.siteId, id), eq(run.kind, "positions"), gte(run.createdAt, localInstant(today, "00:00", zone)))),
      firstDayOf(id),
      // One day more than counts, and one for the hours of the zone.
      db.selectDistinct({ at: siteChange.at }).from(siteChange).where(and(pageChanges(id), gte(siteChange.at, new Date(now.getTime() - (DAILY_DAYS + 2) * 86_400_000)))),
    ]);
    const day = readingDay(runs ? addDays(today, 1) : today, first, changes.map(({ at }) => dayIn(at, zone)));
    const morning = localInstant(day, FROM, zone);
    await planRun(db, id, "positions", morning > now ? morning : now);
  }
}

/**
 * A firm whose city was changed is read where it is now. Positions of two places are not compared, so its phrases start anew.
 * shortcut: a changed country or language keeps the old phrases as they were, until somebody chooses new ones.
 */
async function followTheFirm() {
  const moved = await db
    .selectDistinct({ siteId: site.id })
    .from(followedPhrase).innerJoin(site, eq(site.id, followedPhrase.siteId)).innerJoin(phrase, eq(phrase.id, followedPhrase.phraseId))
    .where(and(isNull(followedPhrase.endedAt), isNotNull(site.confirmedAt), eq(phrase.country, site.country), eq(phrase.language, site.language),
      or(sql`${site.locationCode} <> ${followedPhrase.locationCode}`, and(isNull(site.locationCode), isNotNull(followedPhrase.city)))));
  for (const { siteId } of moved) {
    let place;
    try {
      place = await placeOf(siteId);
    } catch (error) {
      // Looked at again in an hour.
      if (error instanceof StepError) continue;
      throw error;
    }
    if (!place) continue;
    const { locationCode, city, country, language } = place;
    await db.transaction(async (tx) => {
      const [held] = await tx.select().from(site).where(eq(site.id, siteId)).for("no key update");
      // Changed once more meanwhile: the next look sees it.
      if (!held || held.city !== city || held.country !== country || held.language !== language) return;
      const texts = tx.select({ id: phrase.id }).from(phrase).where(and(eq(phrase.siteId, siteId), eq(phrase.country, country), eq(phrase.language, language)));
      const ended = await tx.update(followedPhrase).set({ endedAt: sql`now()` }).where(and(eq(followedPhrase.siteId, siteId), isNull(followedPhrase.endedAt), inArray(followedPhrase.phraseId, texts), sql`${followedPhrase.locationCode} <> ${locationCode}`)).returning();
      if (!ended.length) return;
      await tx
        .insert(followedPhrase)
        .values(ended.map(({ phraseId, purpose, core, onMaps, addedBy }) => ({ phraseId, siteId, purpose, core, onMaps, addedBy, city, locationCode })))
        .onConflictDoUpdate({ target: [followedPhrase.phraseId, followedPhrase.locationCode], set: { purpose: sql`excluded.purpose`, core: sql`excluded.core`, onMaps: sql`excluded.on_maps`, city: sql`excluded.city`, addedAt: sql`now()`, endedAt: null } });
    });
  }
}

const LIST_DAYS = 30;
/**
 * Plans the next list of new topics, a month after the last one. The first is paid, so a person starts it, and later ones
 * come only while an admin lets the app measure by itself. A list of one typed topic does not move the date.
 */
export async function planKeywords(now = new Date()) {
  const sites = await db
    .select({ id: site.id, zone: site.timeZone, last: max(run.createdAt) })
    .from(site).innerJoin(run, and(eq(run.siteId, site.id), eq(run.kind, "keywords"), sql`not ${run.parameters} ? 'topic'`))
    .where(and(isNotNull(site.confirmedAt), isNotNull(site.measureSince), isNull(site.autoPausedAt))).groupBy(site.id);
  for (const { id, zone, last } of sites) {
    const morning = localInstant(addDays(dayIn(last!, zone), LIST_DAYS), FROM, zone);
    await planRun(db, id, "keywords", morning > now ? morning : now);
  }
}
