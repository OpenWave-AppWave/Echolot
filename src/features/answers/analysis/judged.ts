import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import { isOwn, pageOf } from "@/lib/own-address";
import { evened, loose } from "@/lib/text";
import type { PriceOwner, Verdict } from "@/platform/db/answer-kinds";
import { db } from "@/platform/db/client";
import { answerRuling, answerSource, answerStatement, fact, pageReading, question, runNoise, site, statementDecision, user } from "@/platform/db/schema";

import { detect, isNamed } from "./detect";
import { FIGURES, type Judged, noiseOf } from "./figures";
import { type Us, usOf } from "./material";
import { outcomeOf } from "./outcome";
import { choose, type Chosen, readingsOf } from "./versions";

/** The words of a statement in one form: a later reading that finds the same words finds the decision about them too. */
export const statementKey = ({ type, quote }: { type: string; quote: string }) => `${type} ${loose(quote)}`;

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
export type Report = { us: Us; chosen: Chosen | null; answers: AnswerNow[] };

/** Titles of the site's pages as one run read them. The website writes its name after some and an assistant cuts the long ones. */
async function titlesIn(runIds: string[], displayUrl: string) {
  const rows = await db.select().from(pageReading).where(and(inArray(pageReading.runId, runIds), eq(pageReading.how, "html"), isNotNull(pageReading.title))).orderBy(asc(pageReading.at));
  return new Map(rows.flatMap(({ address, title, problem }) => (problem ? [] : [[pageOf(new URL(address, displayUrl).href), title!] as const])));
}
const plain = (title: string) => evened(title).toLowerCase();
/** A cited title that is cut, or has or lacks the name of the website after a dash, is still today's. */
export function isTodays(cited: string, today: string) {
  const [said, now] = [plain(cited), plain(today)];
  const cut = /^(.{8,}?)\s*(?:\.{3}|…)$/.exec(said)?.[1];
  const [short, long] = said.length < now.length ? [said, now] : [now, said];
  return said === now || (!!cut && now.startsWith(cut)) || (long.startsWith(short) && /^\s*[-|·:•]\s/.test(long.slice(short.length)));
}

/** Everything that is known about the answers of one run, put together from what is stored. */
export async function reportOf(siteId: string, runId: string): Promise<Report | null> {
  const [us, { answers, rows }, [home]] = await Promise.all([usOf(siteId), readingsOf(runId), db.select({ displayUrl: site.displayUrl }).from(site).where(eq(site.id, siteId))]);
  if (!us) return null;
  const chosen = choose(rows, answers.length);
  if (!answers.length) return { us, chosen, answers: [] };
  const ids = answers.map(({ id }) => id);
  const readings = chosen ? [...chosen.readings.values()] : [];
  const [questions, sources, rulings, decisions, statements, titles] = await Promise.all([
    db.select().from(question).where(inArray(question.id, [...new Set(answers.map(({ questionId }) => questionId))])),
    db.select().from(answerSource).where(inArray(answerSource.answerId, ids)).orderBy(asc(answerSource.position)),
    db.select().from(answerRuling).where(inArray(answerRuling.answerId, ids)),
    db.select({ decision: statementDecision, by: user.name }).from(statementDecision).innerJoin(user, eq(user.id, statementDecision.by)).where(inArray(statementDecision.answerId, ids)),
    readings.length ? db.select({ statement: answerStatement, known: { subject: fact.subject, value: fact.value } }).from(answerStatement).leftJoin(fact, eq(fact.id, answerStatement.factId)).where(inArray(answerStatement.readingId, readings.map(({ id }) => id))).orderBy(asc(answerStatement.position)) : [],
    titlesIn([...new Set([runId, ...readings.map((one) => one.runId)])], home.displayUrl),
  ]);
  const asked = new Map(questions.map((one) => [one.id, one]));
  const [sourcesBy, statementsBy] = [Map.groupBy(sources, ({ answerId }) => answerId), Map.groupBy(statements, ({ statement }) => statement.readingId)];
  const decided = new Map(decisions.map(({ decision, by }) => [`${decision.answerId} ${decision.statement}`, { ...decision, by }]));
  return {
    us,
    chosen,
    answers: answers.map((one): AnswerNow => {
      const { text: words, position, basket } = asked.get(one.questionId)!;
      const reading = chosen?.readings.get(one.id);
      const of = sourcesBy.get(one.id) ?? [];
      const said = (reading ? (statementsBy.get(reading.id) ?? []) : []).map(({ statement, known }): StatementNow => {
        const key = statementKey(statement);
        const word = decided.get(`${one.id} ${key}`);
        const { type, quote, value } = statement;
        const proposed = { priceOf: statement.priceOf, verdict: statement.verdict, unchecked: statement.unchecked };
        return { key, type, quote, value, known, ...(word ? { priceOf: word.priceOf, verdict: word.verdict, unchecked: word.verdict ? null : "not_ours" } : proposed), decided: word ? { by: word.by, at: word.at } : null };
      });
      const isUs = rulings.find(({ answerId }) => answerId === one.id)?.isUs ?? null;
      const outcome = outcomeOf({ text: one.text!, businesses: one.businesses, sources: of, basket, isUs, reading: reading?.treatment ? { refused: reading.refused, treatment: reading.treatment, recommended: reading.recommended, verdicts: said.map(({ verdict }) => verdict) } : null }, us);
      // Under another firm's name these are another firm's facts.
      const counted = outcome.standing === "ours" ? said : [];
      return {
        id: one.id, question: words, position, basket, questionId: one.questionId, platform: one.platform, repetition: one.repetition, basis: one.basis!, text: one.text!, answeredAt: one.answeredAt,
        outcome, isUs, quote: reading?.quote ?? null, problem: reading?.problem ?? null, sources: of, statements: said,
        rivals: us.rivals.filter(({ name, host }) => outcome.list.some((other) => isNamed(detect(other, { names: [name], context: [], notUs: [] }, true))) || (host && one.businesses.some(({ url }) => url && isOwn(url, [{ host, basePath: "" }])))).map(({ id }) => id),
        verdicts: counted.map(({ verdict, decided: word }) => ({ verdict, decided: !!word })),
        titles: of.filter(({ cited, title, url }) => cited && title && isOwn(url, us.own)).map(({ url, title }) => (titles.has(pageOf(url)) ? isTodays(title!, titles.get(pageOf(url))!) : null)),
      };
    }),
  };
}

/** Counts how far apart the repetitions of a run lie and keeps it. Counted again when a person corrects what it rests on. */
export async function keepNoise(siteId: string, runId: string) {
  const report = await reportOf(siteId, runId);
  if (!report?.chosen) return;
  const { version } = report.chosen;
  const rows = FIGURES.flatMap((metric) => (["searched", "memory"] as const).flatMap((basis) => {
    const noise = noiseOf(metric, report.answers, basis);
    return noise ? [{ runId, metric, basis, ...version, spread: `${noise.spread}`, answers: noise.answers }] : [];
  }));
  await db.transaction(async (tx) => {
    await tx.delete(runNoise).where(eq(runNoise.runId, runId));
    if (rows.length) await tx.insert(runNoise).values(rows);
  });
}

/** Everything that is known about one answer, in the version its run is reported in. */
export async function answerNow(siteId: string, answerId: string, runId: string) {
  return (await reportOf(siteId, runId))?.answers.find(({ id }) => id === answerId) ?? null;
}
