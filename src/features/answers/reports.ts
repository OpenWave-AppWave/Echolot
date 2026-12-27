import { and, asc, count, desc, eq, inArray } from "drizzle-orm";
import { type Platform, PLATFORMS } from "@/platform/db/answer-kinds";
import { db } from "@/platform/db/client";
import { answer, answerSource, MEASUREMENTS, providerCall, question, questionSet, run, runPlatform, runStep, site } from "@/platform/db/schema";
import { measurementsOf } from "./analysis/versions";
import { coverageOf } from "./coverage";

/** The newest measurement, or this one, with what each platform gave of what it was asked. */
export async function lastMeasured(siteId: string, only?: string) {
  const [found] = await db.select({ run, version: questionSet.version }).from(run).innerJoin(questionSet, eq(questionSet.id, run.questionSetId)).where(and(eq(run.siteId, siteId), only ? and(eq(run.id, only), inArray(run.kind, [...MEASUREMENTS])) : measurementsOf(siteId))).orderBy(desc(run.createdAt)).limit(1);
  if (!found) return null;
  const { id: runId, kind, questionSetId, status } = found.run;
  const [steps, plans, questions, records] = await Promise.all([
    db.select().from(runStep).where(eq(runStep.runId, runId)).orderBy(asc(runStep.position)),
    db.select().from(runPlatform).where(eq(runPlatform.runId, runId)),
    db.select().from(question).where(eq(question.questionSetId, questionSetId!)).orderBy(asc(question.position)),
    db.select({ platform: answer.platform, questionId: answer.questionId, repetition: answer.repetition, attempt: answer.attempt, state: answer.state, reason: answer.reason }).from(answer).where(eq(answer.runId, runId)),
  ]);
  return {
    ...found,
    steps,
    works: status === "queued" || status === "running" || status === "waiting",
    platforms: PLATFORMS.map((platform) => ({ ...coverageOf(platform, kind, questions, records), plan: plans.find((one) => one.platform === platform) ?? null, step: steps.find(({ key }) => key === `ask_${platform}`) ?? null })),
  };
}
export type Measured = NonNullable<Awaited<ReturnType<typeof lastMeasured>>>;

const shown = { id: answer.id, platform: answer.platform, repetition: answer.repetition, attempt: answer.attempt, state: answer.state, reason: answer.reason, answeredAt: answer.answeredAt, question: question.text, position: question.position, basket: question.basket };

export async function answersOf(runId: string, platform: Platform | undefined, limit: number) {
  const here = and(eq(answer.runId, runId), platform && eq(answer.platform, platform));
  const [rows, [{ all }]] = await Promise.all([
    db.select(shown).from(answer).innerJoin(question, eq(question.id, answer.questionId)).where(here).orderBy(desc(answer.answeredAt), asc(question.position), asc(answer.id)).limit(limit),
    db.select({ all: count() }).from(answer).where(here),
  ]);
  return { rows, more: all > rows.length };
}

/** One answer with everything it rests on, also of an older run: whoever kept its address can open it again. */
export async function oneAnswer(siteId: string, id: string) {
  const [found] = await db
    .select({ ...shown, origin: answer.origin, basis: answer.basis, runId: answer.runId, runKind: run.kind, text: answer.text, model: answer.model, country: answer.country, city: answer.city, language: answer.language, queries: answer.queries, businesses: answer.businesses, cost: providerCall.cost })
    .from(answer)
    .innerJoin(question, eq(question.id, answer.questionId))
    .innerJoin(run, eq(run.id, answer.runId))
    .leftJoin(providerCall, eq(providerCall.id, answer.callId))
    .where(and(eq(answer.id, id), eq(answer.siteId, siteId)));
  return found ? { ...found, sources: await db.select().from(answerSource).where(eq(answerSource.answerId, id)).orderBy(asc(answerSource.position)) } : null;
}
export type OneAnswer = NonNullable<Awaited<ReturnType<typeof oneAnswer>>>;

export async function siteNow(siteId: string) {
  const [found] = await db.select({ timeZone: site.timeZone, language: site.language }).from(site).where(eq(site.id, siteId));
  return found ?? null;
}
