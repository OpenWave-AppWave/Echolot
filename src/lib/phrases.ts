import { evened } from "./text";

// What the app does with the words people type: tells two forms of one phrase, a name of a firm, a question.

const flat = (text: string) => evened(text).toLowerCase().replaceAll("ł", "l").normalize("NFD").replace(/\p{M}/gu, "");
const ENDINGS = /(?<=.{4})(?:owi|ami|ach|ego|emu|ymi|imi|ych|ich|ow|om|em|ej|ym|im|ie|en|er|s)$|(?<=.{3})[aeiouy]$/;
/** A word without its endings: "naprawa" and "naprawy" are one. They are taken off until none is left, so "Krakowa" and "Kraków" end the same. */
function stem(word: string): string {
  const shorter = /\d/.test(word) ? word : word.replace(ENDINGS, "");
  return shorter === word ? word : stem(shorter);
}
export const stems = (text: string) => (flat(text).match(/[\p{L}\p{N}]+/gu) ?? []).map(stem);
/** Two questions with one key ask the same: the order of words, their endings and the signs between them do not count. */
export const questionKey = (question: string) => stems(question).sort().join(" ");

/** An address or a number of somebody. Asked of the words as they were typed: a phrase loses such signs. */
export const holdsPerson = (text: string) => /@|\d(?:[\s()./-]{0,3}\d){5}/.test(evened(text));

/** Signs the provider refuses in a phrase, and its limits. */
export const phraseOf = (text: string) => evened(text).toLowerCase().replace(/[^\p{L}\p{N}\s.'&-]/gu, " ").replace(/\s+/g, " ").trim();

/** The service a phrase is about: the one with all of its words in the phrase, the longest first. */
export function serviceOf(text: string, services: string[]): string | null {
  const words = new Set(questionKey(text).split(" "));
  return services.toSorted((a, b) => b.length - a.length).find((one) => questionKey(one) && questionKey(one).split(" ").every((word) => words.has(word))) ?? null;
}

/** The same as whole words: "co" is not the beginning of "codzienne". */
const whole = (names: string) => new RegExp(`(?<!\\p{L})(?:${names})(?!\\p{L})`, "iu");
const ASKS: Record<string, RegExp> = {
  pl: whole("ile|jak|jaki\\p{L}*|co|czy|kto|kogo|komu|gdzie|kiedy|dlaczego|czym|który|która|które|po co|na czym"),
  en: whole("how|what|which|who|whom|where|when|why|is|are|do|does|can|should"),
  de: whole("wie|was|welche\\p{L}*|wer|wen|wo|wann|warum|ist|sind|kann|soll"),
};
/** Whether a search phrase is a question already, so that it can go to the bank in the words people used. */
export const isQuestion = (phrase: string, language: string) => phrase.trim().endsWith("?") || (ASKS[language]?.exec(phrase.trim())?.index === 0 && phrase.trim().split(/\s+/).length > 2);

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

/** A question about a price, in the languages of the texts above. */
const PRICE = /(?<!\p{L})(?:cen(?:a|y|ę|ą|ie|nik\p{L}*)?|koszt\p{L}*|ile kosztuj\p{L}*|price\p{L}*|pricing|cost\p{L}*|how much|preis\p{L}*|kosten)(?!\p{L})/iu;
export const isPriceQuery = (query: string) => PRICE.test(evened(query));
