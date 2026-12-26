import { ask, type Asker } from "@/platform/providers/openrouter";
import { StepError } from "@/platform/runs/steps";
import { checked, type CheckedReading, checkedSlim, confirmed, isOpen } from "./checked";
import type { Known } from "./material";
import { type AboutFirm, confirmQuestion, readingQuestion, slimQuestion } from "./prompt";
import { rowsFor } from "./rows";

/** Has a model read one answer, and checks what it read. `about` null: nothing in the answer speaks of our firm, so neither the firm nor its register is sent. */
export async function readAnswer(answer: { question: string; text: string }, about: { firm: AboutFirm; known: Known } | null, asker: Asker): Promise<{ callId: string; read: CheckedReading }> {
  if (!about) {
    const { result, callId } = await ask(slimQuestion(answer), asker);
    return { callId, read: checkedSlim(result, answer.text) };
  }
  const { firm, known: { facts, listing } } = about;
  const sent = rowsFor(answer.text, facts);
  const { result, callId } = await ask(readingQuestion(answer, firm, sent), asker);
  const read = checked(result, answer.text, sent, listing, facts);
  const open = read.statements.filter(isOpen);
  if (!open.length) return { callId, read };
  try {
    const { result: said } = await ask(confirmQuestion(firm, facts, open), asker.runStepId === undefined ? asker : { ...asker, unit: `${asker.unit} all` });
    return { callId, read: confirmed(read, said, facts) };
  } catch (error) {
    // The answer is read all the same: only these statements stay without a verdict.
    if (!(error instanceof StepError) || error.kind !== "unit") throw error;
    return { callId, read };
  }
}
