import { eq } from "drizzle-orm";
import { cache } from "react";
import { db, withoutQueryValues } from "@/platform/db/client";
import { site } from "@/platform/db/schema";
import { type AnalyticsTraffic, analyticsTraffic, type SearchTraffic, searchTraffic, sourceOf } from "../traffic";

/** What the traffic page shows of Google, read once per request: its first view and its parts say the same. */
export const readTraffic = cache(async (siteId: string) => {
  const [gsc, ga4, search, analytics, [about]] = await withoutQueryValues(Promise.all([
    sourceOf(siteId, "gsc"),
    sourceOf(siteId, "ga4"),
    searchTraffic(siteId),
    analyticsTraffic(siteId),
    db.select({ id: site.id, host: site.host, basePath: site.basePath, displayUrl: site.displayUrl, timeZone: site.timeZone }).from(site).where(eq(site.id, siteId)),
  ]));
  return { gsc, ga4, search, analytics, about };
});

const hasAny = (days?: { value: number }[]) => !!days?.some(({ value }) => value > 0);
/** Which days of Google the page draws: sessions from AI, without any the clicks. Null: neither, and a row of empty days is no picture. */
export const pictureOf = (analytics: Pick<AnalyticsTraffic, "days"> | null, search: Pick<SearchTraffic, "clicksDaily"> | null) => (hasAny(analytics?.days) ? "sessions" : hasAny(search?.clicksDaily) ? "clicks" : null);
export async function trafficPicture(siteId: string) {
  const { analytics, search } = await readTraffic(siteId);
  return pictureOf(analytics, search);
}
