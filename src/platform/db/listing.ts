import { and, count, desc, eq, isNotNull, isNull, like, lte, or, sql } from "drizzle-orm";
import { db, type Tx } from "./client";
import { review, run, site, siteProbe } from "./schema";

// The firm's listing on Google Maps and its reviews, as they were read last.

/** Google Maps mean something only to a firm that customers look for in its city. */
export const servesPlace = ({ businessType, locationCode }: Pick<typeof site.$inferSelect, "businessType" | "locationCode">) => businessType === "local_service" && locationCode !== null;
/** The same for the database. */
export const SERVES_PLACE = and(eq(site.businessType, "local_service"), isNotNull(site.locationCode));

/** A listing. Null anywhere: not read, or the provider does not say. Empty: the listing has none. */
export type Profile = {
  cid: string | null; placeId: string | null; title: string; category: string | null; more: string[] | null; services: string[] | null;
  hasDescription: boolean | null; hasHours: boolean | null; phone: string | null; address: string | null; url: string | null;
  photos: number | null; rating: number | null; votes: number | null;
};
/** What an audit knows of the firm's own listings, the main one first, and of others of its category in its city. */
export type ListingNow = { at: Date; listings: Profile[]; /** Of review counts. */ median: number | null; ratingMedian: number | null; /** How many others each stands on. */ counted: { votes: number; rating: number } };

/** The probe of the own listing, and of a firm that leads Maps: `profile 1` to `profile 3`. */
export const OWN_PROFILE = "profile own";
export const leaderProfile = (rank: number) => `profile ${rank}`;
/** The probe of a reading of reviews: what was counted at its end. */
export const REVIEWS_READ = "reviews";
export type ReviewsRead = { hits: number; of: number; /** ISO; null: there is none. */ newest: string | null };

/** The own listing at each reading, the newest first, and the firms that led Maps at the newest one that has them. */
export async function profilesOf(siteId: string): Promise<{ own: { profile: Profile; at: Date }[]; /** What was counted at each reading of its reviews, the newest first. */ reviews: (ReviewsRead & { at: Date })[]; leaders: { rank: number; profile: Profile; at: Date }[] }> {
  const rows = await db
    .select({ runId: siteProbe.runId, address: siteProbe.address, facts: siteProbe.facts, at: siteProbe.at })
    .from(siteProbe)
    .innerJoin(run, eq(run.id, siteProbe.runId))
    .where(and(eq(siteProbe.siteId, siteId), eq(siteProbe.kind, "listing"), eq(run.kind, "listing"), or(like(siteProbe.address, "profile %"), eq(siteProbe.address, REVIEWS_READ)), isNull(siteProbe.problem)))
    .orderBy(desc(siteProbe.at));
  const all = rows.map(({ facts, ...row }) => ({ ...row, profile: facts as Profile }));
  // Of two listings another may come first one day, and its past is not the past of this one.
  const main = all.find(({ address }) => address === OWN_PROFILE)?.profile;
  const read = all.filter(({ address, profile }) => address !== OWN_PROFILE || (profile.cid ? profile.cid === main!.cid : profile.placeId === main!.placeId));
  const ofMain = new Set(read.filter(({ address }) => address === OWN_PROFILE).map(({ runId }) => runId));
  const led = read.filter(({ address }) => address !== OWN_PROFILE && address !== REVIEWS_READ);
  return {
    own: read.filter(({ address }) => address === OWN_PROFILE).map(({ profile, at }) => ({ profile, at })),
    reviews: rows.filter(({ runId, address }) => address === REVIEWS_READ && ofMain.has(runId)).map(({ facts, at }) => ({ ...(facts as ReviewsRead), at })),
    leaders: led.filter(({ runId }) => runId === led[0].runId).map(({ address, profile, at }) => ({ rank: Number(address.slice("profile ".length)), profile, at })).sort((a, b) => a.rank - b.rank),
  };
}

/** The reviews the newest reading reached and Google still shows. An older one is not read again, so nobody knows whether it was answered since. */
const isHeld = (siteId: string) => and(eq(review.siteId, siteId), isNull(review.goneAt), sql`${review.at} >= (select min(one.at) from review one where one.site_id = ${siteId} and one.read_at = (select max(two.read_at) from review two where two.site_id = ${siteId}))`);
/** The newest first. */
export const heldReviews = (siteId: string, on: Pick<Tx, "select"> = db) => on.select().from(review).where(isHeld(siteId)).orderBy(desc(review.at), review.reviewId);
export type Review = Awaited<ReturnType<typeof heldReviews>>[number];

/** One or two stars. */
export const LOW = 2;
/** The reviews nobody answered. Null: reviews were never read. */
export async function waitingReviews(siteId: string): Promise<{ all: number; low: number; readAt: Date; rawResponseId: string | null } | null> {
  const [[last], [waits]] = await Promise.all([
    db.select({ readAt: review.readAt, rawResponseId: review.rawResponseId }).from(review).where(eq(review.siteId, siteId)).orderBy(desc(review.readAt)).limit(1),
    db.select({ all: count(), low: count(sql`case when ${lte(review.rating, LOW)} then 1 end`) }).from(review).where(and(isHeld(siteId), isNull(review.ownerAnswer))),
  ]);
  return last ? { all: waits.all, low: waits.low, ...last } : null;
}
