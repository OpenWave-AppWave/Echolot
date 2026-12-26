import { and, desc, eq, gte, inArray, isNull, lt } from "drizzle-orm";
import { ownOf } from "@/lib/own-address";
import { loose, numbersIn } from "@/lib/text";
import { db, type Tx } from "@/platform/db/client";
import { modelCall, modelCheck, type ModelCheckResult } from "@/platform/db/schema";
import { listModels, type Model } from "@/platform/providers/openrouter";
import { StepError } from "@/platform/runs/steps";
import type { CheckedReading } from "./checked";
import { ABOUT, FIRM, LABELLED, type Labelled, LISTING, REGISTER } from "./labelled";
import { type Firm, mayBeOurs } from "./outcome";
import { PROMPT_VERSION } from "./prompt";
import { readAnswer } from "./read-answer";

/** Our starting guess: below it a model does not read answers that are counted. */
export const ENOUGH = 0.9;
const AT_ONCE = 4;
export const JOBS = ["recommended", "facts", "firm", "refusal"] as const;
type Job = (typeof JOBS)[number];
/** What a figure of the app rests on most. */
export const DECISIVE: readonly string[] = ["recommended", "facts"] satisfies Job[];
/** Troubles of the provider, repeated enough: no word about how the model reads. */
const NOT_THE_MODEL = ["not_sent", "too_many", "provider_error", "rate_refused"];

/** Of one answer: how many things a person and the model agree on, of those that either of them saw. */
export function agreement(label: Labelled, read: CheckedReading | null): Record<Job, { agreed: number; of: number }> {
  const one = (agreed: boolean) => ({ agreed: Number(!!read && agreed), of: 1 });
  const matched = label.statements.filter(({ has, verdict }) => read?.statements.some((said) => said.quote.includes(has) && said.verdict === verdict)).length;
  // The labels hold every statement with a figure. Of the others, such as "repairs many brands", nobody made a full list.
  const extra = read?.statements.filter(({ quote }) => numbersIn(quote).length && !label.statements.some(({ has }) => quote.includes(has))).length ?? 0;
  return {
    recommended: one(read?.recommended.map(({ name }) => loose(name)).join("|") === label.recommended.map(loose).join("|")),
    facts: { agreed: matched, of: label.statements.length + extra },
    firm: one(read?.treatment === label.treatment),
    refusal: one(read?.refused === !!label.refused),
  };
}

const US: Firm = { names: { names: [FIRM.name, ...FIRM.names], context: [FIRM.city!, ...FIRM.services], notUs: FIRM.notUs }, own: ownOf({ host: FIRM.website, basePath: "", typedAddress: null }), notUs: [] };
/** Whether a run would read this answer without the firm and its register. */
export const isSlim = ({ question, text }: Labelled) => !mayBeOurs({ text, businesses: [], sources: [], basket: question === ABOUT ? "brand" : "buying", isUs: null }, US);

/** Has a model read the labelled answers the way a run does. Paid calls: only a person starts it. */
export async function checkModel(model: Model, signal?: AbortSignal): Promise<ModelCheckResult & { enough: boolean }> {
  const stop = new AbortController();
  const asker = { siteId: null, trying: model, signal: signal ? AbortSignal.any([signal, stop.signal]) : stop.signal };
  const about = { firm: FIRM, known: { facts: REGISTER, listing: LISTING } };
  const results: { label: Labelled; read: CheckedReading | null; problem: string | null }[] = [];
  const left = [...LABELLED];
  const reader = async () => {
    for (let label = left.shift(); label; label = left.shift()) {
      try {
        const { read } = await readAnswer(label, isSlim(label) ? null : about, asker);
        results.push({ label, read, problem: null });
      } catch (error) {
        // An answer that cannot be read counts against the model. Anything else is no word about it.
        if (!(error instanceof StepError) || error.kind !== "unit" || NOT_THE_MODEL.includes(error.code)) {
          stop.abort();
          throw error;
        }
        results.push({ label, read: null, problem: error.code });
      }
    }
  };
  // All of them: what is still under way is paid, and its cost is counted when it has ended.
  const ended = await Promise.allSettled(Array.from({ length: AT_ONCE }, reader));
  const failures = ended.flatMap((one) => (one.status === "rejected" ? [one.reason as unknown] : []));
  if (failures.length) throw failures.find((one) => one instanceof StepError) ?? failures[0];
  const scores = JOBS.map((job) => {
    const all = results.map(({ label, read }) => agreement(label, read)[job]);
    const [agreed, of] = [all.reduce((sum, one) => sum + one.agreed, 0), all.reduce((sum, one) => sum + one.of, 0)];
    return { job, agreed, of, enough: !DECISIVE.includes(job) || agreed >= of * ENOUGH };
  });
  return {
    scores, enough: scores.every(({ enough }) => enough),
    differences: results.flatMap(({ label, read, problem }) => {
      const found = agreement(label, read);
      const jobs = JOBS.filter((job) => found[job].agreed < found[job].of);
      return jobs.length ? [{ number: LABELLED.indexOf(label) + 1, jobs, problem }] : [];
    }).sort((a, b) => a.number - b.number),
  };
}

