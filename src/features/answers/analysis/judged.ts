import { and, asc, eq, gt, inArray, isNotNull } from "drizzle-orm";
import { isOwn, type Own, pageOf } from "@/lib/own-address";
import { onePrice } from "@/lib/terms";
import { isTodays, loose, numbersIn } from "@/lib/text";
import type { LocalBusiness, PriceOwner, Verdict } from "@/platform/db/answer-kinds";
import { db } from "@/platform/db/client";
import { kept } from "@/platform/db/kept";
import { answer, answerRuling, answerSource, answerStatement, fact, pageReading, question, run, site, siteProposal, statementDecision, user } from "@/platform/db/schema";

import { answersVersion } from "./data-version";
import { detect, isNamed } from "./detect";
import { type Judged, provenIn } from "./figures";
import { hostsOf, type Rival, type Us, usOf } from "./material";
import { NOT_CONFIRMED } from "./checked";
import { mayBeOurs, outcomeOf } from "./outcome";
import { isPortal } from "./sources";
import { type Chosen, lastMeasuring, ownReadings, readingsOf, versionOf } from "./versions";
import { readFor, rereadsOf } from "./zero";

/** A statement in one form: a later reading that finds the same words finds the decision about them too. One sentence may give two amounts. */
export const statementKey = ({ type, quote, value }: { type: string; quote: string; value: string }) => `${type} ${loose(quote)} ${numbersIn(value).join(" ")}`;

export type StatementNow = {
  key: string;
  type: (typeof answerStatement.$inferSelect)["type"];
  quote: string;
  value: string;
  priceOf: PriceOwner | null;
  verdict: Verdict | null;
  unchecked: string | null;
  /** What the register says. */
  known: { subject: string | null; value: string } | null;
  decided: { by: string; at: Date } | null;
};
export type AnswerNow = Judged & { id: string; question: string; text: string; sources: (typeof answerSource.$inferSelect)[]; statements: StatementNow[]; quote: string | null; problem: string | null; isUs: boolean | null; answeredAt: Date };
export type Report = { us: Us; /** The competitors: those a member chose, and those the answers proved. Without any there is no share. */ rivals: Rival[]; chosen: Chosen | null; /** The run read its answers itself. */ isOwn: boolean; /** Point zero speaks from a later reading that a person asked for. */ isReread: boolean; /** When a run that a person started to read point zero again made the last of these readings. Null: none of them. */ readAgain: Date | null; /** The runs these readings come from, and those that were to read point zero again with this version: they take what is there. */ readBy: Set<string>; answers: AnswerNow[] };

/** A price a reader called out of date that is the one of the register in another spelling: readings stored before the code compared them. */
function isCurrent({ type, verdict, value, quote }: typeof answerStatement.$inferSelect, known: { value: string } | null) {
  if (type !== "price" || verdict !== "stale" || !known) return false;
  return onePrice(value, known.value, quote);
}

const ownOfRival = (rival: Rival): Own => hostsOf(rival).map((host) => ({ host, basePath: "" }));
/** Whether a recommended name is that of a chosen competitor. One seen only in Google is saved under its address. */
const isRival = (rival: Rival, name: string) =>
  isNamed(detect(name, { names: [rival.name], context: [], notUs: [] }, true)) || isOwn(name, ownOfRival(rival)) || hostsOf(rival).some((host) => loose(name) === loose(host.split(".")[0]));

/** The chosen competitors with those the answers prove, and every answer with all of them that it recommends. `cards`: of all these answers. */
export function competing<One extends Judged>({ own, names, rivals }: Pick<Us, "own" | "names" | "rivals">, answers: One[], cards: LocalBusiness[]): { rivals: Rival[]; answers: One[] } {
  // A card says by its address whose firm it is, whatever the title.
  const isCardOf = (name: string, of: Own) => cards.some(({ title, url }) => url && loose(title) === loose(name) && isOwn(url, of));
  const isKnown = (name: string) => isPortal(name) || isOwn(name, own) || isNamed(detect(name, names, true)) || isCardOf(name, own) || rivals.some((rival) => isRival(rival, name) || isCardOf(name, ownOfRival(rival)));
  const proven = provenIn(answers, isKnown).map((one): Rival => ({ ...one, host: null }));
  return {
    rivals: [...rivals, ...proven],
    answers: answers.map((one) => ({ ...one, rivals: [...one.rivals, ...proven.filter(({ id }) => one.outcome.list.some((name) => loose(name) === id)).map(({ id }) => id)] })),
  };
}

