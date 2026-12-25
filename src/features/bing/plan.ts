import { and, count, eq, gte, isNotNull, isNull, sql } from "drizzle-orm";
import { addDays, dayIn } from "@/lib/days";
import { localInstant } from "@/lib/local-time";
import { db } from "@/platform/db/client";
import { run, runPlan, site, siteSource } from "@/platform/db/schema";
import { planRun } from "@/platform/runs/start-run";

const FROM = "07:30";

/** The hourly look: every site with Bing connected has its next reading planned, one a day. A site that never had Bing gets the row that says so. */
export async function planBing(now = new Date()) {
  const without = await db.select({ siteId: site.id }).from(site).leftJoin(siteSource, and(eq(siteSource.siteId, site.id), eq(siteSource.kind, "bing"))).where(and(isNotNull(site.confirmedAt), isNull(siteSource.siteId)));
  if (without.length) await db.insert(siteSource).values(without.map(({ siteId }) => ({ siteId, kind: "bing" as const, state: "not_connected" as const }))).onConflictDoNothing();
  const planned = db.select({ id: runPlan.siteId }).from(runPlan).where(eq(runPlan.kind, "bing"));
  const sites = await db.select({ id: site.id, zone: site.timeZone }).from(site).innerJoin(siteSource, and(eq(siteSource.siteId, site.id), eq(siteSource.kind, "bing"), eq(siteSource.state, "connected"))).where(sql`${site.id} not in ${planned}`);
  for (const { id, zone } of sites) {
    const today = dayIn(now, zone);
    const [{ runs }] = await db.select({ runs: count() }).from(run).where(and(eq(run.siteId, id), eq(run.kind, "bing"), gte(run.createdAt, localInstant(today, "00:00", zone))));
    const morning = localInstant(runs ? addDays(today, 1) : today, FROM, zone);
    await planRun(db, id, "bing", morning > now ? morning : now);
  }
}