/** What the calls since then cost, those that gave no usable answer too. Null: a provider did not say it of one of them. */
async function costSince(started: Date, model: string) {
  const costs = await db.select({ cost: modelCall.cost }).from(modelCall).where(and(isNull(modelCall.siteId), isNull(modelCall.runStepId), inArray(modelCall.job, ["read_answer", "confirm_statement"]), eq(modelCall.modelAsked, model), gte(modelCall.createdAt, started)));
  return costs.every(({ cost }) => cost !== null) ? String(costs.reduce((sum, { cost }) => sum + Number(cost), 0)) : null;
}

export const MODEL_CHECK = "model-check";
/** The longest a check may take: its job ends then, and one that is still under way belongs to a process that is gone. */
export const CHECK_SECONDS = 30 * 60;
const longAgo = () => new Date(Date.now() - CHECK_SECONDS * 1000);
type Check = typeof modelCheck.$inferSelect;

/** Stores a check that is to begin. Null while another one is under way. */
export async function startCheck(tx: Tx, { id: model, canonical }: Model, startedBy: string | null): Promise<string | null> {
  await tx.update(modelCheck).set({ state: "failed", code: "interrupted", endedAt: new Date() }).where(and(eq(modelCheck.state, "running"), lt(modelCheck.startedAt, longAgo())));
  const [row] = await tx.insert(modelCheck).values({ model, canonical, promptVersion: PROMPT_VERSION, startedBy }).onConflictDoNothing().returning({ id: modelCheck.id });
  return row?.id ?? null;
}

/** Makes a stored check and stores how it ended, whatever happens. Null: it is not under way any more. */
export async function runCheck(id: string, signal?: AbortSignal): Promise<Check | null> {
  const underWay = and(eq(modelCheck.id, id), eq(modelCheck.state, "running"));
  const [check] = await db.select().from(modelCheck).where(underWay);
  if (!check) return null;
  const end = async (ending: Partial<Check>) => (await db.update(modelCheck).set({ ...ending, endedAt: new Date() }).where(underWay).returning())[0] ?? null;
  // It waited for a worker so long that the screen has already called it cut off: nothing is paid for it.
  if (check.startedAt < longAgo()) return end({ state: "failed", code: "interrupted" });
  const started = new Date();
  try {
    const listed = await listModels({ now: true });
    if (!listed) throw new StepError("final", "models_unreadable");
    const model = listed.find((one) => one.id === check.model && one.canonical === check.canonical);
    if (!model) throw new StepError("final", "model_unavailable");
    const { enough, ...result } = await checkModel(model, signal);
    return await end({ state: "done", promptVersion: PROMPT_VERSION, enough, result, cost: await costSince(started, check.model) });
  } catch (error) {
    const code = signal?.aborted ? "interrupted" : error instanceof StepError ? error.code : "unknown";
    const ended = await end({ state: "failed", code, cost: await costSince(started, check.model) });
    if (code === "unknown") throw error;
    return ended;
  }
}

/** The check to show: the newest of any model with today's instructions. One whose process is gone has ended, although nobody stored it. */
export async function newestCheck(): Promise<Check | null> {
  const [row] = await db.select().from(modelCheck).where(eq(modelCheck.promptVersion, PROMPT_VERSION)).orderBy(desc(modelCheck.startedAt)).limit(1);
  return row ? (row.state === "running" && row.startedAt < longAgo() ? { ...row, state: "failed", code: "interrupted" } : row) : null;
}
