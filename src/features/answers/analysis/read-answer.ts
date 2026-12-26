import { ask, type Asker } from "@/platform/providers/openrouter";
import { StepError } from "@/platform/runs/steps";
import { checked, type CheckedReading, checkedSlim, confirmed, isOpen } from "./checked";
import type { Known } from "./material";
import { type AboutFirm, confirmQuestion, readingQuestion, slimQuestion } from "./prompt";
import { rowsFor } from "./rows";

/** Troubles of the provider, repeated enough: no word about how a model reads. */
export const NOT_THE_MODEL = ["not_sent", "too_many", "provider_error", "rate_refused"];

type About = { firm: AboutFirm; known: Known };
/** Asks once more about the open statements of a reading, with the whole register. Null: there was no good answer, and they stay without a verdict. */
export async function confirmOpen(read: CheckedReading, { firm, known: { facts } }: About, asker: Asker): Promise<{ callId: string; read: CheckedReading } | null> {
  try {
    const { result, callId } = await ask(confirmQuestion(firm, facts, read.statements.filter(isOpen)), asker.runStepId === undefined ? asker : { ...asker, unit: `${asker.unit} all` });
    return { callId, read: confirmed(read, result, facts) };
  } catch (error) {
    // The answer is read all the same. In a check of a model it would count as a mistake of the model.
    if (!(error instanceof StepError) || error.kind !== "unit" || (asker.trying && NOT_THE_MODEL.includes(error.code))) throw error;
    return null;
  }
}

/** Has a model read one answer, and checks what it read. `about` null: nothing in the answer speaks of our firm, so neither the firm nor its register is sent. */
export async function readAnswer(answer: { question: string; text: string }, about: About | null, asker: Asker): Promise<{ callId: string; read: CheckedReading }> {
  if (!about) {
    const { result, callId } = await ask(slimQuestion(answer), asker);
    return { callId, read: checkedSlim(result, answer.text) };
  }
  const { firm, known: { facts, listing } } = about;
  const sent = rowsFor(answer.text, facts);
  const { result, callId } = await ask(readingQuestion(answer, firm, sent), asker);
  const read = checked(result, answer.text, sent, listing, facts);
  const sure = read.statements.some(isOpen) && (await confirmOpen(read, about, asker));
  return { callId, read: sure ? sure.read : read };
}
