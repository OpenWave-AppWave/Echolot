import { and, count, eq, gte, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { addDays, dayIn } from "@/lib/days";
import { localInstant } from "@/lib/local-time";
import { db } from "@/platform/db/client";
import { followedPhrase, phrase, run, runPlan, site } from "@/platform/db/schema";
import { planRun } from "@/platform/runs/start-run";
import { StepError } from "@/platform/runs/steps";
import { placeOf } from "./place";

const FROM = "06:00";

/** The hourly look: every site with phrases to follow has its next reading planned, one a day, from six in the morning where the site is. */
export async function planPositions(now = new Date()) {
  await followTheFirm();
  const active = db.select({ id: followedPhrase.siteId }).from(followedPhrase).where(isNull(followedPhrase.endedAt));
  const planned = db.select({ id: runPlan.siteId }).from(runPlan).where(eq(runPlan.kind, "positions"));
  const sites = await db.select({ id: site.id, zone: site.timeZone }).from(site).where(and(inArray(site.id, active), sql`${site.id} not in ${planned}`));
  for (const { id, zone } of sites) {
    const today = dayIn(now, zone);
    const [{ runs }] = await db.select({ runs: count() }).from(run).where(and(eq(run.siteId, id), eq(run.kind, "positions"), gte(run.createdAt, localInstant(today, "00:00", zone))));
    const morning = localInstant(runs ? addDays(today, 1) : today, FROM, zone);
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
