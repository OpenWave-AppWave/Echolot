import { and, desc, eq } from "drizzle-orm";
import { db } from "./client";
import { bingFeed, bingPage, bingSource, page } from "./schema";

/** The last word of Bing about each studied page of a site. A page nobody asked about has none. */
export const bingPagesOf = (siteId: string) =>
  db
    .selectDistinctOn([page.address], { pageId: page.id, address: page.address, readAt: bingPage.readAt, discovered: bingPage.discovered, lastCrawl: bingPage.lastCrawl, status: bingPage.status, rawResponseId: bingPage.rawResponseId })
    .from(page)
    .leftJoin(bingPage, eq(bingPage.pageId, page.id))
    .where(and(eq(page.siteId, siteId), eq(page.studied, true)))
    .orderBy(page.address, desc(bingPage.day));
export type BingPage = Awaited<ReturnType<typeof bingPagesOf>>[number];

/** Null: there is no data. Whether a page is in the index Bing does not say, so nothing here does. */
export function bingState({ readAt, discovered, lastCrawl, status }: Pick<BingPage, "readAt" | "discovered" | "lastCrawl" | "status">): "unknown" | "unvisited" | "visited" | "refused" | null {
  if (!readAt) return null;
  if (lastCrawl) return status !== null && status >= 400 ? "refused" : "visited";
  return discovered ? "unvisited" : "unknown";
}

/** How a site's Bing is read, without the key: that column leaves the database only to ask Bing. */
export async function bingSourceOf(siteId: string) {
  const { siteUrl, confirmedAt, confirmedBy, dataUntil, retryAt, quotaDay, quotaMonth, quotaReadAt, submitSince, feedsReadAt } = bingSource;
  const [found] = await db.select({ siteUrl, confirmedAt, confirmedBy, dataUntil, retryAt, quotaDay, quotaMonth, quotaReadAt, submitSince, feedsReadAt }).from(bingSource).where(eq(bingSource.siteId, siteId));
  return found ?? null;
}

/** The sitemaps submitted in Bing. An empty list is an answer only once `feedsReadAt` of the source says it was read. */
export const bingFeedsOf = (siteId: string) => db.select().from(bingFeed).where(eq(bingFeed.siteId, siteId)).orderBy(bingFeed.url);
