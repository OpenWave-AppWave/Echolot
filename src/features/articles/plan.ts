import { and, eq, gt, isNotNull, max, or } from "drizzle-orm";
import { addDays, dayIn } from "@/lib/days";
import { localInstant } from "@/lib/local-time";
import { db } from "@/platform/db/client";
import { article, run, site } from "@/platform/db/schema";
import { planRun } from "@/platform/runs/start-run";
import { dueVerdict } from "./judge";

const FROM = "05:20";
/** After this long nobody is about to publish it: a typed address still finds it. */
const LOOKS_FOR_DAYS = 60;

/** The hourly look: once a day a website with an approved text is searched for it, and a published one gets its verdict. It costs nothing. */
export async function planArticles(now = new Date()) {
  const rows = await db.select({ own: article, zone: site.timeZone }).from(article).innerJoin(site, eq(site.id, article.siteId))
    .where(and(isNotNull(site.confirmedAt), or(and(eq(article.state, "approved"), gt(article.approvedAt, new Date(now.getTime() - LOOKS_FOR_DAYS * 86_400_000))), eq(article.state, "published"))));
  for (const [siteId, own] of Map.groupBy(rows, ({ own: one }) => one.siteId)) {
    if (!own.some(({ own: { state, publishedAt, verdicts } }) => state === "approved" || dueVerdict(publishedAt!, verdicts, now))) continue;
    const [{ last }] = await db.select({ last: max(run.createdAt) }).from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "article")));
    const zone = own[0].zone;
    const morning = localInstant(addDays(dayIn(last ?? now, zone), last ? 1 : 0), FROM, zone);
    await planRun(db, siteId, "article", morning > now ? morning : now);
  }
}