/** Titles of the site's pages as one run read them. The website writes its name after some and an assistant cuts the long ones. */
async function titlesIn(runIds: string[], displayUrl: string) {
  const rows = await db.select().from(pageReading).where(and(inArray(pageReading.runId, runIds), eq(pageReading.how, "html"), isNotNull(pageReading.title))).orderBy(asc(pageReading.at));
  return new Map(rows.flatMap(({ address, title, problem }) => (problem ? [] : [[pageOf(new URL(address, displayUrl).href), title!] as const])));
}
/**
 * Everything that is known about the answers of one run, put together from what is stored. `isAlone`: as the run itself
 * read them and the website, whatever ran later; what a person decided counts either way. A point zero that was read again
 * speaks from that reading, and with `isOriginal` from the one before. The competitors are those of the list when the run
 * began, and with `isListNow` those of the list as it is now.
 */
export async function reportOf(siteId: string, runId: string, isAlone = false, isOriginal = false, isListNow = false): Promise<Report | null> {
  return reports(`${siteId} ${runId} ${isAlone} ${isOriginal} ${isListNow}`, await answersVersion(siteId), () => putTogether(siteId, runId, isAlone, isOriginal, isListNow));
}
/** Some megabytes each: of a site its last measurement, read both ways, and point zero. */
const reports = kept<Report | null>(16);
async function putTogether(siteId: string, runId: string, isAlone: boolean, isOriginal: boolean, isListNow: boolean): Promise<Report | null> {
  const [began] = await db.select({ at: run.createdAt }).from(run).where(eq(run.id, runId));
  const [us, { answers, rows }, [home], rereads] = await Promise.all([usOf(siteId, isListNow ? undefined : began?.at), readingsOf(runId), db.select({ displayUrl: site.displayUrl }).from(site).where(eq(site.id, siteId)), isAlone ? rereadsOf(siteId, runId) : undefined]);
  if (!us) return null;
  const stored = isOriginal ? rows.filter((one) => !rereads?.has(one.runId)) : rows;
  if (!answers.length) return { us, rivals: us.rivals, chosen: null, isOwn: false, isReread: false, readAgain: null, readBy: new Set(), answers: [] };
  const ofRun = db.select({ id: answer.id }).from(answer).where(and(eq(answer.runId, runId), eq(answer.state, "valid")));
  const [questions, sources, rulings] = await Promise.all([
    db.select().from(question).where(inArray(question.id, [...new Set(answers.map(({ questionId }) => questionId))])),
    db.select().from(answerSource).where(inArray(answerSource.answerId, ofRun)).orderBy(asc(answerSource.position)),
    db.select().from(answerRuling).where(inArray(answerRuling.answerId, ofRun)),
  ]);
  const asked = new Map(questions.map((one) => [one.id, one]));
  const sourcesBy = Map.groupBy(sources, ({ answerId }) => answerId);
  const given = new Map(answers.map((one) => [one.id, { text: one.text!, businesses: one.businesses, sources: sourcesBy.get(one.id) ?? [], basket: asked.get(one.questionId)!.basket, isUs: rulings.find(({ answerId }) => answerId === one.id)?.isUs ?? null }]));
  // Nobody looked for the firm in a slim reading. When a new name or a word of a person puts it there, the answer is not read, which is no miss.
  const outdated = new Set(stored.filter(({ slim, problem, answerId }) => slim && !problem && mayBeOurs(given.get(answerId)!, us)));
  const open = isAlone && stored.length ? await db.selectDistinct({ id: answerStatement.readingId }).from(answerStatement).where(and(inArray(answerStatement.readingId, stored.map(({ id }) => id)), eq(answerStatement.unchecked, NOT_CONFIRMED))) : [];
  const unfinished = new Set(stored.filter(({ id }) => open.some((one) => one.id === id)));
  const { chosen, isOwn: isOwnReading, isReread, readAgain } = readFor(stored, runId, { valid: answers.length, isAlone, outdated, unfinished, rereads: isOriginal ? undefined : rereads });
  const readings = chosen ? [...chosen.readings.values()] : [];
  const again = [...(rereads ?? [])].filter(([, version]) => chosen && versionOf(version) === versionOf(chosen.version));
  // What was read again later speaks of the website as it is now, so only the newest answers are compared with it.
  const newest = isAlone ? null : await lastMeasuring(siteId);
  const later = newest?.id === runId ? await db.select({ id: run.id }).from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "analysis"), gt(run.createdAt, newest.createdAt))) : [];
  const [decisions, statements, titles] = await Promise.all([
    db.select({ decision: statementDecision, by: user.name }).from(statementDecision).innerJoin(user, eq(user.id, statementDecision.by)).where(inArray(statementDecision.answerId, ofRun)),
    // `value` first: Drizzle drops a joined object whose first column is null, and a price may have no subject.
    readings.length ? db.select({ statement: answerStatement, known: { value: fact.value, subject: fact.subject } }).from(answerStatement).leftJoin(fact, eq(fact.id, answerStatement.factId)).where(inArray(answerStatement.readingId, readings.map(({ id }) => id))).orderBy(asc(answerStatement.position)) : [],
    titlesIn([runId, ...later.map(({ id }) => id)], home.displayUrl),
  ]);
  const statementsBy = Map.groupBy(statements, ({ statement }) => statement.readingId);
  const decided = new Map(decisions.map(({ decision, by }) => [`${decision.answerId} ${decision.statement}`, { ...decision, by }]));
  const judged = answers.map((one): AnswerNow => {
    const { text: words, position, basket } = asked.get(one.questionId)!;
    const about = given.get(one.id)!;
    const { sources: of, isUs } = about;
    const reading = chosen?.readings.get(one.id);
    const said = (reading ? (statementsBy.get(reading.id) ?? []) : []).map(({ statement, known }): StatementNow => {
      const key = statementKey(statement);
      const word = decided.get(`${one.id} ${key}`);
      const { type, quote, value } = statement;
      const proposed = { priceOf: statement.priceOf, verdict: isCurrent(statement, known) ? ("correct" as const) : statement.verdict, unchecked: statement.unchecked };
      return { key, type, quote, value, known, ...(word ? { priceOf: word.priceOf, verdict: word.verdict, unchecked: word.verdict ? null : "not_ours" } : proposed), decided: word ? { by: word.by, at: word.at } : null };
    });
    const outcome = outcomeOf({ ...about, reading: reading?.treatment ? { refused: reading.refused, treatment: reading.treatment, recommended: reading.recommended, verdicts: said.map(({ verdict }) => verdict) } : null }, us);
    // Under another firm's name these are another firm's facts.
    const counted = outcome.standing === "ours" ? said : [];
    return {
      id: one.id, question: words, position, basket, questionId: one.questionId, platform: one.platform, repetition: one.repetition, basis: one.basis!, text: one.text!, answeredAt: one.answeredAt,
      outcome, isUs, quote: reading?.quote ?? null, problem: reading?.problem ?? null, sources: of, statements: said,
      rivals: us.rivals.filter((rival) => outcome.list.some((name) => isRival(rival, name)) || one.businesses.some(({ url }) => url && isOwn(url, ownOfRival(rival)))).map(({ id }) => id),
      verdicts: counted.map(({ verdict, decided: word }) => ({ verdict, decided: !!word })),
      titles: of.filter(({ cited, title, url }) => cited && title && isOwn(url, us.own)).map(({ url, title }) => (titles.has(pageOf(url)) ? isTodays(title!, titles.get(pageOf(url))!) : null)),
    };
  });
  return { us, chosen, isOwn: isOwnReading, isReread, readAgain, readBy: new Set([...readings.map((one) => one.runId), ...again.map(([id]) => id)]), ...competing(us, judged, answers.flatMap(({ businesses }) => businesses)) };
}

/** The register that a new reading of point zero is held against: as it stood when the reading before ended, with the pages and the listing which that run read. */
export async function registerOfZero(siteId: string, zero: typeof run.$inferSelect): Promise<{ runId: string; at: Date; hasListing: boolean }> {
  const [{ rows }, rereads] = await Promise.all([readingsOf(zero.id), rereadsOf(siteId, zero.id)]);
  // Not a later reading that stands in for one of them: it would move all the others to its own day.
  const { from } = ownReadings(rows, zero.id);
  const by = rereads.has(from) ? zero.id : from;
  const last = rows.filter((one) => one.runId === by).toSorted((a, b) => b.readAt.getTime() - a.readAt.getTime())[0];
  const runId = last?.runId ?? zero.id;
  return { runId, at: last?.readAt ?? zero.finishedAt ?? zero.createdAt, hasListing: (await db.$count(siteProposal, and(eq(siteProposal.siteId, siteId), eq(siteProposal.field, "listing"), eq(siteProposal.runId, runId)))) > 0 };
}

/** Everything that is known about one answer, in the version its run is reported in. */
export async function answerNow(siteId: string, answerId: string, runId: string) {
  return (await reportOf(siteId, runId))?.answers.find(({ id }) => id === answerId) ?? null;
}
