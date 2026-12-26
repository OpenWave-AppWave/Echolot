import { and, asc, desc, eq, exists, inArray, lt } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { answer, answerReading, MEASUREMENTS, run, runStep } from "@/platform/db/schema";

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

export type Row = typeof answerReading.$inferSelect;
export const versionOf = ({ model, promptVersion }: Row) => `${promptVersion} ${model}`;
export type Chosen = { version: Version; /** By answer: the newest of this version that could be made. */ readings: Map<string, Row>; /** When the newest of them was made. */ at: number; /** Answers of the run that may be judged, and those of them with a row in this version. */ valid: number; read: number; failed: number };

/** The one version a report of a run speaks from: the newest that covers every answer, or the one that covers most of them. One that failed on more than a tenth counts only with what it read. */
export function choose(rows: Row[], valid: number): Chosen | null {
  const versions = [...Map.groupBy(rows, versionOf).values()].map((of) => {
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

/** The end of a reading that a version of the app with other instructions took up: one run is never read by two. */
export const APP_UPDATED = "reading_app_updated";
/** Whether an update cut off what this point zero read. It is measured once, so nobody can start it again. */
export async function isCutByUpdate(runId: string) {
  const steps = await db.select({ id: runStep.id }).from(runStep).innerJoin(run, eq(run.id, runStep.runId)).where(and(eq(run.id, runId), eq(run.kind, "point_zero"), eq(runStep.key, "read_answers"), eq(runStep.errorCode, APP_UPDATED)));
  return steps.length > 0;
}

const byTime = (rows: Row[]) => rows.toSorted((a, b) => a.readAt.getTime() - b.readAt.getTime());
/** The version that was the first to read every answer, with its first reading of each. Failures count as in `choose`. Null: none has yet. */
function firstWhole(rows: Row[], valid: number): Row[] | null {
  const read = new Map<string, Map<string, Row>>();
  const keep = (of: Map<string, Row>, one: Row) => {
    const known = of.get(one.answerId);
    if (!known || known.problem) of.set(one.answerId, one);
  };
  for (const one of byTime(rows)) {
    const of = read.get(versionOf(one)) ?? new Map<string, Row>();
    read.set(versionOf(one), of);
    keep(of, one);
    if (of.size < valid || [...of.values()].filter(({ problem }) => problem).length * 10 > valid) continue;
    // What failed then may have been read since.
    for (const other of byTime(rows)) if (versionOf(other) === versionOf(one)) keep(of, other);
    return [...of.values()];
  }
  return null;
}

/**
 * What a report of a run speaks from. The version is chosen from everything that is stored, so that a new name never brings
 * an older model back; only then the `outdated` readings leave it. `isAlone`: what the run read itself, where the first
 * later full reading of the same version stands in for an outdated one, and for an `unfinished` one the first that finished
 * it with the same register. `isCut`: once another version has read every answer, all of them come from that one. `again`:
 * the readings of a point zero that was read again; it speaks from them alone.
 */
export function readFor(stored: Row[], runId: string, { valid, isAlone, outdated, unfinished = new Set(), isCut = false, again = null }: { valid: number; isAlone: boolean; outdated: Set<Row>; /** With statements that were not compared with the whole register. */ unfinished?: Set<Row>; isCut?: boolean; again?: Row[] | null }): { chosen: Chosen | null; isOwn: boolean } {
  const own = ownReadings(stored, runId);
  const whole = isAlone ? (again ?? (isCut ? firstWhole(stored, valid) : null)) : null;
  const rows = whole ?? (isAlone ? own.rows : stored);
  const version = choose(rows, valid)?.version;
  const isOfIt = (one: Row) => one.model === version?.model && one.promptVersion === version.promptVersion;
  const full = isAlone ? byTime(stored.filter((one) => isOfIt(one) && !one.slim && !one.problem)) : [];
  const left = rows.filter(isOfIt).flatMap((one) => {
    const later = full.filter(({ answerId, readAt }) => answerId === one.answerId && readAt > one.readAt);
    // A reading of today's website does not stand in for one of the day of point zero.
    if (outdated.has(one)) return later.find((other) => !again || again.includes(other)) ?? [];
    return (unfinished.has(one) && later.find((other) => other.madeWith === one.madeWith && !unfinished.has(other))) || one;
  });
  return { chosen: choose(left, valid), isOwn: own.isOwn && !whole };
}

/** The answers of a run that may be judged, with their readings in every version. */
export async function readingsOf(runId: string) {
  const answers = await db.select().from(answer).where(and(eq(answer.runId, runId), eq(answer.state, "valid"))).orderBy(asc(answer.answeredAt), asc(answer.id));
  const rows = answers.length ? await db.select().from(answerReading).where(inArray(answerReading.answerId, answers.map(({ id }) => id))) : [];
  return { answers, rows };
}
