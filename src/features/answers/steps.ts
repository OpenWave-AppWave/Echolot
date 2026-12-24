import { and, asc, desc, eq } from "drizzle-orm";
import { type AnswerBasis, type AnswerState, type Platform, PLATFORMS } from "@/platform/db/answer-kinds";
import { db, type Tx } from "@/platform/db/client";
import { answer, answerSource, providerCall, question, run, runPlatform } from "@/platform/db/schema";
import { type Answer, askNow, queueStep } from "@/platform/providers/dataforseo";
import { type StepContext, type StepDefinition, StepError, type StoreUnit } from "@/platform/runs/steps";
import { type Asked, questionsFor } from "./coverage";
import { planOf } from "./plan";
import { ASKING, type Plan } from "./platforms";
import type { Read } from "./read";
import { judge } from "./valid";

/** A platform answers these before the rest is asked, so that one that does not work costs two questions and not the whole set. */
const TRIAL = 2;

/** How many a platform without a queue is asked at one look at the run, so that the queues of the others are not kept waiting. */
const PER_LOOK = 4;
const turns = new WeakMap<StepContext, string[]>();

type Attempt = { read?: Read; state: AnswerState; basis?: AnswerBasis; reason?: string; callId?: string; at: Date };
type Ready = { plan: Plan; units: Map<string, Asked> };

/** What a run asks one platform, by the names of the units. It gives the same for the same run: the set is approved and the plan is stored. */
async function ready(platform: Platform, runId: string): Promise<Ready> {
  const [[plan], [set]] = await Promise.all([
    db.select().from(runPlatform).where(and(eq(runPlatform.runId, runId), eq(runPlatform.platform, platform))),
    db.select({ id: run.questionSetId, kind: run.kind }).from(run).where(eq(run.id, runId)),
  ]);
  if (!plan) throw new StepError("final", "not_prepared");
  if (plan.state === "not_asked") throw new StepError("skip", plan.reason!);
  const questions = set?.id ? await db.select().from(question).where(eq(question.questionSetId, set.id)).orderBy(asc(question.position)) : [];
  return { plan, units: new Map(questionsFor(platform, set.kind, questions).map((one) => [`${one.position}-${one.repetition}`, one])) };
}

/** Null while the first questions are still out. A platform that answered none of them well is not asked the rest. */
async function passed(platform: Platform, runId: string, units: Map<string, Asked>): Promise<boolean | null> {
  const first = [...units.values()].slice(0, TRIAL);
  const records = await db.select({ questionId: answer.questionId, repetition: answer.repetition, state: answer.state }).from(answer).where(and(eq(answer.runId, runId), eq(answer.platform, platform)));
  const of = first.map((one) => records.filter(({ questionId, repetition }) => questionId === one.id && repetition === one.repetition));
  if (of.some((found) => found.some(({ state }) => state !== "error"))) return true;
  return of.every((found) => found.length) ? false : null;
}

/** What came to nothing on the way and may well come the next time. What was refused, or failed as often as it may, is not asked for again. */
const PASSING = ["outcome_unknown", "did_not_come_back", "not_understood"];

async function attempt(platform: Platform, { runStepId }: StepContext, unit: string, isLast: boolean, ask: () => Promise<Answer>): Promise<Attempt & { again: boolean }> {
  try {
    const given = await ask();
    const read = ASKING[platform].read(given);
    const verdict = judge(given.state === "partial" ? { ...read, full: true } : read, isLast);
    return { read, ...verdict, callId: given.callId, at: given.readAt ?? new Date(), again: verdict.state === "error" };
  } catch (error) {
    // The provider gave nothing for this question. What may pass, or stops everything, goes on to the run.
    if (!(error instanceof StepError) || error.kind !== "unit") throw error;
    const [call] = await db.select({ id: providerCall.id, at: providerCall.settledAt }).from(providerCall).where(and(eq(providerCall.runStepId, runStepId), eq(providerCall.unit, unit))).orderBy(desc(providerCall.createdAt)).limit(1);
    return { state: "error", reason: error.code, callId: call?.id, at: call?.at ?? new Date(), again: PASSING.includes(error.code) };
  }
}

/** The name under which a unit is asked for once more. */
const second = (unit: string) => `${unit}~2`;

