import { eq, sql } from "drizzle-orm";
import { fromDrizzle, type PgBoss } from "pg-boss";
import { type AdminStep, isUniqueViolation, type Result } from "@/platform/auth/access";
import { db } from "@/platform/db/client";
import { accountEvent, site, workerReport } from "@/platform/db/schema";

/** The worker reports every 30 s; silent for longer than this, background work stands still. */
export const SILENT_AFTER_MS = 2 * 60_000;

export async function reportWorker(startedAt: Date) {
  const row = { startedAt, reportedAt: new Date() };
  await db.insert(workerReport).values({ id: 1, ...row }).onConflictDoUpdate({ target: workerReport.id, set: row });
  // One worker works for every site.
  await db.update(site).set({ workerSeenAt: row.reportedAt });
}

export async function lastWorkerReport() {
  const [report] = await db.select({ startedAt: workerReport.startedAt, reportedAt: workerReport.reportedAt }).from(workerReport).where(eq(workerReport.id, 1));
  return report ? { ...report, silent: Date.now() - report.reportedAt.getTime() > SILENT_AFTER_MS } : null;
}

export type FailedJob = { queue: string; id: string; failedAt: string; code: string };
export type QueueFigures = { waiting: number; running: number; failed: number; recent: FailedJob[] };

/** Failed jobs shown at once. */
const SHOWN = 20;
const OURS = sql`name not like '\\_\\_pgboss\\_\\_%'`;

/** What a failed job left: the kind of error and its code, or "unknown" for anything longer, which may quote data. */
const errorCode = (message: string | null) => (message && /^\w{1,60}(?: \(\w{1,40}\))?$/.test(message) ? message : "unknown");

/**
 * The queue as it is now, or null while the worker has never run. Read from pg-boss's own table, columns by name and never
 * the data of a job: the figures of its API are a minute old or more.
 */
export async function queueFigures(): Promise<QueueFigures | null> {
  const { rows: found } = await db.execute<{ there: boolean }>(sql`select to_regclass('pgboss.job') is not null as there`);
  if (!found[0].there) return null;
  const [counts, recent] = await Promise.all([
    db.execute<{ waiting: number; running: number; failed: number }>(
      sql`select count(*) filter (where state in ('created', 'retry'))::int as waiting, count(*) filter (where state = 'active')::int as running, count(*) filter (where state = 'failed')::int as failed from pgboss.job where ${OURS}`,
    ),
    db.execute<{ queue: string; id: string; failed_at: string; message: string | null }>(
      sql`select name as queue, id::text, to_char(completed_on at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as failed_at, left(output->>'message', 200) as message from pgboss.job where state = 'failed' and ${OURS} order by completed_on desc limit ${SHOWN}`,
    ),
  ]);
  return { ...counts.rows[0], recent: recent.rows.map((job) => ({ queue: job.queue, id: job.id, failedAt: job.failed_at, code: errorCode(job.message) })) };
}

/**
 * Runs a failed job again, once per failure: the job must still be in the failure the person saw (`failedAt`). Two clicks
 * wait for each other at the access lock, and the second finds nothing to do.
 */
export async function retryFailedJob({ tx, id: actorId }: AdminStep, boss: PgBoss, job: Pick<FailedJob, "queue" | "id" | "failedAt">): Promise<Result> {
  const { rows } = await tx.execute(sql`select 1 from pgboss.job where name = ${job.queue} and id = ${job.id} and state = 'failed' and completed_on = ${job.failedAt}::timestamptz and ${OURS} for update`);
  if (!rows.length) return { ok: false, error: "job_gone" };
  try {
    // In a savepoint: a queue that allows one waiting job refuses a second.
    await tx.transaction((inner) => boss.retry(job.queue, job.id, { db: fromDrizzle(inner, sql) }));
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, error: "job_waiting" };
    throw error;
  }
  await tx.insert(accountEvent).values({ type: "job_retried", actorId, detail: `${job.queue} ${job.id}` });
  return { ok: true };
}
