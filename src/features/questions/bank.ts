import { evened } from "@/lib/text";
import { questionKey, stems } from "@/lib/phrases";

/** The longest question the app for people takes; one for the set is shorter. */
export const LONGEST_IN_BANK = 2000;

/** Whether a reworded question is still about what it was: at least half of the words of the old one are in the new one. */
export function stillAsks(before: string, after: string): boolean {
  const [old, now] = [new Set(stems(before)), new Set(stems(after))];
  return [...old].filter((one) => now.has(one)).length * 2 >= old.size;
}

const PERSONAL = /[^\s@]{1,64}@[^\s@]{1,190}\.\p{L}{2,}|(?<!\d)\+?\d(?:[ ()./-]{0,3}\d){8,}(?!\d)/u;
/** Whether a text says whose it is: an e-mail address or a phone number. */
export const isPersonal = (text: string) => PERSONAL.test(text);
/** Questions customers asked, one on a line. A line with somebody's address or number is refused: the bank is no place for it. */
export function pastedQuestions(text: string): { questions: string[]; refused: { line: number; why: "personal" | "too_long" }[] } {
  const questions = new Map<string, string>();
  const refused: { line: number; why: "personal" | "too_long" }[] = [];
  for (const [i, raw] of text.split("\n").entries()) {
    const line = evened(raw.replace(/^\s*(?:[-*•]|\d{1,3}[.)])\s+/, ""));
    if (!line || !/\p{L}/u.test(line)) continue;
    if (line.length > LONGEST_IN_BANK) refused.push({ line: i + 1, why: "too_long" });
    else if (isPersonal(line)) refused.push({ line: i + 1, why: "personal" });
    else questions.set(questionKey(line), line);
  }
  return { questions: [...questions.values()], refused };
}