/** Stores an answer. One that came broken is asked for once more, and both are kept. */
async function settle(platform: Platform, { plan, units }: Ready, unit: string, context: StepContext, first: () => Promise<Answer>, again: () => Promise<Answer>): Promise<StoreUnit> {
  const { siteId, runId } = context;
  const { id: questionId, repetition } = units.get(unit)!;
  const attempts = [await attempt(platform, context, unit, false, first)];
  if (attempts[0].again) attempts.push(await attempt(platform, context, second(unit), true, again));
  return async (tx: Tx) => {
    for (const [i, { read, state, basis, reason, callId, at }] of attempts.entries()) {
      const [stored] = await tx
        .insert(answer)
        .values({
          siteId, runId, questionId, platform, repetition, attempt: i + 1, origin: ASKING[platform].origin, state, reason, basis, callId, answeredAt: at,
          text: read?.text || null, model: read?.model ?? plan.model, queries: read?.queries, businesses: read?.businesses,
          locationCode: plan.locationCode, country: plan.country, city: plan.city, language: plan.language,
        })
        .returning({ id: answer.id });
      if (read?.sources.length) await tx.insert(answerSource).values(read.sources.map((source, position) => ({ answerId: stored.id, position: position + 1, ...source })));
    }
    if (attempts.at(-1)!.state === "error") return "unusable";
  };
}

function askStep(platform: Platform): StepDefinition {
  const asking = ASKING[platform];
  const about = { key: `ask_${platform}`, platform, needs: ["prepare_answers"] };
  if (asking.how === "queue") {
    const questions = async ({ runId }: StepContext) => {
      const { plan, units } = await ready(platform, runId);
      return Object.fromEntries([...units].map(([unit, one]) => [unit, asking.question(one.text, plan, one.repetition)]));
    };
    const step = queueStep({ ...about, questions, store: async (unit, first, context, again) => settle(platform, await ready(platform, context.runId), unit, context, first, again) });
    return {
      ...step,
      ...about,
      async order(units, context) {
        const { units: all } = await ready(platform, context.runId);
        const trusted = await passed(platform, context.runId, all);
        if (trusted === false) throw new StepError("final", "smoke_failed");
        const first = [...all.keys()].slice(0, TRIAL);
        await step.order!(trusted ? units : units.filter((unit) => first.includes(unit)), context);
      },
    };
  }
  return {
    ...about,
    provider: "dataforseo",
    units: async ({ runId }) => [...(await ready(platform, runId)).units.keys()],
    // One after another: a live call holds its connection for up to two minutes, and the provider allows few at once.
    order: async (missing, context) => void turns.set(context, missing.slice(0, PER_LOOK)),
    async run(unit, context) {
      if (!turns.get(context)?.includes(unit)) throw new StepError("later", "in_queue");
      const now = await ready(platform, context.runId);
      const one = now.units.get(unit)!;
      if (![...now.units.keys()].slice(0, TRIAL).includes(unit)) {
        const trusted = await passed(platform, context.runId, now.units);
        if (!trusted) throw trusted === null ? new StepError("later", "in_queue") : new StepError("final", "smoke_failed");
      }
      const ask = (name: string) => () => askNow(asking.question(one.text, now.plan, one.repetition), { siteId: context.siteId, runStepId: context.runStepId, unit: name, signal: context.signal });
      return settle(platform, now, unit, context, ask(unit), ask(second(unit)));
    },
  };
}

const prepare: StepDefinition = {
  key: "prepare_answers",
  provider: "dataforseo",
  // A list that one platform needs says nothing about the others.
  apart: true,
  units: () => [...PLATFORMS],
  async run(platform, { siteId, runId, signal }) {
    const plan = await planOf(platform as Platform, siteId, signal);
    return async (tx) => void (await tx.insert(runPlatform).values({ runId, ...plan }));
  },
};

// Those that wait in the provider's queue are ordered first: they are under way while the others are asked one by one.
const inOrder = [...PLATFORMS].sort((a, b) => Number(ASKING[a].how === "live") - Number(ASKING[b].how === "live"));
/** Asks the approved questions on every platform and keeps each answer. */
export const ANSWER_STEPS: StepDefinition[] = [prepare, ...inOrder.map(askStep)];
