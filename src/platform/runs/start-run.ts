import { and, eq, inArray, lte, sql } from "drizzle-orm";
import { fromDrizzle, type PgBoss } from "pg-boss";
import { isUniqueViolation, type Result } from "@/platform/auth/access";
import { db, type Tx } from "@/platform/db/client";
import { run, type RunKind, runPlan, site } from "@/platform/db/schema";
import { testRunsAllowed } from "@/platform/start";
import { appendEvent } from "./events";
import { queueOf } from "./steps";

type Start = { siteId: string; kind: RunKind; parameters?: Record<string, unknown>; questionSetId?: string | null };

/** Stores a run and gives it to the worker, both or neither. One run of a kind at a time for a site. */
export async function startRun(boss: PgBoss, start: Start): Promise<Result<{ runId: string }>> {
  if (start.kind === "test" && !testRunsAllowed()) return { ok: false, error: "test_run_refused" };
  // The worker makes a queue for every kind that has steps.
  if (!(await boss.getQueue(queueOf(start.kind)))) return { ok: false, error: "run_without_steps" };
  try {
    return await db.transaction((tx) => queueRun(tx, boss, start));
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

/** Starts every planned run whose time has come, each once: its row goes in the transaction that starts it. */
export async function startDuePlans(boss: PgBoss, now = new Date()) {
  for (const due of await db.select().from(runPlan).where(lte(runPlan.startsAt, now))) {
    if (!(await boss.getQueue(queueOf(due.kind)))) continue;
    try {
      await db.transaction(async (tx) => {
        const taken = await tx.delete(runPlan).where(and(eq(runPlan.siteId, due.siteId), eq(runPlan.kind, due.kind), eq(runPlan.startsAt, due.startsAt))).returning();
        if (taken.length) await queueRun(tx, boss, due);
      });
    } catch (error) {
      // One of this kind is still under way: the plan stays and starts right after it.
      if (!isUniqueViolation(error)) throw error;
    }
  }
}

/** Takes the jobs of these runs out of the queue, finished and failed ones too: nothing of a removed site stays behind. */
export async function dropRunJobs(tx: Tx, runIds: string[]) {
  const { rows } = await tx.execute<{ there: boolean }>(sql`select to_regclass('pgboss.job') is not null as there`);
  if (rows[0].there && runIds.length) await tx.execute(sql`delete from pgboss.job where data->>'runId' in ${runIds}`);
}

/** Starts a run that ended with a failure once more, as a new run with the same parameters and questions. */
export async function runAgain(boss: PgBoss, siteId: string, runId: string): Promise<Result<{ runId: string }>> {
  const [ended] = await db.select().from(run).where(and(eq(run.id, runId), eq(run.siteId, siteId), inArray(run.status, ["failed", "partial"])));
  return ended ? startRun(boss, { siteId, kind: ended.kind, parameters: ended.parameters, questionSetId: ended.questionSetId }) : { ok: false, error: "run_changed" };
}
