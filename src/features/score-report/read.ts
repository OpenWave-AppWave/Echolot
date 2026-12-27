import { and, asc, desc, eq, exists, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { lastAnswered, reportOf } from "@/features/answers/server";
import { judgedRun } from "@/features/site-audit/server";
import { db } from "@/platform/db/client";
import { isEnded } from "@/platform/db/ended-run";
import { fact, googleSource, MEASUREMENTS, page, panelConfirmation, question, questionSet, run, runScore, type RunKind, runStep, site, siteSource, task, taskDecision, topicAnswer, UNDER_WAY, user, type BusinessType } from "@/platform/db/schema";
import type { GateReason } from "./gate";
import { placeOf } from "./proposals";
import { askedOf } from "./question-map";
import { doNow, type QueueTask } from "./queue";
import { ADVISING } from "./store";
import { READING_VERSION, type Stage, type StagePoints, STAGES, stagesOf } from "./rubric";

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

/** The sources the site gives now; the report no longer asks for access to them. */
export const connectedSources = async (siteId: string) => (await db.select({ kind: siteSource.kind }).from(siteSource).where(and(eq(siteSource.siteId, siteId), eq(siteSource.state, "connected")))).map(({ kind }) => kind);
/** The Google sources whose stored data reach the day before a run of `at`, by the property's days. */
export const readSources = async (siteId: string, at: Date) =>
  (
    await db
      .select({ kind: googleSource.kind })
      .from(googleSource)
      .where(and(eq(googleSource.siteId, siteId), or(isNull(googleSource.property), eq(googleSource.property, googleSource.dataProperty)), sql`${googleSource.dataUntil} >= (${at.toISOString()}::timestamptz at time zone ${googleSource.timeZone})::date - 1`))
  ).map(({ kind }) => kind);

/** The settings of panels that a person of the team confirmed. */
export const confirmedPanels = (siteId: string) => db.select({ setting: panelConfirmation.setting, at: panelConfirmation.at }).from(panelConfirmation).where(eq(panelConfirmation.siteId, siteId));

/** The newest score of a site, of this run alone or of these kinds of runs; null when there is none. A cycle that failed hides no earlier result. A newer version of one run wins over an older one, and a newer run over an older run. */
export async function scoredRun(siteId: string, runId?: string, kinds?: readonly RunKind[]) {
  const [last] = await db.select({ row: runScore, at: run.createdAt, kind: run.kind }).from(runScore).innerJoin(run, eq(run.id, runScore.runId)).where(and(eq(runScore.siteId, siteId), runId ? eq(runScore.runId, runId) : or(ne(run.kind, "cycle"), ne(run.status, "failed")), kinds && inArray(run.kind, [...kinds]))).orderBy(desc(run.createdAt), desc(runScore.version)).limit(1);
  if (!last) return null;
  const { businessType = null, citedOn = 0, notChecked = [], bing = false, readWith = null } = last.row.inputs as { businessType?: BusinessType | null; citedOn?: number; notChecked?: string[]; bing?: boolean; readWith?: { model: string; canonical: string | null; promptVersion: number } | null };
  return { runId: last.row.runId, kind: last.kind, at: last.at, score: last.row.score, stages: last.row.stages as StagePoints[], gate: last.row.gate as GateReason[], businessType, citedOn, notChecked, bing, readWith, recounted: await recountedAt(last.row.runId) };
}

/** When a result that older rules counted was first counted by today's; null when it never was. */
async function recountedAt(runId: string) {
  const versions = await db.select({ rulesVersion: runScore.rulesVersion, at: runScore.at }).from(runScore).where(eq(runScore.runId, runId)).orderBy(asc(runScore.version));
  return (versions[0] && versions[0].rulesVersion < READING_VERSION && versions.find(({ rulesVersion }) => rulesVersion >= READING_VERSION)?.at) || null;
}

/** The tasks of this run that are out of the queue because they rested on a wrong reading. */
async function withdrawnOf(siteId: string, runId: string) {
  // One that came back and left again for another reason has another moment.
  const rows = await db.select({ task }).from(taskDecision).innerJoin(task, eq(task.id, taskDecision.taskId)).where(and(eq(task.siteId, siteId), eq(task.lastRunId, runId), eq(taskDecision.kind, "withdrawn"), eq(taskDecision.at, task.goneAt))).orderBy(desc(task.impact), asc(task.createdAt));
  return rows.map((one) => one.task);
}

/**
 * The result of a site: the newest score, the stages of a measurement that is going on, and what to do now. `uncounted`:
 * a run that nobody has scored yet stands without a score. `work` is null before point zero: a trial advises nothing.
 * After a cycle it rests on that cycle.
 */
export async function resultOf(siteId: string) {
  const runs = await db.select({ id: run.id, kind: run.kind, status: run.status, at: run.createdAt }).from(run).where(and(eq(run.siteId, siteId), inArray(run.kind, [...MEASUREMENTS]))).orderBy(desc(run.createdAt)).limit(20);
  // A cycle starts by itself: the last result stays until there is a new one.
  const live = runs[0] && runs[0].kind !== "cycle" && (UNDER_WAY as readonly string[]).includes(runs[0].status) ? runs[0] : null;
  const ended = runs.find(({ status }) => status === "done" || status === "partial") ?? null;
  const [[about], stages, scored, advising, tasks] = await Promise.all([
    db.select({ timeZone: site.timeZone }).from(site).where(eq(site.id, siteId)),
    live ? underWay(siteId, live.id) : null,
    scoredRun(siteId),
    scoredRun(siteId, undefined, ADVISING),
    db.select().from(task).where(and(eq(task.siteId, siteId), inArray(task.state, ["open", "accepted"]), isNull(task.goneAt))),
  ]);
  return {
    timeZone: about?.timeZone,
    withdrawn: advising ? await withdrawnOf(siteId, advising.runId) : [],
    live: stages,
    /** The newest measurement that ended, when its score is not there yet. */
    uncounted: ended && ended.id !== scored?.runId ? ended.at : null,
    scored,
    /** `stages`: those that the order of the tasks rests on. */
    work: advising ? { ...doNow(tasks as OpenTask[], advising), stages: advising.stages } : null,
  };
}
/** Whether the measurement is repeated right now, while the result is still the one before. One that waits for a person says so in its map. */
export const isRepeating = async (siteId: string) => (await db.$count(run, and(eq(run.siteId, siteId), eq(run.kind, "cycle"), inArray(run.status, ["queued", "running"])))) > 0;
/** The tasks to do now, at most three, in their order. Empty before point zero is scored. */
export const doNowIds = async (siteId: string) => (await resultOf(siteId)).work?.now.map(({ id }) => id) ?? [];
export type SiteResult = Awaited<ReturnType<typeof resultOf>>;

/** A point zero with the site it is of and the number of its questions; null for a run of another kind than `kinds` and for a run of another site. */
export async function pointZeroOf(siteId: string, runId: string, kinds: readonly (typeof ADVISING)[number][] = ["point_zero"]) {
  const [found] = await db
    .select({ id: run.id, kind: run.kind, status: run.status, at: run.createdAt, questions: db.$count(question, eq(question.questionSetId, run.questionSetId)), site: { address: site.displayUrl, brand: site.brand, country: site.country, city: site.city, language: site.language, timeZone: site.timeZone } })
    .from(run).innerJoin(site, eq(site.id, run.siteId))
    .where(and(eq(run.id, runId), eq(run.siteId, siteId), inArray(run.kind, [...kinds])));
  return found ?? null;
}
/** What the plan of a report is made of: each task as it is now, without those that were dismissed or that nothing shows any more. */
export const plannedTasks = (siteId: string) => db.select().from(task).where(and(eq(task.siteId, siteId), ne(task.state, "dismissed"), isNull(task.goneAt)));

/** What happened to these tasks, the newest first. */
const decisionsOf = (taskIds: string[]) => db.select({ id: taskDecision.id, taskId: taskDecision.taskId, kind: taskDecision.kind, reason: taskDecision.reason, result: taskDecision.result, at: taskDecision.at, by: taskDecision.by, who: user.name }).from(taskDecision).leftJoin(user, eq(user.id, taskDecision.by)).where(inArray(taskDecision.taskId, taskIds)).orderBy(desc(taskDecision.at), desc(taskDecision.id));

/** Every task that is out of the queue, each once with what happened to it and when it left; the last one to leave stands first. */
export async function closedTasks(siteId: string) {
  // Many leave at one moment: the order of those has to hold from page to page.
  const tasks = await db.select().from(task).where(and(eq(task.siteId, siteId), or(isNotNull(task.goneAt), inArray(task.state, ["done", "dismissed"])))).orderBy(desc(task.impact), asc(task.createdAt), asc(task.id));
  const decisions = Map.groupBy(await decisionsOf(tasks.map(({ id }) => id)), ({ taskId }) => taskId);
  return tasks
    .map((one) => {
      const own = decisions.get(one.id) ?? [];
      return { task: one, decisions: own, at: one.goneAt ?? one.doneAt ?? own.find(({ kind }) => kind === "dismissed")?.at ?? null };
    })
    .sort((a, b) => (b.at?.getTime() ?? 0) - (a.at?.getTime() ?? 0));
}

/** One task with all that happened to it, the facts a person confirmed and the Search Console property; null when the site has no such task. */
export async function taskOf(siteId: string, taskId: string) {
  const [found] = await db.select({ task, site: { host: site.host, basePath: site.basePath, platform: site.platform, language: site.language, timeZone: site.timeZone } }).from(task).innerJoin(site, eq(site.id, task.siteId)).where(and(eq(task.id, taskId), eq(task.siteId, siteId)));
  if (!found) return null;
  const [decisions, facts, [search]] = await Promise.all([
    decisionsOf([taskId]),
    db.select({ id: fact.id, type: fact.type, subject: fact.subject, value: fact.value, page: page.address }).from(fact).leftJoin(page, eq(page.id, fact.pageId)).where(and(eq(fact.siteId, siteId), isNull(fact.until), isNotNull(fact.confirmedAt))).orderBy(asc(fact.since), asc(fact.id)),
    db.select({ property: googleSource.property }).from(googleSource).where(and(eq(googleSource.siteId, siteId), eq(googleSource.kind, "gsc"))),
  ]);
  return { ...found, decisions, facts, property: search?.property ?? null };
}
export type TaskNow = NonNullable<Awaited<ReturnType<typeof taskOf>>>;

/** What is known of the questions of customers beside their demand: the pages that answer them, the answers of assistants and the tasks. Each from the last measurement that has it, or from this one alone; the tasks as they are now. */
export async function mapOf(siteId: string, runId?: string) {
  const lastWith = async (rows: Parameters<typeof exists>[0]) => (await db.select({ id: run.id, at: run.createdAt }).from(run).where(and(eq(run.siteId, siteId), isEnded(), exists(rows), runId ? eq(run.id, runId) : undefined)).orderBy(desc(run.createdAt)).limit(1)).at(0) ?? null;
  const [[about], held, measured, tasks] = await Promise.all([
    db.select({ timeZone: site.timeZone, language: site.language }).from(site).where(eq(site.id, siteId)),
    lastWith(db.select().from(topicAnswer).where(eq(topicAnswer.runId, run.id))),
    lastAnswered(siteId, runId),
    db.select({ id: task.id, topicId: task.topicId, state: task.state }).from(task).where(and(eq(task.siteId, siteId), isNotNull(task.topicId), isNull(task.goneAt))),
  ]);
  if (!about) return null;
  const [states, report, questions] = await Promise.all([
    held ? db.select({ topicId: topicAnswer.topicId, state: topicAnswer.state, quote: topicAnswer.quote, missing: topicAnswer.missing, page: page.address }).from(topicAnswer).leftJoin(page, eq(page.id, topicAnswer.pageId)).where(eq(topicAnswer.runId, held.id)) : [],
    measured ? reportOf(siteId, measured.id, !!runId) : null,
    measured ? db.select({ id: question.id, topicId: question.topicId, basket: question.basket }).from(question).innerJoin(questionSet, eq(questionSet.id, question.questionSetId)).innerJoin(run, eq(run.questionSetId, questionSet.id)).where(eq(run.id, measured.id)).orderBy(asc(question.position)) : [],
  ]);
  return {
    about, held, measured,
    answered: new Map(states.map((one) => [one.topicId, one])),
    asked: new Map(report ? questions.map(({ id, topicId, basket }) => [topicId, askedOf(basket, report.answers.filter(({ questionId }) => questionId === id), report.us.own)] as const) : []),
    tasks: new Map(tasks.map((one) => [one.topicId!, one])),
  };
}

/** The tasks about one page, whichever address of it they name. Null: point zero is not scored yet, so nobody knows. */
export async function tasksOn(siteId: string, isPage: (address: string) => boolean) {
  const [[about], scored, tasks] = await Promise.all([
    db.select({ host: site.host, timeZone: site.timeZone }).from(site).where(eq(site.id, siteId)),
    scoredRun(siteId, undefined, ADVISING),
    db.select({ task, address: page.address }).from(task).leftJoin(page, eq(page.id, task.pageId)).where(and(eq(task.siteId, siteId), isNull(task.goneAt))).orderBy(desc(task.impact), asc(task.createdAt)),
  ]);
  if (!about || !scored) return null;
  const routes = ({ reasons }: TaskRow) => reasons.flatMap(({ details }) => (Array.isArray(details.routes) ? details.routes.filter((one) => typeof one === "string") : []));
  // A place that is no address is a service or a question.
  return { at: scored.at, timeZone: about.timeZone, tasks: tasks.filter(({ task: one, address }) => [address, placeOf(one.place, about.host), ...routes(one)].some((place) => !!place && /^(?:\/|https?:)/i.test(place) && isPage(place))).map(({ task: one }) => one) };
}
