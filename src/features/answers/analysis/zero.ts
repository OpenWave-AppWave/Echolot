import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { answer, answerReading, answerRuling, answerSource, question, run, UNDER_WAY } from "@/platform/db/schema";
import { current } from "@/platform/providers/openrouter";
import { type Us, usOf } from "./material";
import { mayBeOurs } from "./outcome";
import { PROMPT_VERSION } from "./prompt";
import { choose, type Chosen, lastMeasuring, ownReadings, rereadWith, type Row, type Version, versionOf } from "./versions";

/** What a person asked point zero to be read again with, and when. */
type Asked = Version & { at: Date };
/** The runs a person started to read this point zero again, from the oldest. Everything they read is held against the facts of the first reading. */
export async function rereadsOf(siteId: string, zeroId: string): Promise<Map<string, Asked>> {
  const runs = await db.select({ id: run.id, parameters: run.parameters, at: run.createdAt }).from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "analysis"), sql`${run.parameters} ? 'zero'`)).orderBy(asc(run.createdAt));
  const found = await Promise.all(runs.map(async ({ id, parameters, at }) => {
    const version = rereadWith(parameters);
    return version && (await lastMeasuring(siteId, { before: at, isZero: true }))?.id === zeroId ? [[id, { ...version, at }] as const] : [];
  }));
  return new Map(found.flat());
}

const byTime = (rows: Row[]) => rows.toSorted((a, b) => a.readAt.getTime() - b.readAt.getTime());
type Sets = { rereads: Map<string, Asked>; outdated: Set<Row>; /** With statements that were not compared with the whole register. */ unfinished?: Set<Row> };

/**
 * The readings that a run alone, and so point zero, has in a version: the one rule for its report, its standing and what is
 * not paid for again. They are what the run read itself, or the run it speaks through. There the first later full reading
 * stands in for an `outdated` one, and for an `unfinished` one the first that finished it with the same register. What
 * failed or is missing stays so until a person has point zero read again with this version. Then the first usable reading of
 * those runs counts, or one without the register that was there when the last of them was asked for.
 */
export function rowsAlone(stored: Row[], runId: string, version: Version, { rereads, outdated, unfinished = new Set() }: Sets): Row[] {
  const of = byTime(stored.filter((one) => versionOf(one) === versionOf(version)));
  const { from } = ownReadings(stored, runId);
  const base = (rereads.has(from) ? [] : of.filter((one) => one.runId === from)).flatMap((one) => {
    const later = of.filter((other) => other.answerId === one.answerId && other.readAt > one.readAt && !other.slim && !other.problem);
    if (outdated.has(one)) return later[0] ?? [];
    return (unfinished.has(one) && later.find((other) => other.madeWith === one.madeWith && !unfinished.has(other))) || one;
  });
  const asked = [...rereads.values()].findLast((one) => versionOf(one) === versionOf(version));
  if (!asked) return base;
  const read = new Set(base.flatMap(({ answerId, problem }) => (problem ? [] : [answerId])));
  const more = of.filter((one) => !read.has(one.answerId) && !outdated.has(one) && (rereads.has(one.runId) || (one.slim && !one.problem && one.readAt < asked.at)));
  return [...base, ...[...Map.groupBy(more, ({ answerId }) => answerId).values()].map((rows) => rows.find(({ problem }) => !problem) ?? rows.at(-1)!)];
}

/** Every answer has its reading, and no more than a tenth of them failed, as in `choose`. */
const isWhole = (chosen: Chosen | null): chosen is Chosen => !!chosen && chosen.read === chosen.valid && chosen.failed * 10 <= chosen.read;

/**
 * The version point zero speaks from once it was read again: the one a person asked for last, of those that have read all of
 * it. That may be the first one again, with nothing left to read. Undefined: no version that was asked for has. A name added
 * since takes no version away, or it would bring the older model back.
 */
export const inForce = (stored: Row[], valid: number, zeroId: string, rereads: Map<string, Asked>): Version | undefined =>
  [...rereads.values()].findLast((asked) => isWhole(choose(rowsAlone(stored, zeroId, asked, { rereads, outdated: new Set() }), valid)));

/** The version a run speaks from by itself, whatever ran later. A name added since changes nothing here either. */
const versionAlone = (stored: Row[], valid: number, runId: string, rereads: Map<string, Asked>): Version | undefined =>
  inForce(stored, valid, runId, rereads) ?? choose(ownReadings(stored, runId).rows, valid)?.version;

/**
 * What a report of a run speaks from. The version is chosen from everything that is stored, so that a new name never brings
 * an older model back; only then the `outdated` readings leave it. `isAlone`: as `rowsAlone` says. `isReread`: from a version
 * that a person asked for. `readAgain`: when the last reading by a run that reads point zero again was made, if one is here.
 */
