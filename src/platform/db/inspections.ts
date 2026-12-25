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

/** Only a verdict that says so puts a page in the index or out of it; what Google does not say is not checked. */
export const indexState = (verdict: string | null) => (verdict === "PASS" ? "in" : verdict === "FAIL" || verdict === "NEUTRAL" ? "out" : "unknown");

/** An older answer says how the index was, and raises no alert. */
const ALERT_DAYS = 7;
export const isAlert = ({ verdict, day }: { verdict: string | null; day: string | null }, now = new Date()) => indexState(verdict) === "out" && day !== null && day >= new Date(now.getTime() - ALERT_DAYS * 86_400_000).toISOString().slice(0, 10);

/** How many studied pages a recent inspection did not find in the index, while Search Console is read. */
export async function pagesOutOfIndex(siteId: string) {
  const [source] = await db.select({ state: siteSource.state }).from(siteSource).where(and(eq(siteSource.siteId, siteId), eq(siteSource.kind, "gsc")));
  if (source?.state !== "connected") return 0;
  return (await inspectionsOf(siteId)).filter((one) => isAlert(one)).length;
}
