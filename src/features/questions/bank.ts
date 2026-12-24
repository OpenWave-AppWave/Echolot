import { evened } from "@/lib/text";

/** The longest question the app for people takes; one for the set is shorter. */
export const LONGEST_IN_BANK = 2000;

const flat = (text: string) => evened(text).toLowerCase().replaceAll("ł", "l").normalize("NFD").replace(/\p{M}/gu, "");
const ENDINGS = /(?<=.{4})(?:owi|ami|ach|ego|emu|ymi|imi|ych|ich|ow|om|em|ej|ym|im|ie|en|er|s)$|(?<=.{3})[aeiouy]$/;
/** A word without its endings: "naprawa" and "naprawy" are one. They are taken off until none is left, so "Krakowa" and "Kraków" end the same. */
function stem(word: string): string {
  const shorter = /\d/.test(word) ? word : word.replace(ENDINGS, "");
  return shorter === word ? word : stem(shorter);
}
const stems = (text: string) => (flat(text).match(/[\p{L}\p{N}]+/gu) ?? []).map(stem);
/** Two questions with one key ask the same: the order of words, their endings and the signs between them do not count. */
export const questionKey = (question: string) => stems(question).sort().join(" ");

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

/**
 * Whether a text names one of these: `sure`, or `maybe` when the name is one word that may also be a common one, as "Studio" at
 * the start of a sentence. Endings of declension do not hide a name.
 */
export function names(text: string, brands: string[]): "sure" | "maybe" | null {
  let found: "maybe" | null = null;
  for (const brand of brands) {
    const parts = (evened(brand).match(/[\p{L}\p{N}]+/gu) ?? []).map(flat);
    if (!parts.length) continue;
    // "Meble, Kraków" is a service and a city, not the firm "Meble Kraków": a name goes over no sign it does not have.
    const words = evened(text).match(/[,;:?!()]/.test(brand) ? /[\p{L}\p{N}]+/gu : /[\p{L}\p{N}]+|[,;:?!()]/gu) ?? [];
    const bare = words.map(flat);
    for (let at = 0; at + parts.length <= words.length; at++) {
      if (!parts.every((part, i) => sameWord(bare[at + i], part))) continue;
      const capital = /\p{Lu}/u.test(words[at]);
      if (parts.length > 1 || (capital && at > 0) || !/^\p{Lu}?\p{Ll}+$/u.test(evened(brand))) return "sure";
      found = "maybe";
    }
  }
  return found;
}
function sameWord(word: string, name: string): boolean {
  if (word === name) return true;
  if (name.length < 4) return name.length === 3 && word.length === 3 && /[aeiouy]$/.test(name) && /[aeiouy]$/.test(word) && word.startsWith(name.slice(0, 2));
  // "Dworek" is "Dworku" with an ending.
  const forms = [/[aeiouy]$/.test(name) ? name.slice(0, -1) : name, ...(/[^aeiouy]e[kc]$/.test(name) ? [name.slice(0, -2) + name.at(-1)] : [])];
  return word.length <= name.length + 4 && forms.some((form) => word.startsWith(form));
}
