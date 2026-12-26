import { normalized } from "@/lib/normalized";
import { numbersIn, plain } from "@/lib/text";

// Where an answer names the firm. Code decides it from the text alone, so a corrected name or a new entry of "not to be
// confused with" counts at once for every stored answer.

export type Names = {
  /** The name and what else the firm is called, its old names too. */
  names: string[];
  /** Words that stand near the firm and not near an ordinary word: its city and its services. */
  context: string[];
  /** Names and phrases of others that hold ours. */
  notUs: string[];
};
export type Match = { at: number; words: string; accepted: boolean; why: "named" | "not_us" | "other_case" | "no_context" };

/** Signs of the same length without case and marks, so that a place in it is a place in the text. */
const folded = (text: string) =>
  Array.from({ length: text.length }, (_, i) => {
    const plain = text[i].normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace("ł", "l");
    return plain.length === 1 ? plain : text[i];
  }).join("");

/** Endings of Polish declension, without marks. Other languages use a part of them. */
const ENDINGS = "a|e|i|o|u|y|ie|ia|iu|ii|em|iem|om|iom|ow|iow|ami|iami|ach|iach|owi|iowi|owie|ego|iego|emu|iemu|ej|iej|im|ym|ich|ych|imi|ymi";
/** A last consonant that changes in the locative: "Fabryka", "w Fabryce". */
const SOFT: Record<string, string> = { k: "c", g: "dz", r: "rz", t: "ci", d: "dzi" };

/** One word of a name with every form it may take in a sentence. */
function wordForms(word: string) {
  const plain = folded(word);
  const foreign = "['’-][a-z]{1,4}";
  if (plain.length < 4 || !/^\p{L}+$/u.test(plain)) return `${plain}(?:${foreign})?`;
  const stem = plain.replace(/[aeiouy]$/, "");
  const soft = SOFT[stem.at(-1)!];
  // No two of these fit the same letters: a long name would otherwise be tried in every mix of them.
  return `(?:${[
    `${plain}${foreign}`,
    `${stem}(?:${ENDINGS})?`,
    ...(soft ? [`${stem.slice(0, -1)}${soft}(?:e|y)`] : []),
    // "Domek", "w Domku".
    ...(/[^aeiouy]ek$/.test(plain) ? [`${plain.slice(0, -2)}k(?:${ENDINGS})`] : []),
  ].join("|")})`;
}
const wordsIn = (name: string): string[] => normalized(name).match(/[\p{L}\p{N}]+/gu) ?? [];
/** More words than a name has. What follows them changes nothing about whose name it is. */
const WORDS = 8;
function finder(name: string) {
  const words = wordsIn(name).slice(0, WORDS);
  return words.length ? new RegExp(`(?<![\\p{L}\\p{N}])${words.map(wordForms).join("[^\\p{L}\\p{N}\\n]{0,3}")}(?![\\p{L}\\p{N}])`, "gu") : null;
}
const placesOf = (name: string, text: string) => {
  const found = finder(name);
  return found ? [...text.matchAll(found)].map(({ index: at, 0: words }) => ({ at, end: at + words.length })) : [];
};

/** Addresses hold names too, and naming a page is not naming the firm. */
const ADDRESS = /\]\([^)\s]*\)?|\bhttps?:\/\/[^\s)>\]]+|\b(?:[\p{L}\p{N}-]{1,63}\.){1,10}[a-z]{2,20}(?:\/[^\s)>\]]*)?/giu;

/** A capital or a figure inside a word is nothing an ordinary word has. */
const isOwnWord = (word: string) => /\p{N}|\p{Ll}\p{Lu}|\p{Lu}{2}\p{Ll}/u.test(word);
/** A name that is one word of the dictionary, for all that anybody can tell. */
export const isOrdinary = (name: string) => wordsIn(name).length < 2 && !isOwnWord(name);
const withoutAddresses = (text: string) => folded(text).replace(ADDRESS, (found) => " ".repeat(found.length));
/** Whether words stand in a text, in any form of declension. The text is prepared once, for many questions about it. */
export function mentionsIn(text: string): (words: string) => boolean {
  const plain = withoutAddresses(normalized(text));
  return (words) => placesOf(words, plain).length > 0;
}
export const mentions = (text: string, ...words: string[]) => words.some(mentionsIn(text));
/** Whether a word or a number stands in a text, for many of them. The slow search for the forms of a word runs only where it can find one. */
export function hasIn(text: string): (word: string) => boolean {
  const [numbers, letters, says] = [numbersIn(text), plain(text), mentionsIn(text)];
  // A form of a word changes at most its last two letters, and none of a word with a figure.
  const mayHave = (word: string) => letters.includes(/\p{N}/u.test(word) ? word : word.slice(0, Math.max(2, word.length - 2)));
  return (word) => (/^\d+$/.test(word) ? numbers.includes(numbersIn(word)[0]) : mayHave(plain(word)) && says(word));
}

const searched = new Map<string, Match[]>();
let kept = 0;
/** Signs of the questions that are kept, which is about 20 MB and several measurements. */
const MOST_KEPT = 10_000_000;
/** The same search is made once: one draw of a page goes through all its answers again and again. It rests on nothing but what is given. */
export function detect(given: string, names: Names, /** The question or a source is about the firm already. */ isAbout = false): Match[] {
  const key = JSON.stringify([names.names, names.context, names.notUs, isAbout, given]);
  const known = searched.get(key);
  if (known) return known;
  const matches = search(given, names, isAbout);
  // shortcut: all are dropped at once, keep the newest when one draw goes through more than fits.
  if (kept + key.length > MOST_KEPT) {
    searched.clear();
    kept = 0;
  }
  searched.set(key, matches);
  kept += key.length;
  return matches;
}

function search(given: string, { names, context, notUs }: Names, isAbout: boolean): Match[] {
  const text = normalized(given);
  let plain = withoutAddresses(text);
  const others = notUs.flatMap((name) => placesOf(name, plain));
  const matches: Match[] = [];
  const add = (at: number, end: number, why: Match["why"]) => {
    matches.push({ at, words: text.slice(at, end), accepted: why === "named", why });
    plain = plain.slice(0, at) + " ".repeat(end - at) + plain.slice(end);
  };
  const known = isAbout || context.some((words) => placesOf(words, plain).length > 0);
  // The longest first: a full name is not also its shorter form.
  for (const name of [...new Set(names)].sort((a, b) => b.length - a.length)) {
    const first = wordsIn(name)[0] ?? "";
    for (const { at, end } of placesOf(name, plain)) {
      const found = text.slice(at, end);
      if (others.some((other) => at < other.end && end > other.at)) add(at, end, "not_us");
      else if (!isOrdinary(name)) add(at, end, "named");
      // A single word may be an ordinary one: it has to be written as a name and stand near something of the firm.
      else if (/^\p{Lu}/u.test(first) && (first.length < 5 ? !found.startsWith(first) : !/^\p{Lu}/u.test(found))) add(at, end, "other_case");
      else add(at, end, known || matches.some(({ accepted }) => accepted) ? "named" : "no_context");
    }
  }
  return matches.sort((a, b) => a.at - b.at);
}
export const isNamed = (matches: Match[]) => matches.some(({ accepted }) => accepted);
