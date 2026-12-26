import { and, count, desc, eq, exists, inArray, isNotNull, or, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { answerReading, MEASUREMENTS, modelCall, run, runStep } from "@/platform/db/schema";
import { costFor, current, type Job, listModels } from "@/platform/providers/openrouter";
import { readingLimit } from "./reading-limit";

/** What a run is going to ask a language model, as the feature that reads knows it. */
export type ReadingPlan = {
  siteId: string;
  /** Of the question that reads an answer. */
  promptVersion: number;
  answers: number;
  /** Of them, those that may speak of the firm: only they go with rows of the register. */
  named: number;
  /** Whether that share comes from stored answers. */
  isKnown: boolean;
  /** Signs in an answer. */
  length: number;
  /** Rows of the register, and how many of them go with one answer at most. */
  register: number;
  sent: number;
  /** Requests of the other jobs of the run. */
  rest: Partial<Record<Job, number>>;
};
/** `usd` null: no model is chosen, or nobody knows its price. `isGuess`: not every part of it rests on earlier requests. */
export type ReadingEstimate = { usd: number | null; isGuess: boolean; answers: number; limit: number };

type Tokens = { in: number; out: number };
type Usual = { slim: Tokens; full: Tokens; confirm: Tokens; /** Of the full readings, those that ask about the whole register. */ confirmed: number };

/** Fewer readings of a kind than this say nothing about the next ones. */
const LEAST = 10;
const SIGNS_IN_TOKEN = 3;
const ROW = 40;
/** The first guesses, on the high side: what the instructions and the answer of a model take. */
const guess = ({ length, register, sent }: ReadingPlan): Usual => ({
  slim: { in: 700 + length / SIGNS_IN_TOKEN, out: 1200 },
  full: { in: 1800 + length / SIGNS_IN_TOKEN + Math.min(register, sent) * ROW, out: 2500 },
  confirm: { in: 700 + register * ROW, out: 1000 },
  confirmed: 0.4,
});
const REST: Partial<Record<Job, Tokens>> = { sort_questions: { in: 2500, out: 1500 }, classify_source: { in: 3000, out: 1500 }, propose_card: { in: 8000, out: 2500 }, find_answers: { in: 30_000, out: 4000 } };

/** Tokens of the answers that runs have read with this model and prompt: on this site when there are enough, or on all of them. The checks of a model have no run and do not count. */
async function usualOf({ siteId, promptVersion, answers, named }: ReadingPlan, model: string): Promise<Usual | null> {
  const kind = sql<"slim" | "full" | "confirm">`case when ${modelCall.job} = 'confirm_statement' then 'confirm' when ${answerReading.slim} then 'slim' else 'full' end`;
  const mean = (column: typeof modelCall.tokensIn | typeof modelCall.tokensOut) => sql<number>`coalesce(avg(${column}), 0)::float`;
  const isHere = sql<boolean>`coalesce(${modelCall.siteId} = ${siteId}, false)`;
  const rows = await db
    .select({ kind, isHere, count: count(), in: mean(modelCall.tokensIn), out: mean(modelCall.tokensOut) })
    .from(modelCall)
    .leftJoin(answerReading, eq(answerReading.modelCallId, modelCall.id))
    .where(and(eq(modelCall.state, "done"), isNotNull(modelCall.runStepId), isNotNull(modelCall.tokensIn), eq(modelCall.modelAsked, model), eq(modelCall.promptVersion, promptVersion), or(eq(modelCall.job, "confirm_statement"), isNotNull(answerReading.id))))
    .groupBy(sql`1`, sql`2`);
  const from = (these: typeof rows): Usual | null => {
    const of = (one: (typeof rows)[number]["kind"]) => {
      const some = these.filter((row) => row.kind === one);
      const all = some.reduce((sum, row) => sum + row.count, 0);
      const total = (side: "in" | "out") => some.reduce((sum, row) => sum + row[side] * row.count, 0) / Math.max(all, 1);
      return { count: all, in: total("in"), out: total("out") };
    };
    const [slim, full, confirm] = [of("slim"), of("full"), of("confirm")];
    if ((answers > named && slim.count < LEAST) || (named > 0 && full.count < LEAST)) return null;
    return { slim, full, confirm, confirmed: full.count ? confirm.count / full.count : 0 };
  };
  return from(rows.filter((row) => row.isHere)) ?? from(rows);
}

/** The requests of the other jobs in the newest measurement that read with this model and prompt, of this site if there is one. */
async function restOf({ siteId, promptVersion, rest }: ReadingPlan, model: string): Promise<Tokens[] | null> {
  const read = db.select({ id: answerReading.id }).from(answerReading).where(and(eq(answerReading.runId, run.id), eq(answerReading.model, model), eq(answerReading.promptVersion, promptVersion)));
  const [newest] = await db.select({ id: run.id }).from(run).where(and(inArray(run.kind, [...MEASUREMENTS]), inArray(run.status, ["done", "partial"]), exists(read))).orderBy(desc(sql`${run.siteId} = ${siteId}`), desc(run.createdAt)).limit(1);
  if (!newest) return null;
  const calls = await db.select({ in: modelCall.tokensIn, out: modelCall.tokensOut }).from(modelCall).innerJoin(runStep, eq(runStep.id, modelCall.runStepId)).where(and(eq(runStep.runId, newest.id), eq(modelCall.state, "done"), inArray(modelCall.job, Object.keys(rest))));
  return calls.map((one) => ({ in: one.in ?? 0, out: one.out ?? 0 }));
}

/** What the language model will cost in a run, before it starts. The questions to the assistants are paid elsewhere. */
export async function estimateReading(plan: ReadingPlan): Promise<ReadingEstimate> {
  const [{ reading }, listed, limit] = await Promise.all([current(), listModels(), readingLimit()]);
  const about = { answers: plan.answers, limit };
  const prices = listed?.find(({ id }) => id === reading?.id)?.tariffs;
  if (!prices) return { ...about, usd: null, isGuess: false };
  const jobs = Object.entries(plan.rest) as [Job, number][];
  const [measured, others] = await Promise.all([usualOf(plan, reading!.id), jobs.length ? restOf(plan, reading!.id) : []]);
  const usual = measured ?? guess(plan);
  const cost = ({ in: tokensIn, out }: Tokens) => costFor(prices, tokensIn, out);
  // A register that goes whole leaves nothing to ask about.
  const confirmed = plan.register > plan.sent ? usual.confirmed : 0;
  const answers = (plan.answers - plan.named) * cost(usual.slim) + plan.named * (cost(usual.full) + confirmed * cost(usual.confirm));
  const rest = (others ?? jobs.flatMap(([job, times]) => Array.from({ length: times }, () => REST[job]!))).reduce((sum, one) => sum + cost(one), 0);
  return { ...about, usd: answers + rest, isGuess: !measured || !others || !plan.isKnown };
}
