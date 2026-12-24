import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { MEASUREMENTS, run, site } from "@/platform/db/schema";
import type { StepDefinition } from "@/platform/runs/steps";
import { type Deps, scoring } from "./store";

/** Runs that measure the website: only they are scored. */
const measuring = and(inArray(run.kind, [...MEASUREMENTS]), inArray(run.status, ["done", "partial"]));
const lastMeasured = async (siteId: string) => (await db.select({ id: run.id }).from(run).where(and(eq(run.siteId, siteId), measuring)).orderBy(desc(run.createdAt)).limit(1))[0]?.id;

/** The last step of a run that measures, and of one that reads the answers again: then the last measuring run is scored. */
export const scoreStep = (after: string[], deps: Deps): StepDefinition => ({
  key: "score_run",
  needs: after,
  units: () => ["score"],
  async run(_, { siteId, runId }) {
    const [own] = await db.select({ kind: run.kind }).from(run).where(eq(run.id, runId));
    const isMeasured = own?.kind === "trial" || own?.kind === "point_zero";
    const scored = isMeasured ? runId : await lastMeasured(siteId);
    return (scored && (await scoring(siteId, scored, deps, !isMeasured))) || undefined;
  },
});

/** After a member corrected something, the last run says something else. */
export async function rescore(siteId: string, deps: Deps) {
  const runId = await lastMeasured(siteId);
  const store = runId && (await scoring(siteId, runId, deps));
  if (store) await db.transaction(store);
}

/** Before a result is shown: counts it again when a member corrected something since. */
export async function freshen(siteId: string, deps: Deps) {
  const [found] = await db.select({ since: site.correctedAt }).from(site).where(eq(site.id, siteId));
  if (!found?.since) return;
  await rescore(siteId, deps);
  // What was corrected while this counted stays marked.
  await db.update(site).set({ correctedAt: null }).where(and(eq(site.id, siteId), eq(site.correctedAt, found.since)));
}
