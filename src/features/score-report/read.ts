import { and, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { judgedRun } from "@/features/site-audit/server";
import { db } from "@/platform/db/client";
import { fact, run, runScore, runStep, site, task, taskDecision, UNDER_WAY, user } from "@/platform/db/schema";
import type { GateReason } from "./gate";
import { doNow, type QueueTask } from "./queue";
import { type Stage, type StagePoints, STAGES, stagesOf } from "./rubric";

// What the screens show, from what is stored. Nothing here changes anything.

export type TaskRow = typeof task.$inferSelect;
export type OpenTask = TaskRow & QueueTask;
/** A stage has its word once the step that judges it is done. */
const JUDGED_BY: Record<Stage, string> = { 1: "judge_outside", 2: "judge_outside", 3: "judge_access", 4: "judge_content", 5: "judge_content" };
const unjudged = (stage: Stage): StagePoints => ({ stage, verdict: null, points: null, decided: [], missing: [], unread: [] });

/** The stages of a run that is still going, as far as they are judged. */
async function underWay(siteId: string, runId: string) {
  const [[about], done] = await Promise.all([
    db.select({ businessType: site.businessType }).from(site).where(eq(site.id, siteId)),
    db.select({ key: runStep.key }).from(runStep).where(and(eq(runStep.runId, runId), eq(runStep.status, "done"), inArray(runStep.key, Object.values(JUDGED_BY)))),
  ]);
  // Most of a run passes before anything is judged.
  if (!done.length) return STAGES.map(unjudged);
  const { judged } = await judgedRun(siteId, runId, about?.businessType ?? null);
  return stagesOf(judged).map((one) => (done.some(({ key }) => key === JUDGED_BY[one.stage]) ? one : unjudged(one.stage)));
}

/**
 * The result of a site: the newest score, the stages of a measurement that is going on, and what to do now. `measuredAt` of
 * a run that nobody has scored yet stands without a score.
 */
export async function resultOf(siteId: string) {
  const runs = await db.select({ id: run.id, status: run.status, at: run.createdAt }).from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "trial"))).orderBy(desc(run.createdAt)).limit(20);
  const live = runs[0] && (UNDER_WAY as readonly string[]).includes(runs[0].status) ? runs[0] : null;
  const ended = runs.find(({ status }) => status === "done" || status === "partial") ?? null;
  const [[about], stages, [last], tasks] = await Promise.all([
    db.select({ timeZone: site.timeZone }).from(site).where(eq(site.id, siteId)),
    live ? underWay(siteId, live.id) : null,
    // A newer version of one run wins over an older one, and a newer run over an older run.
    db.select({ row: runScore, at: run.createdAt }).from(runScore).innerJoin(run, eq(run.id, runScore.runId)).where(eq(runScore.siteId, siteId)).orderBy(desc(run.createdAt), desc(runScore.version)).limit(1),
    db.select().from(task).where(and(eq(task.siteId, siteId), inArray(task.state, ["open", "accepted"]), isNull(task.goneAt))),
  ]);
  const scored = last && { runId: last.row.runId, at: last.at, score: last.row.score, stages: last.row.stages as StagePoints[], gate: last.row.gate as GateReason[] };
  const citedOn = Number((last?.row.inputs as { citedOn?: number } | undefined)?.citedOn ?? 0);
  return {
    timeZone: about?.timeZone,
    live: stages,
    /** The newest measurement that ended, when its score is not there yet. */
    uncounted: ended && ended.id !== scored?.runId ? ended.at : null,
    scored: scored ?? null,
    work: scored ? doNow(tasks as OpenTask[], { stages: scored.stages, citedOn }) : null,
  };
}
export type SiteResult = Awaited<ReturnType<typeof resultOf>>;

/** One task with all that happened to it and the facts a person confirmed; null when the site has no such task. */
export async function taskOf(siteId: string, taskId: string) {
  const [found] = await db.select({ task, site: { host: site.host, basePath: site.basePath, platform: site.platform, language: site.language, timeZone: site.timeZone } }).from(task).innerJoin(site, eq(site.id, task.siteId)).where(and(eq(task.id, taskId), eq(task.siteId, siteId)));
  if (!found) return null;
  const [decisions, facts] = await Promise.all([
    db.select({ id: taskDecision.id, kind: taskDecision.kind, reason: taskDecision.reason, result: taskDecision.result, at: taskDecision.at, by: taskDecision.by, who: user.name }).from(taskDecision).leftJoin(user, eq(user.id, taskDecision.by)).where(eq(taskDecision.taskId, taskId)).orderBy(desc(taskDecision.at), desc(taskDecision.id)),
    db.select({ type: fact.type, subject: fact.subject, value: fact.value }).from(fact).where(and(eq(fact.siteId, siteId), isNull(fact.until), isNotNull(fact.confirmedAt))),
  ]);
  return { ...found, decisions, facts };
}
export type TaskNow = NonNullable<Awaited<ReturnType<typeof taskOf>>>;
