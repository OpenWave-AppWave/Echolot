import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Result } from "@/platform/auth/access";
import { bingSourceOf, OFFER_KINDS } from "@/platform/db/bing-pages";
import { db } from "@/platform/db/client";
import { bingTitle, page, siteProbe } from "@/platform/db/schema";

/** The page has to have been read within this time: its title is held against the one Bing shows on the same day. */
const READ_MS = 24 * 3_600_000;

/** Keeps the title that a member copied from the panel of Bing, beside the one of the page itself. What follows is computed when it is read. */
export async function keepTitle(siteId: string, pageId: string, said: string, by: string, now = new Date()): Promise<Result> {
  const [found] = await db.select({ id: page.id }).from(page).where(and(eq(page.id, pageId), eq(page.siteId, siteId), eq(page.studied, true), inArray(page.kind, [...OFFER_KINDS])));
  if (!found) return { ok: false, error: "bing_page_gone" };
  if (!(await bingSourceOf(siteId))?.confirmedAt) return { ok: false, error: "bing_not_connected" };
  const reads = and(eq(siteProbe.pageId, pageId), eq(siteProbe.kind, "page"), eq(siteProbe.agent, "browser"));
  const [[last], [read]] = await Promise.all([
    db.select({ at: siteProbe.at, status: siteProbe.statusCode, problem: siteProbe.problem }).from(siteProbe).where(reads).orderBy(desc(siteProbe.at)).limit(1),
    // A look that found nothing new keeps no facts: the title is the one of the reading before.
    db.select({ title: sql<string | null>`${siteProbe.facts}->'page'->>'title'` }).from(siteProbe).where(and(reads, sql`${siteProbe.facts}->>'page' is not null`)).orderBy(desc(siteProbe.at)).limit(1),
  ]);
  if (!last || !read || last.problem || last.status !== 200 || now.getTime() - last.at.getTime() > READ_MS) return { ok: false, error: "bing_page_not_read" };
  if (!read.title) return { ok: false, error: "bing_page_no_title" };
  await db.insert(bingTitle).values({ pageId, siteId, at: now, by, said, today: read.title });
  return { ok: true };
}