export function readFor(stored: Row[], runId: string, { valid, isAlone, outdated, unfinished, rereads = new Map() }: { valid: number; isAlone: boolean } & Omit<Sets, "rereads"> & Partial<Pick<Sets, "rereads">>): { chosen: Chosen | null; isOwn: boolean; isReread: boolean; readAgain: Date | null } {
  const { isOwn } = ownReadings(stored, runId);
  if (!isAlone) {
    const version = choose(stored, valid)?.version;
    return { chosen: version ? choose(stored.filter((one) => versionOf(one) === versionOf(version) && !outdated.has(one)), valid) : null, isOwn, isReread: false, readAgain: null };
  }
  const version = versionAlone(stored, valid, runId, rereads);
  const isReread = !!inForce(stored, valid, runId, rereads);
  const chosen = version ? choose(rowsAlone(stored, runId, version, { rereads, outdated, unfinished }), valid) : null;
  const usable = [...(chosen?.readings.values() ?? [])].filter(({ problem }) => !problem);
  const readAgain = byTime(usable.filter((one) => rereads.has(one.runId))).at(-1)?.readAt ?? null;
  // Asked for again, it may still be what the run read itself.
  return { chosen, isOwn: !readAgain && (isReread ? usable.some((one) => one.runId === runId) : isOwn), isReread, readAgain };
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

/** The answers of point zero with everything that decides which of their readings count. */
async function zeroOf(siteId: string, us: Us, zeroId: string) {
  const [answers, rows, rereads] = await Promise.all([
    answersWith(us, zeroId),
    db.select({ row: answerReading }).from(answerReading).innerJoin(answer, eq(answer.id, answerReading.answerId)).where(and(eq(answer.runId, zeroId), eq(answer.state, "valid"))),
    rereadsOf(siteId, zeroId),
  ]);
  const stored = rows.map(({ row }) => row);
  const named = new Set(answers.flatMap(({ id, isNamed }) => (isNamed ? [id] : [])));
  // Nobody looked for the firm in a slim reading of an answer that is ours now.
  return { answers, stored, rereads, outdated: new Set(stored.filter(({ slim, problem, answerId }) => slim && !problem && named.has(answerId))) };
}

/** The answers of point zero that a run which reads it again with this version has nothing to pay for. */
export async function readOfZero(siteId: string, us: Us, zeroId: string, version: Version): Promise<Set<string>> {
  const { stored, ...sets } = await zeroOf(siteId, us, zeroId);
  return new Set(rowsAlone(stored, zeroId, version, sets).flatMap(({ answerId, problem }) => (problem ? [] : [answerId])));
}

type Standing = { /** The run it is about; null for `none`. */ zero: typeof run.$inferSelect | null; state: "none" | "due" | "partial" | "ready"; /** The current model and instructions. */ now: Version | null; /** Answers of point zero that they have read. */ done: number; total: number; unread: Awaited<ReturnType<typeof answersWith>> };
/**
 * Whether later results may be compared with point zero. `due`: it speaks from another model or other instructions than the
 * current ones, until a person has it read again. `partial`: from the current ones, with more missing than a tenth or an
 * answer that has become ours. `ready`: from the current ones, and whole. `none`: there is no point zero, a trial is newer, or
 * nobody can read. It never starts anything.
 */
export async function zeroStanding(siteId: string): Promise<Standing> {
  const none: Standing = { zero: null, state: "none", now: null, done: 0, total: 0, unread: [] };
  const [measured, us, { reading }] = await Promise.all([lastMeasuring(siteId, { isZero: true }), usOf(siteId), current()]);
  if (measured?.kind !== "point_zero" || (UNDER_WAY as readonly string[]).includes(measured.status) || !us || !reading) return none;
  const { answers, stored, rereads, outdated } = await zeroOf(siteId, us, measured.id);
  if (!answers.length) return none;
  const now = { model: reading.id, canonical: reading.canonical, promptVersion: PROMPT_VERSION };
  const isNow = (one: Version | undefined) => !!one && versionOf(one) === versionOf(now);
  const chosen = choose(rowsAlone(stored, measured.id, now, { rereads, outdated }), answers.length);
  const unread = answers.filter(({ id }) => chosen?.readings.get(id)?.problem !== null);
  return { zero: measured, state: !isNow(versionAlone(stored, answers.length, measured.id, rereads)) ? "due" : isWhole(chosen) ? "ready" : "partial", now, done: answers.length - unread.length, total: answers.length, unread };
}
