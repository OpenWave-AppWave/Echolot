import { and, asc, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { PLATFORMS } from "@/platform/db/answer-kinds";
import { db } from "@/platform/db/client";
import { WORKING_SCOPES } from "@/platform/db/question-kinds";
import { answerReading, fact, MEASUREMENTS, page, providerCall, question, questionSet, run, type RunKind, topic } from "@/platform/db/schema";
import { runCostOf } from "@/platform/providers/costs";
import { current } from "@/platform/providers/openrouter";
import { AT_ONCE } from "@/platform/runs/joined-units";
import { estimateReading, type ReadingEstimate, type ReadingPlan } from "@/platform/runs/reading-estimate";
import { endedZero } from "@/platform/runs/start-run";
import { questionsFor } from "../coverage";
import { usOf } from "./material";
import { PROMPT_VERSION } from "./prompt";
import { MOST_ROWS } from "./rows";
import { lastAnswered } from "./versions";
import { answersWith, zeroStanding } from "./zero";

/** `zero`: point zero is read again. `again`: the run that is started once more, with its questions. A cycle asks those of point zero. `isDraft`: the newest questions, approved or not. Otherwise the newest approved ones. */
export type Of = { siteId: string; kind: RunKind; zero?: boolean; again?: string; isDraft?: boolean };
/** The kinds of runs in which answers are read. */
export const readsAnswers = (kind: RunKind) => kind === "analysis" || (MEASUREMENTS as readonly string[]).includes(kind);

/** The first guesses: a usual answer, and how many answers name the firm. A question about it does so nearly always. */
const LENGTH = 3000;
const NAMED = { brand: 1, buying: 0.3, informational: 0.3 };
/** Requests about unknown domains when a measurement brings a hundred of them, and pages of competitors. */
const DOMAINS = Math.ceil(100 / AT_ONCE.domains);
const FIRMS = 3;

/** What DataForSEO charged for the newest audit zero of any site here that ended with a result, also in part: no price list, the last real sum. Null: there is none. */
export async function lastAuditCost() {
  const [last] = await db.select({ id: run.id }).from(run).where(and(eq(run.kind, "point_zero"), inArray(run.status, ["done", "partial"]))).orderBy(desc(run.createdAt)).limit(1);
  return last ? runCostOf(providerCall, last.id) : null;
}

/** What the language model will cost in a run of this kind. Null: there is nothing to read or nobody to look for. */
export async function estimateOf({ siteId, kind, zero, again, isDraft }: Of): Promise<ReadingEstimate | null> {
  const [us, last, { reading }, register] = await Promise.all([usOf(siteId), lastAnswered(siteId), current(), db.$count(fact, and(eq(fact.siteId, siteId), isNull(fact.until)))]);
  if (!us) return null;
  const known = last ? await answersWith(us, last.id) : [];
  const about = { siteId, promptVersion: PROMPT_VERSION, length: known.length ? known.reduce((sum, { text }) => sum + text!.length, 0) / known.length : LENGTH, register, sent: MOST_ROWS };
  if (kind === "analysis") {
    const [before] = again ? await db.select({ parameters: run.parameters }).from(run).where(eq(run.id, again)) : [];
    if (zero || before?.parameters.zero) {
      const { unread } = await zeroStanding(siteId);
      return estimateReading({ ...about, answers: unread.length, named: unread.filter(({ isNamed }) => isNamed).length, isKnown: true, rest: {} });
    }
    // What was read without the register is not read again. The rest may be: the register can change while the website is read.
    const done = new Set((await db.select({ id: answerReading.answerId }).from(answerReading).where(and(eq(answerReading.siteId, siteId), eq(answerReading.slim, true), isNull(answerReading.problem), eq(answerReading.promptVersion, PROMPT_VERSION), eq(answerReading.model, reading?.id ?? ""), eq(answerReading.canonical, reading?.canonical ?? "")))).map(({ id }) => id));
    const open = known.filter(({ id, isNamed }) => isNamed || !done.has(id));
    return known.length ? estimateReading({ ...about, answers: open.length, named: open.filter(({ isNamed }) => isNamed).length, isKnown: true, rest: { classify_source: DOMAINS } }) : null;
  }
  // A cycle asks the questions of point zero, whatever was approved since.
  const like = again ?? (kind === "cycle" ? (await endedZero(siteId))?.id : undefined);
  if (kind === "cycle" && !like) return null;
  const [set] = await db.select({ id: questionSet.id }).from(questionSet).where(and(eq(questionSet.siteId, siteId), like ? inArray(questionSet.id, db.select({ id: run.questionSetId }).from(run).where(eq(run.id, like))) : isDraft ? undefined : isNotNull(questionSet.approvedAt))).orderBy(desc(questionSet.version)).limit(1);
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
