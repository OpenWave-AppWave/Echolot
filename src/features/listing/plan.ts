import { and, eq, isNotNull, max } from "drizzle-orm";
import { addDays, dayIn } from "@/lib/days";
import { localInstant } from "@/lib/local-time";
import { db } from "@/platform/db/client";
import { SERVES_PLACE } from "@/platform/db/listing";
import { run, site } from "@/platform/db/schema";
import { planRun } from "@/platform/runs/start-run";

const FROM = "06:00";
const EVERY_DAYS = 7;

/** The hourly look: a week after a listing was read it is read again. The first reading is paid, so a person starts it. */
export async function planListings(now = new Date()) {
  const sites = await db
    .select({ id: site.id, zone: site.timeZone, last: max(run.createdAt) })
    .from(site).innerJoin(run, and(eq(run.siteId, site.id), eq(run.kind, "listing")))
    .where(and(isNotNull(site.confirmedAt), SERVES_PLACE)).groupBy(site.id);
  for (const { id, zone, last } of sites) {
    const morning = localInstant(addDays(dayIn(last!, zone), EVERY_DAYS), FROM, zone);
    await planRun(db, id, "listing", morning > now ? morning : now);
  }
}
