import { and, asc, desc, eq, exists, inArray, lt } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { answer, answerReading, MEASUREMENTS, run } from "@/platform/db/schema";

/** A model and a prompt: two readings are compared only when both are the same. */
export type Version = { model: string; promptVersion: number };

export async function lastMeasuring(siteId: string, before?: Date) {
  const [found] = await db.select().from(run).where(and(eq(run.siteId, siteId), inArray(run.kind, [...MEASUREMENTS]), before && lt(run.createdAt, before))).orderBy(desc(run.createdAt)).limit(1);
  return found ?? null;
}

/** The last measurement that has ended and has answers, or this one: one that still runs has not asked everything. */
export async function lastAnswered(siteId: string, runId?: string) {
  const answers = db.select().from(answer).where(eq(answer.runId, run.id));
  const [found] = await db.select({ id: run.id, at: run.createdAt }).from(run).where(and(eq(run.siteId, siteId), inArray(run.kind, [...MEASUREMENTS]), inArray(run.status, ["done", "partial", "failed"]), exists(answers), runId ? eq(run.id, runId) : undefined)).orderBy(desc(run.createdAt)).limit(1);
  return found ?? null;
}

type Row = typeof answerReading.$inferSelect;
export type Chosen = { version: Version; /** By answer: the newest of this version that could be made. */ readings: Map<string, Row>; /** When the newest of them was made. */ at: number; /** Answers of the run that may be judged, and those of them with a row in this version. */ valid: number; read: number; failed: number };

/** The one version a report of a run speaks from: the newest that covers every answer, or the one that covers most of them. One that failed on more than a tenth counts only with what it read. */
export function choose(rows: Row[], valid: number): Chosen | null {
  const versions = [...Map.groupBy(rows, ({ model, promptVersion }) => `${promptVersion} ${model}`).values()].map((of) => {
    const readings = new Map(of.toSorted((a, b) => Number(!a.problem) - Number(!b.problem) || a.readAt.getTime() - b.readAt.getTime()).map((one) => [one.answerId, one]));
    return { version: { model: of[0].model, promptVersion: of[0].promptVersion }, readings, valid, read: readings.size, failed: [...readings.values()].filter(({ problem }) => problem).length, at: Math.max(...of.map(({ readAt }) => readAt.getTime())) };
  });
  const covers = ({ read, failed }: { read: number; failed: number }) => (failed * 10 <= read ? read : read - failed);
  const [best] = versions.sort((a, b) => covers(b) - covers(a) || b.at - a.at);
  return best ?? null;
}

/** What a run read itself, whatever read its answers later. One that could read nothing speaks through the first run that did. */
export function ownReadings(rows: Row[], runId: string): { rows: Row[]; isOwn: boolean } {
  const byRun = Map.groupBy(rows.filter(({ problem }) => !problem).toSorted((a, b) => a.readAt.getTime() - b.readAt.getTime()), (one) => one.runId);
  const isOwn = byRun.has(runId);
  const from = isOwn ? runId : (byRun.keys().next().value ?? runId);
  return { rows: rows.filter((one) => one.runId === from), isOwn };
}

/**
 * What a report of a run speaks from. The version is chosen from everything that is stored, so that a new name never brings
 * an older model back; only then the `outdated` readings leave it. `isAlone`: what the run read itself, where the first
 * later full reading of the same version stands in for an outdated one.
 */
export function readFor(stored: Row[], runId: string, { valid, isAlone, outdated }: { valid: number; isAlone: boolean; outdated: Set<Row> }): { chosen: Chosen | null; isOwn: boolean } {
  const own = ownReadings(stored, runId);
  const rows = isAlone ? own.rows : stored;
  const version = choose(rows, valid)?.version;
  const isOfIt = (one: Row) => one.model === version?.model && one.promptVersion === version.promptVersion;
  const full = isAlone ? stored.filter((one) => isOfIt(one) && !one.slim && !one.problem).toSorted((a, b) => a.readAt.getTime() - b.readAt.getTime()) : [];
  const left = rows.filter(isOfIt).flatMap((one) => (outdated.has(one) ? (full.find(({ answerId, readAt }) => answerId === one.answerId && readAt > one.readAt) ?? []) : [one]));
  return { chosen: choose(left, valid), isOwn: own.isOwn };
}

/** The answers of a run that may be judged, with their readings in every version. */
export async function readingsOf(runId: string) {
  const answers = await db.select().from(answer).where(and(eq(answer.runId, runId), eq(answer.state, "valid"))).orderBy(asc(answer.answeredAt), asc(answer.id));
  const rows = answers.length ? await db.select().from(answerReading).where(inArray(answerReading.answerId, answers.map(({ id }) => id))) : [];
  return { answers, rows };
}
