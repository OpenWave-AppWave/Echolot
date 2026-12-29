import { and, asc, eq, inArray, isNotNull, or } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { article, page, pageInspection, site } from "@/platform/db/schema";
import { inspectUrl, listSitemaps } from "@/platform/providers/google";
import { type StepDefinition, StepError } from "@/platform/runs/steps";
import { dayIn } from "@/lib/days";
import { scopeOf } from "./scope";
import { beginRead, clean, keep, note, refused, stillReads, tokenFor, unitSource } from "./source";

// The sitemaps of the property and what Google's index holds of each studied page and of each published article. Nothing is asked to be indexed: there is
// no API for it, the page links to the inspection instead.

/** Far under Google's 2000 inspections a day: the studied pages are 3 to 8, and articles come one at a time. */
const MOST_PAGES = 20;

/** Whether the property holds this address: Google refuses to inspect any other. */
export function holds(property: string, address: URL) {
  if (!property.startsWith("sc-domain:")) return address.href.startsWith(property);
  const domain = property.slice("sc-domain:".length);
  return address.hostname === domain || address.hostname.endsWith(`.${domain}`);
}

export const READ_INDEX: StepDefinition = {
  key: "read_index",
  units: async (context) => {
    await beginRead(context, "gsc");
    const studied = await db.select({ id: page.id }).from(page).where(and(eq(page.siteId, context.siteId), or(eq(page.studied, true), inArray(page.id, db.select({ id: article.pageId }).from(article).where(and(eq(article.siteId, context.siteId), isNotNull(article.pageId))))))).orderBy(asc(page.createdAt), asc(page.address)).limit(MOST_PAGES);
    return ["sitemaps", ...studied.map(({ id }) => id)];
  },
  run: async (unit, context) => {
    const source = await unitSource(context, "gsc");
    const { siteId, property } = source;
    try {
      if (unit === "sitemaps") {
        const { sitemaps, raw } = await listSitemaps(await tokenFor(source), property, (await scopeOf(siteId)).hostOf);
        return async (tx) => {
          const sync = await stillReads(tx, source);
          if (!sync) return "unusable";
          const kept = sitemaps.slice(0, 50).map(({ path, errors, warnings, lastDownloaded }) => ({ path: clean(path), errors, warnings, lastDownloaded: lastDownloaded ?? null }));
          await note(tx, source, { ...sync, sitemaps: kept });
          await keep(tx, source, "sitemaps", [raw]);
        };
      }
      const [found] = await db.select({ address: page.address, displayUrl: site.displayUrl, timeZone: site.timeZone }).from(page).innerJoin(site, eq(site.id, page.siteId)).where(and(eq(page.id, unit), eq(page.siteId, siteId)));
      if (!found) return;
      const address = new URL(found.address, found.displayUrl);
      const day = dayIn(new Date(), found.timeZone);
      // Once a day: the quota is the property's, and other tools use it too.
      const [asked] = await db.select({ day: pageInspection.day }).from(pageInspection).where(and(eq(pageInspection.pageId, unit), eq(pageInspection.day, day)));
      if (asked || !holds(property, address)) return;
      const { verdict, coverageState, lastCrawlTime, googleCanonical, raw } = await inspectUrl(await tokenFor(source), property, address.href);
      return async (tx) => {
        if (!(await stillReads(tx, source))) return "unusable";
        await tx.insert(pageInspection).values({ pageId: unit, siteId, day, verdict: clean(verdict), coverage: coverageState && clean(coverageState), lastCrawl: lastCrawlTime ? new Date(lastCrawlTime) : null, canonical: googleCanonical && clean(googleCanonical) }).onConflictDoNothing();
        await keep(tx, source, `inspection:${address.href}`, [raw], { from: day, to: day });
      };
    } catch (error) {
      if (error instanceof StepError) throw error;
      // Whether the access reaches the inspection is its own matter: the search report says whether the access is lost.
      return refused(error, source, true);
    }
  },
};
