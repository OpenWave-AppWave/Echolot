import { and, count, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { plain } from "@/lib/text";
import type { Result } from "@/platform/auth/access";
import { db, type Tx } from "@/platform/db/client";
import { followedPhrase, phrase, PURPOSES, run, site } from "@/platform/db/schema";
import { planRun } from "@/platform/runs/start-run";
import { StepError } from "@/platform/runs/steps";
import { MOST } from "./limits";
import { placeOf } from "./place";

export const CHOICE = z.array(z.object({ id: z.uuid(), purpose: z.enum(PURPOSES) })).min(1).max(MOST);
/** How many phrases of the offer are read in Maps too. */
const MOST_ON_MAPS = 20;

const activeOf = (siteId: string) => and(eq(followedPhrase.siteId, siteId), isNull(followedPhrase.endedAt));
/** Point zero that is under way counts too: from then on the list it stands on does not change. */
const hasPointZero = async (tx: Tx, siteId: string) => (await tx.$count(run, and(eq(run.siteId, siteId), eq(run.kind, "point_zero"), ne(run.status, "failed")))) > 0;
/** Taken by the start of a measurement too, so that a list never changes while point zero begins. */
const lock = (tx: Tx, siteId: string) => tx.select().from(site).where(eq(site.id, siteId)).for("no key update");

/** Follows the chosen phrases from now on. Those followed already stay as they are. */
export async function follow(siteId: string, userId: string, chosen: z.infer<typeof CHOICE>): Promise<Result> {
  let place: Awaited<ReturnType<typeof placeOf>>;
  try {
    place = await placeOf(siteId);
  } catch (error) {
    if (error instanceof StepError) return { ok: false, error: "place_unknown" };
    throw error;
  }
  if (!place) return { ok: false, error: "place_unknown" };
  const { country, language, city, locationCode } = place;
  return db.transaction(async (tx): Promise<Result> => {
    const [held] = await lock(tx, siteId);
    if (!held) return { ok: false, error: "site_gone" };
    // The profile changed while the provider was asked where the city is.
    if (held.country !== country || held.language !== language || (held.locationCode ?? locationCode) !== locationCode) return { ok: false, error: "phrases_changed" };
    const active = await tx.select({ phraseId: followedPhrase.phraseId, text: phrase.text, onMaps: followedPhrase.onMaps }).from(followedPhrase).innerJoin(phrase, eq(phrase.id, followedPhrase.phraseId)).where(activeOf(siteId));
    const wanted = new Map(chosen.map(({ id, purpose }) => [id, purpose]));
    for (const { phraseId } of active) wanted.delete(phraseId);
    if (!wanted.size) return { ok: true };
    const rows = await tx.select({ id: phrase.id, text: phrase.text }).from(phrase).where(and(eq(phrase.siteId, siteId), eq(phrase.country, country), eq(phrase.language, language), inArray(phrase.id, [...wanted.keys()])));
    if (rows.length !== wanted.size) return { ok: false, error: "phrases_changed" };
    // Two that differ by Polish letters only would count one place twice.
    const known = new Set(active.map(({ text }) => plain(text)));
    const byId = new Map(rows.map((one) => [one.id, one]));
    const fresh = [...wanted.keys()].filter((id) => !known.has(plain(byId.get(id)!.text)) && known.add(plain(byId.get(id)!.text)));
    if (active.length + fresh.length > MOST) return { ok: false, error: "too_many_phrases" };
    if (!fresh.length) return { ok: true };
    const [{ ever }] = await tx.select({ ever: count() }).from(followedPhrase).where(eq(followedPhrase.siteId, siteId));
    const core = !(ever > 0 && (await hasPointZero(tx, siteId)));
    let left = MOST_ON_MAPS - active.filter(({ onMaps }) => onMaps).length;
    const values = fresh.map((phraseId) => {
      const purpose = wanted.get(phraseId)!;
      return { phraseId, siteId, purpose, city, locationCode, core, onMaps: purpose === "offer" && left-- > 0, addedBy: userId };
    });
    // One that was followed here before goes on in the same row, from now.
    await tx.insert(followedPhrase).values(values).onConflictDoUpdate({
      target: [followedPhrase.phraseId, followedPhrase.locationCode],
      set: { purpose: sql`excluded.purpose`, city: sql`excluded.city`, core: sql`excluded.core`, onMaps: sql`excluded.on_maps`, addedBy: sql`excluded.added_by`, addedAt: sql`now()`, endedAt: null },
    });
    await planRun(tx, siteId, "positions", new Date());
    return { ok: true };
  });
}

/** Stops reading a phrase; what was read stays. One of the list of point zero cannot be stopped after it. */
export async function stopFollowing(siteId: string, followedId: string): Promise<Result> {
  return db.transaction(async (tx): Promise<Result> => {
    if (!(await lock(tx, siteId)).length) return { ok: false, error: "site_gone" };
    const [found] = await tx.select().from(followedPhrase).where(and(eq(followedPhrase.id, followedId), activeOf(siteId)));
    if (!found) return { ok: true };
    if (found.core && (await hasPointZero(tx, siteId))) return { ok: false, error: "phrase_is_core" };
    await tx.update(followedPhrase).set({ endedAt: sql`now()` }).where(eq(followedPhrase.id, followedId));
    return { ok: true };
  });
}
