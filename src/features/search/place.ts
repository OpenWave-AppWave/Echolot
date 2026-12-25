import { and, eq, isNotNull } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { followedPhrase, site } from "@/platform/db/schema";
import { placesOf } from "@/platform/providers/dataforseo";

/** Where the firm's customers search: its city, or the whole country. Null: the provider does not know the country. */
export async function placeOf(siteId: string) {
  const [found] = await db.select({ city: site.city, locationCode: site.locationCode, country: site.country, language: site.language }).from(site).where(eq(site.id, siteId));
  if (!found?.country || !found.language) return null;
  const { country, language } = found;
  const countryCode = (await placesOf(country))?.code;
  if (countryCode === undefined) return null;
  // The city counts only once the provider's list knows it.
  return found.locationCode === null ? { country, language, countryCode, city: null, locationCode: countryCode } : { country, language, countryCode, city: found.city, locationCode: found.locationCode };
}

/** Google Maps mean something only to a firm that customers look for in its city. */
export const servesPlace = ({ businessType, locationCode }: Pick<typeof site.$inferSelect, "businessType" | "locationCode">) => businessType === "local_service" && locationCode !== null;
/** Phrases read in Maps: from the middle of a city, never of a country. */
export const ON_MAPS = and(eq(followedPhrase.onMaps, true), isNotNull(followedPhrase.city));
/** The step that reads them, and what it ends with when nothing tells which listing is the firm's. */
export const READ_MAPS = "read_maps";
export const NO_LISTING = "no_listing";
