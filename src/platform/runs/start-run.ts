import { and, desc, eq, inArray, isNotNull, isNull, lte, ne, notInArray, or, sql } from "drizzle-orm";
import { fromDrizzle, type PgBoss } from "pg-boss";
import { isUniqueViolation, type Result } from "@/platform/auth/access";
import { db, type Tx } from "@/platform/db/client";
import { MEASUREMENTS, PAID_ROUTINE, providerError, questionSet, REPEATED, run, type RunKind, runPlan, runStep, site, UNDER_WAY } from "@/platform/db/schema";
import { testRunsAllowed } from "@/platform/start";
import { appendEvent } from "./events";
import { AT_LIMIT, queueOf } from "./steps";

type Start = { siteId: string; kind: RunKind; parameters?: Record<string, unknown>; questionSetId?: string | null };

/**
 * Stores a run and gives it to the worker, both or neither. One run of a kind at a time for a site.
 * `unless`: asked while nobody else can start one with it for this site; an error starts nothing. For a run that reads the
 * answers again it is always whether they are all there.
 */
export async function startRun(boss: PgBoss, start: Start, unless: ((tx: Tx) => Promise<string | null>) | undefined = start.kind === "analysis" ? stillMeasured(start.siteId) : undefined): Promise<Result<{ runId: string }>> {
  if (start.kind === "test" && !testRunsAllowed()) return { ok: false, error: "test_run_refused" };
  // The worker makes a queue for every kind that has steps.
  if (!(await boss.getQueue(queueOf(start.kind)))) return { ok: false, error: "run_without_steps" };
  try {
    return await db.transaction(async (tx) => {
      if (unless) {
        await tx.select({ id: site.id }).from(site).where(eq(site.id, start.siteId)).for("no key update");
        const error = await unless(tx);
        if (error) return { ok: false, error };
      }
      return queueRun(tx, boss, start);
    });
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, error: "run_under_way" };
    throw error;
  }
}

async function queueRun(tx: Tx, boss: PgBoss, { siteId, kind, parameters = {}, questionSetId }: Start): Promise<Result<{ runId: string }>> {
  const [found] = await tx.select({ id: site.id }).from(site).where(eq(site.id, siteId)).for("key share");
  if (!found) return { ok: false, error: "site_gone" };
  const [{ id }] = await tx.insert(run).values({ siteId, kind, parameters, questionSetId }).returning({ id: run.id });
  await boss.send(queueOf(kind), { runId: id }, { id, db: fromDrizzle(tx, sql) });
  await appendEvent(tx, { siteId, runId: id, type: "run_queued" });
  return { ok: true, runId: id };
}

/** Plans the next run of a kind; of two times the earlier stays. */
export async function planRun(tx: Pick<Tx, "insert">, siteId: string, kind: RunKind, startsAt: Date) {
  await tx.insert(runPlan).values({ siteId, kind, startsAt }).onConflictDoUpdate({ target: [runPlan.siteId, runPlan.kind], set: { startsAt: sql`least(${runPlan.startsAt}, ${startsAt.toISOString()}::timestamptz)` } });
}

/** Starts every planned run whose time has come, each once: its row goes in the transaction that starts it. */
export async function startDuePlans(boss: PgBoss, now = new Date()) {
  // The paid reading of a paused site waits: its row stays, so one run follows when readings are on again.
  const free = db.select({ id: site.id }).from(site).where(isNull(site.autoPausedAt));
  // Switched off since it was planned: the planner takes the row away.
  const measured = db.select({ id: site.id }).from(site).where(and(isNull(site.autoPausedAt), isNotNull(site.measureSince)));
  const mayStart = or(notInArray(runPlan.kind, [...PAID_ROUTINE, ...REPEATED]), and(inArray(runPlan.kind, PAID_ROUTINE.filter((kind) => !REPEATED.includes(kind))), inArray(runPlan.siteId, free)), and(inArray(runPlan.kind, [...REPEATED]), inArray(runPlan.siteId, measured)));
  for (const due of await db.select().from(runPlan).where(and(lte(runPlan.startsAt, now), mayStart))) {
    if (!(await boss.getQueue(queueOf(due.kind)))) continue;
    try {
      await db.transaction(async (tx) => {
        const taken = await tx.delete(runPlan).where(and(eq(runPlan.siteId, due.siteId), eq(runPlan.kind, due.kind), eq(runPlan.startsAt, due.startsAt))).returning();
        if (taken.length) await queueRun(tx, boss, { ...due, questionSetId: due.kind === "cycle" ? await cycleSet(due.siteId, tx) : null });
      });
    } catch (error) {
      // One of this kind is still under way: the plan stays and starts right after it.
      if (!isUniqueViolation(error)) throw error;
    }
  }
}

