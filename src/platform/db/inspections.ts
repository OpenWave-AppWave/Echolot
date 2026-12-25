import { and, desc, eq } from "drizzle-orm";
import { db } from "./client";
import { page, pageInspection, siteSource } from "./schema";

/** The last inspection of each studied page of a site. A page nobody inspected has none. */
export const inspectionsOf = (siteId: string) =>
  db
    .selectDistinctOn([page.address], { pageId: page.id, address: page.address, day: pageInspection.day, verdict: pageInspection.verdict, coverage: pageInspection.coverage, lastCrawl: pageInspection.lastCrawl, canonical: pageInspection.canonical })
    .from(page)
    .leftJoin(pageInspection, eq(pageInspection.pageId, page.id))
    .where(and(eq(page.siteId, siteId), eq(page.studied, true)))
    .orderBy(page.address, desc(pageInspection.day));

/** How many studied pages Google's last inspection did not find in its index, while Search Console is read. */
export async function pagesOutOfIndex(siteId: string) {
  const [source] = await db.select({ state: siteSource.state }).from(siteSource).where(and(eq(siteSource.siteId, siteId), eq(siteSource.kind, "gsc")));
  if (source?.state !== "connected") return 0;
  return (await inspectionsOf(siteId)).filter(({ verdict }) => verdict !== null && verdict !== "PASS").length;
}
