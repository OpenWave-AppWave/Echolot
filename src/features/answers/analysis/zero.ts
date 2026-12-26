import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { answer, answerReading, answerRuling, answerSource, question, run, UNDER_WAY } from "@/platform/db/schema";
import { current } from "@/platform/providers/openrouter";
import { type Us, usOf } from "./material";
import { mayBeOurs } from "./outcome";
import { PROMPT_VERSION } from "./prompt";
import { choose, type Chosen, lastMeasuring, ownReadings, rereadWith, type Row, type Version, versionOf } from "./versions";

/** The runs a person started to read point zero again, from the oldest, and what each was to read with. Everything they read is held against the facts of the first reading. */
export async function rereadsOf(siteId: string): Promise<Map<string, Version>> {
  const runs = await db.select({ id: run.id, parameters: run.parameters }).from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "analysis"), sql`${run.parameters} ? 'zero'`)).orderBy(asc(run.createdAt));
  return new Map(runs.flatMap(({ id, parameters }) => {
    const version = rereadWith(parameters);
    return version ? [[id, version] as const] : [];
  }));
}

/** Which readings of its answers count for point zero: its own, those of the run it speaks through when it could read nothing, those of a run that read it again, and slim ones, which never saw a register. `stored`: all of them. */
export function countsForZero(stored: Row[], zeroId: string, rereads: Pick<Map<string, unknown>, "has">): (one: Row) => boolean {
  const { from } = ownReadings(stored, zeroId);
  return ({ runId, slim }) => runId === zeroId || runId === from || rereads.has(runId) || slim;
}

/** Every answer has its reading, and no more than a tenth of them failed, as in `choose`. */
const isWhole = (chosen: Chosen | null): chosen is Chosen => !!chosen && chosen.read === chosen.valid && chosen.failed * 10 <= chosen.read;

/**
 * The readings point zero speaks from once it was read again: those of the version a person asked for last, of the ones that
 * have read all of it. That may be the first one again, with nothing left to read. Null: no version that was asked for has.
 * A name added since takes no version away, or it would bring the older model back.
 */
export function inForce(stored: Row[], valid: number, zeroId: string, rereads: Map<string, Version>): Row[] | null {
  const read = Map.groupBy(stored.filter(countsForZero(stored, zeroId, rereads)), versionOf);
  const last = [...rereads.values()].findLast((asked) => isWhole(choose(read.get(versionOf(asked)) ?? [], valid)));
  return (last && read.get(versionOf(last))) ?? null;
}

/** The valid answers of a run, and whether each may speak of our firm. */
export async function answersWith(us: Us, runId: string) {
  const [stored, sources] = await Promise.all([
    db.select({ id: answer.id, text: answer.text, businesses: answer.businesses, basket: question.basket, isUs: answerRuling.isUs }).from(answer).innerJoin(question, eq(question.id, answer.questionId)).leftJoin(answerRuling, eq(answerRuling.answerId, answer.id)).where(and(eq(answer.runId, runId), eq(answer.state, "valid"))),
    db.select({ answerId: answerSource.answerId, url: answerSource.url, host: answerSource.host, cited: answerSource.cited }).from(answerSource).innerJoin(answer, eq(answer.id, answerSource.answerId)).where(eq(answer.runId, runId)),
  ]);
  const sourcesOf = Map.groupBy(sources, ({ answerId }) => answerId);
  return stored.map((one) => ({ ...one, isNamed: mayBeOurs({ ...one, text: one.text!, sources: sourcesOf.get(one.id) ?? [] }, us) }));
}

type Standing = { state: "none" | "due" | "partial" | "ready"; /** The current model and instructions. */ now: Version | null; /** Answers of point zero that they have read. */ done: number; total: number; unread: Awaited<ReturnType<typeof answersWith>> };
/**
 * Whether later results may be compared with point zero. `due`: it speaks from another model or other instructions than the
 * current ones, until a person has it read again. `partial`: from the current ones, with more missing than a tenth or an
 * answer that has become ours. `ready`: from the current ones, and whole. `none`: the last measurement is no point zero, or
 * nobody can read. It never starts anything.
 */
export async function zeroStanding(siteId: string): Promise<Standing> {
  const none: Standing = { state: "none", now: null, done: 0, total: 0, unread: [] };
  const [measured, us, { reading }] = await Promise.all([lastMeasuring(siteId), usOf(siteId), current()]);
  if (measured?.kind !== "point_zero" || (UNDER_WAY as readonly string[]).includes(measured.status) || !us || !reading) return none;
  const [answers, rows, rereads] = await Promise.all([
    answersWith(us, measured.id),
    db.select({ row: answerReading }).from(answerReading).innerJoin(answer, eq(answer.id, answerReading.answerId)).where(and(eq(answer.runId, measured.id), eq(answer.state, "valid"))),
    rereadsOf(siteId),
  ]);
  if (!answers.length) return none;
  const now = { model: reading.id, canonical: reading.canonical, promptVersion: PROMPT_VERSION };
  const isNow = (one: Version | undefined) => !!one && versionOf(one) === versionOf(now);
  const stored = rows.map(({ row }) => row);
  // The version `readFor` chooses for the report of point zero.
  const speaks = choose(inForce(stored, answers.length, measured.id, rereads) ?? ownReadings(stored, measured.id).rows, answers.length)?.version;
  const named = new Set(answers.flatMap(({ id, isNamed }) => (isNamed ? [id] : [])));
  // Nobody looked for the firm in a slim reading of an answer that is ours now.
  const counts = countsForZero(stored, measured.id, rereads);
  const chosen = choose(stored.filter((row) => isNow(row) && counts(row) && !(row.slim && named.has(row.answerId))), answers.length);
  const unread = answers.filter(({ id }) => chosen?.readings.get(id)?.problem !== null);
  return { state: !isNow(speaks) ? "due" : isWhole(chosen) ? "ready" : "partial", now, done: answers.length - unread.length, total: answers.length, unread };
}
