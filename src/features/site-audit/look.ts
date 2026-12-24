import { and, eq, gt } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import type { Result } from "@/platform/auth/access";
import { page, run, site, siteProbe } from "@/platform/db/schema";
import { startRun } from "@/platform/runs/start-run";

/** One look serves everybody who comes in within this time. */
const FRESH_MS = 5 * 60_000;

/** Looks at the website when nobody has for a while. It costs nothing, so opening the page of a site is reason enough. */
export const startLook = (boss: PgBoss, siteId: string, now = new Date()): Promise<Result<{ runId: string }>> =>
  startRun(boss, { siteId, kind: "drift" }, async (tx) => {
    const since = new Date(now.getTime() - FRESH_MS);
    const [[about], studied, looks, probes] = [
      await tx.select({ confirmedAt: site.confirmedAt }).from(site).where(eq(site.id, siteId)),
      await tx.$count(page, and(eq(page.siteId, siteId), eq(page.studied, true))),
      await tx.$count(run, and(eq(run.siteId, siteId), eq(run.kind, "drift"), gt(run.createdAt, since))),
      await tx.$count(siteProbe, and(eq(siteProbe.siteId, siteId), eq(siteProbe.kind, "page"), gt(siteProbe.at, since))),
    ];
    return !about?.confirmedAt || !studied || looks > 0 || probes > 0 ? "run_not_needed" : null;
  });
