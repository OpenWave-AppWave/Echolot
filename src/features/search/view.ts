import { and, asc, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import { addDays, dayIn } from "@/lib/days";
import { db } from "@/platform/db/client";
import { followedPhrase, phrase, positionReading, run, site } from "@/platform/db/schema";

/** A place in Google moves from day to day, so it speaks after seven days that were read, within two weeks. */
export const DAYS_NEEDED = 7;
const WITHIN_DAYS = 14;

/** The phrases that are followed, with the last reading of each. A day that was not read is said beside it, never as a place. */
export async function positionsOf(siteId: string, now = new Date()) {
  const [found] = await db.select({ zone: site.timeZone }).from(site).where(eq(site.id, siteId));
  if (!found) return null;
  const today = dayIn(now, found.zone);
  const [phrases, [zero]] = await Promise.all([
    db
      .select({ id: followedPhrase.id, text: phrase.text, origin: phrase.origin, service: phrase.service, purpose: followedPhrase.purpose, city: followedPhrase.city, core: followedPhrase.core })
      .from(followedPhrase).innerJoin(phrase, eq(phrase.id, followedPhrase.phraseId))
      .where(and(eq(followedPhrase.siteId, siteId), isNull(followedPhrase.endedAt))).orderBy(desc(followedPhrase.purpose), asc(phrase.text)),
    db.select({ id: run.id }).from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "point_zero"), ne(run.status, "failed"))).limit(1),
  ]);
  // shortcut: every day of every phrase is read; about 70 000 rows a year for 200 phrases, take the last weeks and the newest place apart then.
  const rows = phrases.length ? await db.select().from(positionReading).where(and(inArray(positionReading.followedId, phrases.map(({ id }) => id)), eq(positionReading.surface, "google"))).orderBy(desc(positionReading.day)) : [];
  const of = Map.groupBy(rows, ({ followedId }) => followedId);
  return {
    today,
    phrases: phrases.map(({ core, ...one }) => {
      const days = of.get(one.id) ?? [];
      const read = days.filter(({ problem }) => !problem);
      return { ...one, /** Of the list of point zero, which is measured already. */ isFixed: core && !!zero, last: read[0] ?? null, /** The newest day, when it was not read. */ gap: days[0]?.problem ? days[0] : null, days: Math.min(DAYS_NEEDED, read.filter(({ day }) => day > addDays(today, -WITHIN_DAYS)).length) };
    }),
  };
}
export type Followed = NonNullable<Awaited<ReturnType<typeof positionsOf>>>["phrases"][number];
