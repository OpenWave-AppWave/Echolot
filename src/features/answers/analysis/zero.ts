import { and, eq, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { answer, answerReading, answerRuling, answerSource, question, run, UNDER_WAY } from "@/platform/db/schema";
import { current } from "@/platform/providers/openrouter";
import { type Us, usOf } from "./material";
import { mayBeOurs } from "./outcome";
import { PROMPT_VERSION } from "./prompt";
import { choose, type Chosen, lastMeasuring, type Row, versionOf } from "./versions";

/** The runs a person started to read point zero again. Everything they read is held against the facts of the first reading. */
export const rereadsOf = async (siteId: string) =>
  new Set((await db.select({ id: run.id }).from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "analysis"), sql`${run.parameters}->>'zero' = 'true'`))).map(({ id }) => id));

/** Whether a reading counts for point zero: its own, one of a run that read it again, or a slim one, which never saw a register. */
export const countsForZero = ({ runId, slim }: Pick<Row, "runId" | "slim">, zeroId: string, rereads: Set<string>) => runId === zeroId || rereads.has(runId) || slim;

/** Every answer has its reading, and no more than a tenth of them failed, as in `choose`. */
const isWhole = (chosen: Chosen | null): chosen is Chosen => !!chosen && chosen.read === chosen.valid && chosen.failed * 10 <= chosen.read;

/**
 * The readings point zero speaks from once it was read again: those of the newest version that has read all of it. Null: no
 * later version has. A name added since takes no version away, or it would bring the older model back.
 */
export function inForce(stored: Row[], valid: number, zeroId: string, rereads: Set<string>): Row[] | null {
  const versions = [...Map.groupBy(stored.filter((one) => countsForZero(one, zeroId, rereads)), versionOf).values()].flatMap((rows) => {
    const again = rows.filter(({ runId }) => rereads.has(runId));
    return again.length && isWhole(choose(rows, valid)) ? [{ rows, at: Math.max(...again.map(({ readAt }) => readAt.getTime())) }] : [];
  });
  return versions.sort((a, b) => b.at - a.at)[0]?.rows ?? null;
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

type Standing = { state: "none" | "due" | "ready"; /** Answers of point zero that the current model and instructions have read. */ done: number; total: number; unread: Awaited<ReturnType<typeof answersWith>> };
/**
 * Whether later results may be compared with point zero: `ready` once the current model and instructions have read all of it,
 * `due` until then. `none`: the last measurement is no point zero, or nobody can read. It never starts anything.
 */
export async function zeroStanding(siteId: string): Promise<Standing> {
  const none: Standing = { state: "none", done: 0, total: 0, unread: [] };
  const [measured, us, { reading }] = await Promise.all([lastMeasuring(siteId), usOf(siteId), current()]);
  if (measured?.kind !== "point_zero" || (UNDER_WAY as readonly string[]).includes(measured.status) || !us || !reading) return none;
  const [answers, rows, rereads] = await Promise.all([
    answersWith(us, measured.id),
    db.select({ row: answerReading }).from(answerReading).innerJoin(answer, eq(answer.id, answerReading.answerId)).where(and(eq(answer.runId, measured.id), eq(answer.state, "valid"), eq(answerReading.model, reading.id), eq(answerReading.promptVersion, PROMPT_VERSION))),
    rereadsOf(siteId),
  ]);
  if (!answers.length) return none;
  const named = new Set(answers.flatMap(({ id, isNamed }) => (isNamed ? [id] : [])));
  // Nobody looked for the firm in a slim reading of an answer that is ours now.
  const chosen = choose(rows.flatMap(({ row }) => (countsForZero(row, measured.id, rereads) && !(row.slim && named.has(row.answerId)) ? [row] : [])), answers.length);
  const unread = answers.filter(({ id }) => chosen?.readings.get(id)?.problem !== null);
  return { state: isWhole(chosen) ? "ready" : "due", done: answers.length - unread.length, total: answers.length, unread };
}
