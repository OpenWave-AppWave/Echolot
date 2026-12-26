import { and, asc, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { PLATFORMS } from "@/platform/db/answer-kinds";
import { db } from "@/platform/db/client";
import { WORKING_SCOPES } from "@/platform/db/question-kinds";
import { answer, answerReading, answerRuling, answerSource, fact, MEASUREMENTS, page, question, questionSet, run, type RunKind, topic } from "@/platform/db/schema";
import { current } from "@/platform/providers/openrouter";
import { AT_ONCE } from "@/platform/runs/joined-units";
import { estimateReading, type ReadingEstimate, type ReadingPlan } from "@/platform/runs/reading-estimate";
import { questionsFor } from "../coverage";
import { usOf } from "./material";
import { mayBeOurs } from "./outcome";
import { PROMPT_VERSION } from "./prompt";
import { MOST_ROWS } from "./rows";
import { lastAnswered } from "./versions";

/** `again`: the run that is started once more, with its questions. `isDraft`: the newest questions, approved or not. Otherwise the newest approved ones. */
export type Of = { siteId: string; kind: RunKind; again?: string; isDraft?: boolean };
/** The kinds of runs in which answers are read. */
export const readsAnswers = (kind: RunKind) => kind === "analysis" || (MEASUREMENTS as readonly string[]).includes(kind);

/** The first guesses: a usual answer, and how many answers name the firm. A question about it does so nearly always. */
const LENGTH = 3000;
const NAMED = { brand: 1, buying: 0.3, informational: 0.3 };
/** Requests about unknown domains when a measurement brings a hundred of them, and pages of competitors. */
const DOMAINS = Math.ceil(100 / AT_ONCE.domains);
const FIRMS = 3;

/** What the language model will cost in a run of this kind. Null: there is nothing to read or nobody to look for. */
export async function estimateOf({ siteId, kind, again, isDraft }: Of): Promise<ReadingEstimate | null> {
  const [us, last, { reading }, register] = await Promise.all([usOf(siteId), lastAnswered(siteId), current(), db.$count(fact, and(eq(fact.siteId, siteId), isNull(fact.until)))]);
  if (!us) return null;
  const [stored, sources] = last
    ? await Promise.all([
        db.select({ id: answer.id, text: answer.text, businesses: answer.businesses, basket: question.basket, isUs: answerRuling.isUs }).from(answer).innerJoin(question, eq(question.id, answer.questionId)).leftJoin(answerRuling, eq(answerRuling.answerId, answer.id)).where(and(eq(answer.runId, last.id), eq(answer.state, "valid"))),
        db.select({ answerId: answerSource.answerId, url: answerSource.url, host: answerSource.host, cited: answerSource.cited }).from(answerSource).innerJoin(answer, eq(answer.id, answerSource.answerId)).where(eq(answer.runId, last.id)),
      ])
    : [[], []];
  const sourcesOf = Map.groupBy(sources, ({ answerId }) => answerId);
  const known = stored.map((one) => ({ ...one, isNamed: mayBeOurs({ ...one, text: one.text!, sources: sourcesOf.get(one.id) ?? [] }, us) }));
  const about = { siteId, promptVersion: PROMPT_VERSION, length: known.length ? known.reduce((sum, { text }) => sum + text!.length, 0) / known.length : LENGTH, register, sent: MOST_ROWS };
  // It stores the answers and reads none of them.
  if (kind === "cycle") return estimateReading({ ...about, answers: 0, named: 0, isKnown: true, rest: { sort_questions: 1 } });
  if (kind === "analysis") {
    // What was read without the register is not read again. The rest may be: the register can change while the website is read.
    const done = new Set((await db.select({ id: answerReading.answerId }).from(answerReading).where(and(eq(answerReading.siteId, siteId), eq(answerReading.slim, true), isNull(answerReading.problem), eq(answerReading.promptVersion, PROMPT_VERSION), eq(answerReading.model, reading?.id ?? "")))).map(({ id }) => id));
    const open = known.filter(({ id, isNamed }) => isNamed || !done.has(id));
    return known.length ? estimateReading({ ...about, answers: open.length, named: open.filter(({ isNamed }) => isNamed).length, isKnown: true, rest: { classify_source: DOMAINS } }) : null;
  }
  const [set] = await db.select({ id: questionSet.id }).from(questionSet).where(and(eq(questionSet.siteId, siteId), again ? inArray(questionSet.id, db.select({ id: run.questionSetId }).from(run).where(eq(run.id, again))) : isDraft ? undefined : isNotNull(questionSet.approvedAt))).orderBy(desc(questionSet.version)).limit(1);
  if (!set) return null;
  const [questions, pages, topics] = await Promise.all([
    db.select().from(question).where(eq(question.questionSetId, set.id)).orderBy(asc(question.position)),
    db.$count(page, and(eq(page.siteId, siteId), eq(page.studied, true))),
    db.$count(topic, and(eq(topic.siteId, siteId), inArray(topic.scope, [...WORKING_SCOPES]))),
  ]);
  const planned = PLATFORMS.flatMap((platform) => questionsFor(platform, kind, questions));
  const shareOf = (basket: keyof typeof NAMED) => {
    const same = known.filter((one) => one.basket === basket);
    return same.length ? same.filter(({ isNamed }) => isNamed).length / same.length : null;
  };
  const shares = { brand: shareOf("brand"), buying: shareOf("buying"), informational: shareOf("informational") };
  const plan: ReadingPlan = {
    ...about,
    answers: planned.length,
    named: Math.round(planned.reduce((sum, { basket }) => sum + (shares[basket] ?? NAMED[basket]), 0)),
    isKnown: planned.every(({ basket }) => shares[basket] !== null),
    rest: { sort_questions: 1, classify_source: DOMAINS, propose_card: pages + FIRMS, find_answers: Math.ceil(topics / AT_ONCE.topics) },
  };
  return planned.length ? estimateReading(plan) : null;
}
