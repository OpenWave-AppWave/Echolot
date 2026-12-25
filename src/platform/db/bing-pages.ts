import { and, asc, desc, eq, gt, isNotNull, isNull, lt, lte, max, or, sql } from "drizzle-orm";
import { isSameTitle, isTodays } from "@/lib/text";
import { db } from "./client";
import { bingFeed, bingPage, bingSource, bingTitle, page, siteChange, siteProbe, user } from "./schema";

/** A word of Bing that nobody has renewed says nothing any more. */
export const BING_HOLDS_MS = 14 * 86_400_000;
/** So does a title that a person copied from its panel. */
export const TITLE_HOLDS_MS = 90 * 86_400_000;
/** The pages that sell: each of them has to be current. */
export const OFFER_KINDS = ["offer", "pricing"] as const;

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

/** The last moment of the day of a visit: 24 hours on, as the offset of that day is not kept. */
const endOfDay = (at: Date) => new Date(at.getTime() + 86_400_000);

/** `other`: neither today's title nor one the page had before. `untold`: nobody knows, because the API of Bing gives no title. */
export type CopyState = "current" | "old" | "other" | "untold";

/**
 * What is known, at a moment, of the copy Bing holds of each studied page. Null: Bing was not connected then. That a copy is
 * current only a person can say, who copied the title from the panel of Bing. That it is old also the last visit of Bing
 * proves, when the page still had another title after it.
 */
export async function bingCopies(siteId: string, until: Date) {
  const ago = (ms: number) => new Date(until.getTime() - ms);
  const [source, pages, readings, titles, changes] = await Promise.all([
    bingSourceOf(siteId),
    db.select({ pageId: page.id, address: page.address, kind: page.kind }).from(page).where(and(eq(page.siteId, siteId), eq(page.studied, true))).orderBy(page.address),
    db.selectDistinctOn([bingPage.pageId]).from(bingPage).where(and(eq(bingPage.siteId, siteId), lte(bingPage.readAt, until), gt(bingPage.readAt, ago(BING_HOLDS_MS)))).orderBy(bingPage.pageId, desc(bingPage.readAt)),
    db.selectDistinctOn([bingTitle.pageId], { pageId: bingTitle.pageId, at: bingTitle.at, by: user.name, said: bingTitle.said, today: bingTitle.today }).from(bingTitle).innerJoin(user, eq(user.id, bingTitle.by)).where(and(eq(bingTitle.siteId, siteId), lte(bingTitle.at, until))).orderBy(bingTitle.pageId, desc(bingTitle.at)),
    db.select({ pageId: siteChange.pageId, at: siteChange.at, before: siteChange.before, after: siteChange.after }).from(siteChange).where(and(eq(siteChange.siteId, siteId), eq(siteChange.field, "title"), isNotNull(siteChange.pageId), lte(siteChange.at, until))).orderBy(asc(siteChange.at)),
  ]);
  if (!(source?.confirmedAt && source.confirmedAt <= until) && !readings.length && !titles.length) return null;
  return Promise.all(pages.map(async (one) => {
    const [reading, copied] = [readings, titles].map((all) => all.find(({ pageId }) => pageId === one.pageId)) as [(typeof readings)[number] | undefined, (typeof titles)[number] | undefined];
    const its = changes.filter(({ pageId }) => pageId === one.pageId);
    const lastCrawl = reading?.lastCrawl ?? null;
    const known = (state: CopyState, said: string | null = null, today: string | null = null, reading: { rawResponseId: string | null; readAt: Date } | null = null) => ({ ...one, state, said, today, /** The answer of Bing that proves it. */ reading, copied: copied ?? null });
    if (copied && copied.at > ago(TITLE_HOLDS_MS) && !its.some(({ at }) => at > copied.at)) {
      const { said, today } = copied;
      // The page's own history decides first: a loose match must not let a title it had before pass for today's.
      const before = its.flatMap((one) => one.before ?? []).filter((one) => !isSameTitle(one, today));
      const was = before.some((one) => isSameTitle(said, one));
      if (isSameTitle(said, today) || (!was && isTodays(said, today) && !before.some((one) => isTodays(said, one)))) return known("current", said, today);
      // After another visit nobody knows what Bing shows.
      if (!lastCrawl || endOfDay(lastCrawl) <= copied.at) return known(was || (!isTodays(said, today) && before.some((one) => isTodays(said, one))) ? "old" : "other", said, today);
    }
    // What Bing got with an error is no copy.
    if (!reading || !lastCrawl || (reading.status !== null && reading.status >= 400)) return known("untold");
    // Bing may give the day of a visit and no time, so the visit counts as late as that day goes.
    const crawledBy = endOfDay(lastCrawl);
    const [next, last] = [its.find(({ at }) => at > crawledBy), its.at(-1)];
    if (!next?.before || !last?.after || isTodays(next.before, last.after)) return known("untold");
    // A look that found the page as it was keeps no facts. Between it and the next one the title changed at an unknown moment.
    const [{ at }] = await db.select({ at: max(siteProbe.at) }).from(siteProbe).where(and(eq(siteProbe.pageId, one.pageId), eq(siteProbe.kind, "page"), eq(siteProbe.agent, "browser"), lt(siteProbe.at, next.at), or(sql`${siteProbe.facts}->>'page' is not null`, and(eq(siteProbe.facts, {}), isNull(siteProbe.problem)))));
    return at && crawledBy < at ? known("old", next.before, last.after, { rawResponseId: reading.rawResponseId, readAt: reading.readAt }) : known("untold");
  }));
}
export type BingCopies = NonNullable<Awaited<ReturnType<typeof bingCopies>>>;
