import { and, asc, desc, eq, exists, inArray, lt, ne, or } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/platform/db/client";
import { isEnded } from "@/platform/db/ended-run";
import { answer, answerReading, MEASUREMENTS, run } from "@/platform/db/schema";

const VERSION = z.object({ model: z.string(), canonical: z.string().nullable(), promptVersion: z.number() });
/** A model and a prompt: two readings are compared only when both are the same. `canonical`: the dated name of the model, as another one is another model; null when nobody kept it. */
export type Version = z.infer<typeof VERSION>;
/** What a run that reads point zero again was asked to read it with. Null for any other run. */
export const rereadWith = (parameters: Record<string, unknown>): Version | null => VERSION.safeParse(parameters.zero).data ?? null;

const ended = () => and(isEnded(), exists(db.select().from(answer).where(eq(answer.runId, run.id))));
/** The measurements of a site. A cycle starts by itself and takes hours: until it has ended with answers, everything stays on the one before it. */
export const measurementsOf = (siteId: string) => and(eq(run.siteId, siteId), inArray(run.kind, [...MEASUREMENTS]), or(ne(run.kind, "cycle"), ended()));

/** The newest measurement. `isZero`: no cycle, as point zero stays the one that others are compared with. */
export async function lastMeasuring(siteId: string, { before, isZero }: { before?: Date; isZero?: boolean } = {}) {
  const [found] = await db.select().from(run).where(and(measurementsOf(siteId), isZero ? ne(run.kind, "cycle") : undefined, before && lt(run.createdAt, before))).orderBy(desc(run.createdAt)).limit(1);
  return found ?? null;
}

/** The last measurement that has ended and has answers, or this one: one that still runs has not asked everything. */
export async function lastAnswered(siteId: string, runId?: string) {
  const [found] = await db.select({ id: run.id, at: run.createdAt }).from(run).where(and(measurementsOf(siteId), ended(), runId ? eq(run.id, runId) : undefined)).orderBy(desc(run.createdAt)).limit(1);
  return found ?? null;
}

export type Row = typeof answerReading.$inferSelect;
export const versionOf = ({ model, canonical, promptVersion }: Version) => JSON.stringify([promptVersion, model, canonical]);
export type Chosen = { version: Version; /** By answer: the newest of this version that could be made. */ readings: Map<string, Row>; /** When the newest of them was made. */ at: number; /** Answers of the run that may be judged, and those of them with a row in this version. */ valid: number; read: number; failed: number };

/** The one version a report of a run speaks from: the newest that covers every answer, or the one that covers most of them. One that failed on more than a tenth counts only with what it read. */
export function choose(rows: Row[], valid: number): Chosen | null {
  const versions = [...Map.groupBy(rows, versionOf).values()].map((of) => {
    const readings = new Map(of.toSorted((a, b) => Number(!a.problem) - Number(!b.problem) || a.readAt.getTime() - b.readAt.getTime()).map((one) => [one.answerId, one]));
    return { version: { model: of[0].model, canonical: of[0].canonical, promptVersion: of[0].promptVersion }, readings, valid, read: readings.size, failed: [...readings.values()].filter(({ problem }) => problem).length, at: Math.max(...of.map(({ readAt }) => readAt.getTime())) };
  });
  const covers = ({ read, failed }: { read: number; failed: number }) => (failed * 10 <= read ? read : read - failed);
  const [best] = versions.sort((a, b) => covers(b) - covers(a) || b.at - a.at);
  return best ?? null;
}

/** What a run read itself, whatever read its answers later. One that could read nothing speaks through the first run that did. */
export function ownReadings(rows: Row[], runId: string): { rows: Row[]; isOwn: boolean; from: string } {
  const byRun = Map.groupBy(rows.filter(({ problem }) => !problem).toSorted((a, b) => a.readAt.getTime() - b.readAt.getTime()), (one) => one.runId);
  const isOwn = byRun.has(runId);
  const from = isOwn ? runId : (byRun.keys().next().value ?? runId);
  return { rows: rows.filter((one) => one.runId === from), isOwn, from };
}

/** The end of a reading that a version of the app with other instructions took up: one run is never read by two. */
export const APP_UPDATED = "reading_app_updated";

/** The answers of a run that may be judged, with their readings in every version. */
export async function readingsOf(runId: string) {
  const answers = await db.select().from(answer).where(and(eq(answer.runId, runId), eq(answer.state, "valid"))).orderBy(asc(answer.answeredAt), asc(answer.id));
  const rows = answers.length ? await db.select().from(answerReading).where(inArray(answerReading.answerId, db.select({ id: answer.id }).from(answer).where(and(eq(answer.runId, runId), eq(answer.state, "valid"))))) : [];
  return { answers, rows };
}
