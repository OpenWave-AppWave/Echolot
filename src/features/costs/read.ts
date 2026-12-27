import { and, desc, eq, inArray, isNotNull, isNull, ne, notInArray } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { followedPhrase, logSource, run, runPlan, runStep, site } from "@/platform/db/schema";
import { addUp, runJobsOf } from "@/platform/providers/costs";
import { ROUTINE } from "@/platform/runs/flow";
import { AT_LIMIT, LIMIT_RAISED } from "@/platform/runs/steps";

/** Runs on the page at once. */
const PAGE = 25;

/** What the runs of a site cost, the newest first, and the one that stopped at its limit. Null: no such site. */
export async function costsOf(siteId: string, page: number) {
  const listed = and(eq(run.siteId, siteId), notInArray(run.kind, [...ROUTINE]));
  const [[found], runs, all, stops, [measured], plans, followed, senders] = await Promise.all([
    db.select({ zone: site.timeZone, pausedAt: site.autoPausedAt, measureSince: site.measureSince, dropPoints: site.alertDropPoints }).from(site).where(eq(site.id, siteId)),
    db.select({ id: run.id, kind: run.kind, status: run.status, at: run.createdAt }).from(run).where(listed).orderBy(desc(run.createdAt)).limit(PAGE).offset((page - 1) * PAGE),
    db.$count(run, listed),
    db.select({ runId: run.id, kind: run.kind, limit: run.readingLimit, key: runStep.key, platform: runStep.platform, done: runStep.done, total: runStep.total, code: runStep.errorCode }).from(runStep).innerJoin(run, eq(run.id, runStep.runId)).where(and(eq(run.siteId, siteId), inArray(run.status, ["queued", "running", "waiting"]), eq(runStep.status, "waiting"), inArray(runStep.errorCode, [AT_LIMIT, LIMIT_RAISED]))).orderBy(desc(run.createdAt), runStep.position),
    db.select({ status: run.status }).from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "point_zero"), ne(run.status, "failed"))).limit(1),
    db.select({ kind: runPlan.kind, at: runPlan.startsAt }).from(runPlan).where(eq(runPlan.siteId, siteId)),
    db.$count(followedPhrase, and(eq(followedPhrase.siteId, siteId), isNull(followedPhrase.endedAt))),
    // The logs have no state "connected": a sender that has called says they arrive.
    db.$count(logSource, and(eq(logSource.siteId, siteId), isNotNull(logSource.heartbeatAt))),
  ]);
  if (!found) return null;
  const jobs = await runJobsOf([...new Set([...runs, ...stops.map(({ runId }) => ({ id: runId }))].map(({ id }) => id))]);
  const of = (runId: string, provider: "dataforseo" | "openrouter") => {
    const own = jobs.filter((job) => job.runId === runId && job.provider === provider);
    return { jobs: own, cost: own.length ? addUp(own.map(({ cost }) => cost)) : null };
  };
  const planned = (kinds: string[]) => plans.filter(({ kind }) => kinds.includes(kind)).map(({ at }) => at).sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
  // A run has one limit, whatever number of its steps stands at it.
  const stopped = [...Map.groupBy(stops, ({ runId }) => runId)].map(([runId, steps]) => ({ runId, kind: steps[0].kind, limit: Number(steps[0].limit), isRaised: steps.every(({ code }) => code === LIMIT_RAISED), spent: of(runId, "openrouter").cost, steps }));
  const stateOf = ({ id, status }: (typeof runs)[number]) => {
    const stop = stopped.find(({ runId }) => runId === id);
    return stop ? (stop.isRaised ? ("queued" as const) : ("stopped" as const)) : status;
  };
  return {
    zone: found.zone,
    /** From how many points under point zero the presence in the answers is an alert. */
    dropPoints: found.dropPoints,
    stopped,
    runs: runs.map((one) => ({ ...one, state: stateOf(one), dataforseo: of(one.id, "dataforseo"), openrouter: of(one.id, "openrouter") })),
    pages: Math.max(1, Math.ceil(all / PAGE)),
    // Point zero is measured once; what follows it asks the approved questions.
    next: { kind: measured ? ("cycle" as const) : ("point_zero" as const), at: found.measureSince && !found.pausedAt ? planned(["cycle"]) : null, repeats: !found.measureSince ? ("off" as const) : found.pausedAt ? ("held" as const) : ("on" as const) },
    /** The website is looked at by itself once point zero has ended. */
    isWatched: measured?.status === "done" || measured?.status === "partial",
    positions: { state: !followed ? ("none" as const) : found.pausedAt ? ("off" as const) : ("on" as const), at: planned(["positions"]) },
    hasLogs: senders > 0,
  };
}
export type SiteCosts = NonNullable<Awaited<ReturnType<typeof costsOf>>>;
