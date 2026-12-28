import { and, desc, eq, inArray, lte } from "drizzle-orm";
import { db } from "@/platform/db/client";
import type { ListingNow, Profile } from "@/platform/db/listing";
import { MEASUREMENTS, run, siteProbe } from "@/platform/db/schema";
import { ourListings, reviewsOf } from "./checks";
import { outsideOf } from "./material";
import type { Listing } from "./reads";

const profileOf = (one: Listing): Profile => {
  const isNumber = /^\d+$/.test(one.id ?? "");
  return {
    cid: isNumber ? one.id : null, placeId: isNumber ? null : one.id, title: one.title, category: one.category, more: one.more, services: null,
    hasDescription: one.hasDescription, hasHours: one.hasHours, phone: one.phone, address: one.street, url: one.host && `https://${one.host}/`, photos: null, rating: one.rating, votes: one.reviews,
  };
};

/** What the newest measurement that began by `until` knows of the firm's listings. Null: none looked for them. No listing in the list: none was found. */
export async function listingNow(siteId: string, until = new Date()): Promise<ListingNow | null> {
  const [last] = await db
    .select({ runId: siteProbe.runId, at: siteProbe.at })
    .from(siteProbe).innerJoin(run, eq(run.id, siteProbe.runId))
    .where(and(eq(siteProbe.siteId, siteId), eq(siteProbe.kind, "listing"), eq(siteProbe.address, "own"), inArray(run.kind, [...MEASUREMENTS]), lte(siteProbe.at, until)))
    .orderBy(desc(siteProbe.at)).limit(1);
  const outside = last && (await outsideOf(siteId, last.runId))?.outside;
  if (!outside || (!outside.own?.facts && !outside.named?.facts)) return null;
  const { listing, around, counted, median, ratingMedian } = reviewsOf(outside);
  const others = ourListings(outside).filter(({ id }) => id !== listing?.id);
  return { at: last.at, listings: [...(listing ? [listing] : []), ...others].map(profileOf), median, ratingMedian, counted: { votes: counted, rating: around?.ratings?.length ?? 0 } };
}
