import { and, eq, isNotNull, max } from "drizzle-orm";
import { addDays, dayIn } from "@/lib/days";
import { localInstant } from "@/lib/local-time";
import { db } from "@/platform/db/client";
import { place, run, site } from "@/platform/db/schema";
import { planRun } from "@/platform/runs/start-run";

const FROM = "05:00";
const EVERY_DAYS = 7;

/** The hourly look: a week after the pages were looked at, they are looked at again. It costs nothing. The first look follows a measurement. */
export async function planLinks(now = new Date()) {
  const sites = await db
    .select({ id: site.id, zone: site.timeZone, last: max(run.createdAt) })
    .from(site).innerJoin(run, and(eq(run.siteId, site.id), eq(run.kind, "links"))).innerJoin(place, eq(place.siteId, site.id))
    .where(isNotNull(site.confirmedAt)).groupBy(site.id);
  for (const { id, zone, last } of sites) {
    const morning = localInstant(addDays(dayIn(last!, zone), EVERY_DAYS), FROM, zone);
    await planRun(db, id, "links", morning > now ? morning : now);
  }
}