/**
 * Gives a job again to every run that was put aside and whose time has come, and to every run whose paused provider works
 * again; one that stopped at its limit waits for a higher one. Each once: the row is locked and marked in the transaction that sends the job.
 */
export async function resumeRuns(boss: PgBoss, now = new Date()) {
  const again = or(
    and(eq(run.status, "running"), lte(run.resumeAt, now)),
    and(
      eq(run.status, "waiting"),
      sql`exists (select 1 from ${runStep} s where s.run_id = ${run.id} and s.status = 'waiting' and s.error_code is distinct from ${AT_LIMIT} and not exists (select 1 from ${providerError} p where p.provider = s.provider and p.paused_at is not null))`,
    ),
  );
  for (const { id } of await db.select({ id: run.id }).from(run).where(again)) {
    await db.transaction(async (tx) => {
      const [taken] = await tx.select().from(run).where(and(eq(run.id, id), again)).for("update", { skipLocked: true });
      if (!taken || !(await boss.getQueue(queueOf(taken.kind)))) return;
      await tx.update(run).set({ status: "queued", resumeAt: null }).where(eq(run.id, id));
      // A job of its own: the queue keeps the finished one of this run for a while and ignores a second with the same id.
      await boss.send(queueOf(taken.kind), { runId: id }, { db: fromDrizzle(tx, sql) });
    });
  }
}

/** Takes the jobs of these runs out of the queue, finished and failed ones too: nothing of a removed site stays behind. */
export async function dropRunJobs(tx: Tx, runIds: string[]) {
  const { rows } = await tx.execute<{ there: boolean }>(sql`select to_regclass('pgboss.job') is not null as there`);
  if (rows[0].there && runIds.length) await tx.execute(sql`delete from pgboss.job where data->>'runId' in ${runIds}`);
}

/** The point zero of a site that has ended with a result. */
export async function endedZero(siteId: string, conn: Pick<Tx, "select"> = db) {
  const [zero] = await conn.select({ id: run.id, questionSetId: run.questionSetId }).from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "point_zero"), inArray(run.status, ["done", "partial"]))).orderBy(desc(run.createdAt)).limit(1);
  return zero;
}

/** The questions a new cycle asks: the newest that a person approved. The comparison takes only what both measurements asked. Null: there is no point zero to compare with. */
export async function cycleSet(siteId: string, conn: Pick<Tx, "select"> = db): Promise<string | null> {
  if (!(await endedZero(siteId, conn))) return null;
  const [set] = await conn.select({ id: questionSet.id }).from(questionSet).where(and(eq(questionSet.siteId, siteId), isNotNull(questionSet.approvedAt))).orderBy(desc(questionSet.version)).limit(1);
  return set?.id ?? null;
}

/** For `unless`: point zero is measured once, and nothing is tried out after it. Only a failed one may be started again. */
export const alreadyMeasured = (siteId: string) => async (tx: Tx) =>
  (await tx.$count(run, and(eq(run.siteId, siteId), eq(run.kind, "point_zero"), ne(run.status, "failed")))) ? "already_measured" : null;

/** Another run would read the rest of a measurement that stands at its limit, under a limit of its own that no admin raised. */
const stillMeasured = (siteId: string) => async (tx: Tx) => {
  const [newest] = await tx.select({ status: run.status }).from(run).where(and(eq(run.siteId, siteId), inArray(run.kind, [...MEASUREMENTS]))).orderBy(desc(run.createdAt)).limit(1);
  return newest && (UNDER_WAY as readonly string[]).includes(newest.status) ? "measurement_under_way" : null;
};

/** A cycle is started again only while an admin lets the app measure by itself, and only the newest one: an older one was repeated already. */
const mayRepeat = (siteId: string, runId: string) => async (tx: Tx) => {
  const [about] = await tx.select({ since: site.measureSince, pausedAt: site.autoPausedAt }).from(site).where(eq(site.id, siteId));
  if (!about?.since || about.pausedAt) return "repeating_off";
  const [newest] = await tx.select({ id: run.id }).from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "cycle"))).orderBy(desc(run.createdAt)).limit(1);
  return newest?.id === runId ? null : "run_changed";
};

/** Starts a run that ended with a failure once more, as a new run with the same parameters and questions. */
export async function runAgain(boss: PgBoss, siteId: string, runId: string): Promise<Result<{ runId: string }>> {
  const [ended] = await db.select().from(run).where(and(eq(run.id, runId), eq(run.siteId, siteId), inArray(run.status, ["failed", "partial"])));
  if (!ended) return { ok: false, error: "run_changed" };
  const { kind, parameters, questionSetId } = ended;
  return startRun(boss, { siteId, kind, parameters, questionSetId }, kind === "trial" || kind === "point_zero" ? alreadyMeasured(siteId) : kind === "cycle" ? mayRepeat(siteId, runId) : undefined);
}
