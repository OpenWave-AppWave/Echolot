import { and, eq, gte, isNull } from "drizzle-orm";
import { loose, numbersIn } from "@/lib/text";
import { db } from "@/platform/db/client";
import { modelCall } from "@/platform/db/schema";
import { ask, current } from "@/platform/providers/openrouter";
import { StepError } from "@/platform/runs/steps";
import { checked, type CheckedReading } from "./checked";
import { FIRM, LABELLED, type Labelled, LISTING, REGISTER } from "./labelled";
import { PROMPT_VERSION, readingQuestion } from "./prompt";

/** Our starting guess: below it a model does not read answers that are counted. */
const ENOUGH = 0.9;
const AT_ONCE = 4;
export const JOBS = ["recommended", "facts", "firm", "refusal"] as const;
type Job = (typeof JOBS)[number];
/** What a figure of the app rests on most. */
const DECISIVE: Job[] = ["recommended", "facts"];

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

/** Asks the chosen model to read the labelled answers. Paid calls: only a person starts it. */
export async function checkModel() {
  const { reading: model } = await current();
  const stop = new AbortController();
  const results: { label: Labelled; read: CheckedReading | null; problem: string | null }[] = [];
  const started = new Date();
  const left = [...LABELLED];
  const reader = async () => {
    for (let label = left.shift(); label; label = left.shift()) {
      try {
        const { result } = await ask(readingQuestion(label, FIRM, REGISTER), { siteId: null, signal: stop.signal });
        results.push({ label, read: checked(result, label.text, REGISTER, LISTING), problem: null });
      } catch (error) {
        // An answer that cannot be read counts against the model. Anything else is no word about it.
        if (!(error instanceof StepError) || error.kind !== "unit") {
          stop.abort();
          throw error;
        }
        results.push({ label, read: null, problem: error.code });
      }
    }
  };
  const ended = await Promise.allSettled(Array.from({ length: AT_ONCE }, reader));
  const failures = ended.flatMap((one) => (one.status === "rejected" ? [one.reason as unknown] : []));
  if (failures.length) throw failures.find((one) => one instanceof StepError) ?? failures[0];
  // With those that gave no usable answer: they are paid too.
  const costs = await db.select({ cost: modelCall.cost }).from(modelCall).where(and(isNull(modelCall.siteId), eq(modelCall.job, "read_answer"), gte(modelCall.createdAt, started)));
  const scores = JOBS.map((job) => {
    const all = results.map(({ label, read }) => agreement(label, read)[job]);
    const [agreed, of] = [all.reduce((sum, one) => sum + one.agreed, 0), all.reduce((sum, one) => sum + one.of, 0)];
    return { job, agreed, of, enough: !DECISIVE.includes(job) || agreed >= of * ENOUGH };
  });
  return {
    model: model!.id, promptVersion: PROMPT_VERSION, scores, enough: scores.every(({ enough }) => enough),
    /** Null: a provider did not say what one of the calls cost. */
    cost: costs.every(({ cost }) => cost !== null) ? costs.reduce((sum, { cost }) => sum + Number(cost), 0) : null,
    differences: results.flatMap(({ label, read, problem }) => {
      const found = agreement(label, read);
      const jobs = JOBS.filter((job) => found[job].agreed < found[job].of);
      return jobs.length ? [{ number: LABELLED.indexOf(label) + 1, jobs, problem }] : [];
    }).sort((a, b) => a.number - b.number),
  };
}
