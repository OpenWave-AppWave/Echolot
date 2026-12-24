import { type AnswerNow, reportOf } from "./judged";

/** What assistants say of the firm and the register does not: a value that is no longer true, or never was. */
export type WrongStatement = { type: string; quote: string; value: string; /** The service it is about, and what the register says. */ subject: string | null; known: string | null; answers: number };
export type WrongStatements = { /** Answers of the run that may be judged, and those of them that were read. */ valid: number; read: number; wrong: WrongStatement[] };

/** The word of a person comes before that of the model. A price of the market or of another firm is no statement about ours. */
export async function wrongStatements(siteId: string, runId: string, isAlone?: boolean): Promise<WrongStatements> {
  return wrongIn((await reportOf(siteId, runId, isAlone))?.answers ?? []);
}
export function wrongIn(answers: AnswerNow[]): WrongStatements {
  const found = new Map<string, WrongStatement>();
  for (const { outcome, statements } of answers) {
    if (outcome.standing !== "ours") continue;
    const here = new Set<string>();
    for (const { type, quote, value, verdict, priceOf, known } of statements) {
      if ((verdict !== "stale" && verdict !== "invented") || (priceOf && priceOf !== "firm")) continue;
      const key = `${type} ${known?.subject ?? ""} ${value.toLowerCase()}`;
      const one = found.get(key) ?? { type, quote, value, subject: known?.subject ?? null, known: known?.value ?? null, answers: 0 };
      if (!here.has(key)) one.answers++;
      here.add(key);
      found.set(key, one);
    }
  }
  return { valid: answers.length, read: answers.filter(({ outcome }) => outcome.standing !== "unread").length, wrong: [...found.values()].sort((a, b) => b.answers - a.answers) };
}
