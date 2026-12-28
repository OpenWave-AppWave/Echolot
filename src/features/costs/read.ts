import { and, desc, eq, gt, inArray, isNotNull, isNull, ne, notInArray, or } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { servesPlace } from "@/platform/db/listing";
import { followedPhrase, logSource, MEASUREMENTS, modelCall, providerCall, run, runPlan, runStep, site } from "@/platform/db/schema";
import { addUp, runJobsOf } from "@/platform/providers/costs";
import { ROUTINE } from "@/platform/runs/flow";
import { AT_LIMIT, LIMIT_RAISED } from "@/platform/runs/steps";

/** Runs on the page at once. */
const PAGE = 25;

/** Whether the site paid for something that is in no listed run: positions in Google, a check of a fault. */
async function hasOtherCosts(siteId: string) {
  const found = await Promise.all([providerCall, modelCall].map((table) => {
    // The columns used here have the same names in both.
    const calls = table as typeof providerCall;
    return db.select({ id: calls.id }).from(calls).leftJoin(runStep, eq(runStep.id, calls.runStepId)).leftJoin(run, eq(run.id, runStep.runId))
      .where(and(eq(calls.siteId, siteId), or(isNull(run.id), inArray(run.kind, [...ROUTINE])), or(gt(calls.cost, "0"), and(isNull(calls.cost), ne(calls.state, "released"))))).limit(1);
  }));
  return found.some(({ length }) => length > 0);
}

/** What the runs of a site cost, the newest first, and the one that stopped at its limit. Null: no such site. */
export async function costsOf(siteId: string, page: number) {
  const listed = and(eq(run.siteId, siteId), notInArray(run.kind, [...ROUTINE]));
  const [[found], all, stops, [measured], plans, followed, senders, isPart] = await Promise.all([
    db.select({ zone: site.timeZone, pausedAt: site.autoPausedAt, measureSince: site.measureSince, dropPoints: site.alertDropPoints, businessType: site.businessType, locationCode: site.locationCode }).from(site).where(eq(site.id, siteId)),
    db.select({ id: run.id, kind: run.kind, status: run.status, at: run.createdAt }).from(run).where(listed).orderBy(desc(run.createdAt)),
    db.select({ runId: run.id, kind: run.kind, limit: run.readingLimit, key: runStep.key, platform: runStep.platform, done: runStep.done, total: runStep.total, code: runStep.errorCode }).from(runStep).innerJoin(run, eq(run.id, runStep.runId)).where(and(eq(run.siteId, siteId), inArray(run.status, ["queued", "running", "waiting"]), eq(runStep.status, "waiting"), inArray(runStep.errorCode, [AT_LIMIT, LIMIT_RAISED]))).orderBy(desc(run.createdAt), runStep.position),
    db.select({ status: run.status }).from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "point_zero"), ne(run.status, "failed"))).limit(1),
    db.select({ kind: runPlan.kind, at: runPlan.startsAt }).from(runPlan).where(eq(runPlan.siteId, siteId)),
    db.$count(followedPhrase, and(eq(followedPhrase.siteId, siteId), isNull(followedPhrase.endedAt))),
    // The logs have no state "connected": a sender that has called says they arrive.
    db.$count(logSource, and(eq(logSource.siteId, siteId), isNotNull(logSource.heartbeatAt))),
    hasOtherCosts(siteId),
  ]);
  if (!found) return null;
  const jobs = await runJobsOf([...new Set([...all, ...stops.map(({ runId }) => ({ id: runId }))].map(({ id }) => id))]);
  const of = (runId: string, provider: "dataforseo" | "openrouter") => {
    const own = jobs.filter((job) => job.runId === runId && job.provider === provider);
    return { jobs: own, cost: own.length ? addUp(own.map(({ cost }) => cost)) : null };
  };
  const planned = (kinds: string[]) => plans.filter(({ kind }) => kinds.includes(kind)).map(({ at }) => at).sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
  // A run has one limit, whatever number of its steps stands at it.
  const stopped = [...Map.groupBy(stops, ({ runId }) => runId)].map(([runId, steps]) => ({ runId, kind: steps[0].kind, limit: Number(steps[0].limit), isRaised: steps.every(({ code }) => code === LIMIT_RAISED), spent: of(runId, "openrouter").cost, steps }));
  const costOf = (runId: string) => {
    const own = jobs.filter((job) => job.runId === runId);
    return own.length ? addUp(own.map(({ cost }) => cost)) : null;
  };
  const stateOf = ({ id, status }: (typeof all)[number]) => {
    const stop = stopped.find(({ runId }) => runId === id);
    return stop ? (stop.isRaised ? ("queued" as const) : ("stopped" as const)) : status;
  };
  const runs = all.map((one) => ({ ...one, state: stateOf(one), cost: costOf(one.id) }));
  const known = runs.flatMap(({ cost }) => cost ?? []);
  return {
    zone: found.zone,
    /** From how many points under point zero the presence in the answers is an alert. */
    dropPoints: found.dropPoints,
    stopped,
    /** All the listed runs together; null when none of them asked anything. `isPart`: something else was paid for besides. */
    total: known.length ? addUp(known) : null,
    isPart,
    lastMeasured: runs.find(({ kind }) => (MEASUREMENTS as readonly string[]).includes(kind)) ?? null,
    runs: runs.slice((page - 1) * PAGE, page * PAGE).map((one) => ({ ...one, dataforseo: of(one.id, "dataforseo"), openrouter: of(one.id, "openrouter") })),
    pages: Math.max(1, Math.ceil(all.length / PAGE)),
    // Point zero is measured once; what follows it asks the approved questions.
    next: { kind: measured ? ("cycle" as const) : ("point_zero" as const), at: found.measureSince && !found.pausedAt ? planned(["cycle"]) : null, repeats: !found.measureSince ? ("off" as const) : found.pausedAt ? ("held" as const) : ("on" as const) },
    /** The website is looked at by itself once point zero has ended. */
    isWatched: measured?.status === "done" || measured?.status === "partial",
    positions: { state: !followed ? ("none" as const) : found.pausedAt ? ("off" as const) : ("on" as const), at: planned(["positions"]) },
    /** Null: the page of the listing is not for this firm. */
    listing: servesPlace(found) ? { at: planned(["listing"]) } : null,
    hasLogs: senders > 0,
  };
}
export type SiteCosts = NonNullable<Awaited<ReturnType<typeof costsOf>>>;
