import { and, asc, desc, eq, exists, inArray, lt } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { answer, answerReading, run } from "@/platform/db/schema";

/** Runs that ask the assistants. */
export const MEASURING = ["trial", "point_zero", "cycle", "monthly"] as const;

/** A model and a prompt: two readings are compared only when both are the same. */
export type Version = { model: string; promptVersion: number };
export const isSame = (a: Version, b: Version) => a.model === b.model && a.promptVersion === b.promptVersion;

export async function lastMeasuring(siteId: string, before?: Date) {
  const [found] = await db.select().from(run).where(and(eq(run.siteId, siteId), inArray(run.kind, [...MEASURING]), before && lt(run.createdAt, before))).orderBy(desc(run.createdAt)).limit(1);
  return found ?? null;
}

/** The last measurement that has ended and has answers: one that still runs has not asked everything. */
export async function lastAnswered(siteId: string) {
  const answers = db.select().from(answer).where(eq(answer.runId, run.id));
  const [found] = await db.select({ id: run.id, at: run.createdAt }).from(run).where(and(eq(run.siteId, siteId), inArray(run.kind, [...MEASURING]), inArray(run.status, ["done", "partial", "failed"]), exists(answers))).orderBy(desc(run.createdAt)).limit(1);
  return found ?? null;
}

type Row = typeof answerReading.$inferSelect;
export type Chosen = { version: Version; /** By answer: the newest of this version that could be made. */ readings: Map<string, Row>; /** Answers of the run that may be judged, and those of them with a row in this version. */ valid: number; read: number; failed: number };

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

/** The answers of a run that may be judged, with their readings in every version. */
export async function readingsOf(runId: string) {
  const answers = await db.select().from(answer).where(and(eq(answer.runId, runId), eq(answer.state, "valid"))).orderBy(asc(answer.answeredAt), asc(answer.id));
  const rows = answers.length ? await db.select().from(answerReading).where(inArray(answerReading.answerId, answers.map(({ id }) => id))) : [];
  return { answers, rows };
}
