import { and, desc, eq } from "drizzle-orm";
import { db } from "./client";
import { page, pageInspection } from "./schema";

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

/** The last inspection of one page; null when nobody inspected it. */
export const inspectionOf = async (pageId: string) => (await db.select({ day: pageInspection.day, verdict: pageInspection.verdict }).from(pageInspection).where(eq(pageInspection.pageId, pageId)).orderBy(desc(pageInspection.day)).limit(1))[0] ?? null;
