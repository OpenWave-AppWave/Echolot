import type { Block } from "./walk";

// How the text of a page is set and which praise in it nothing covers. Only signs that a reader can count; the rest of the
// language is for a person.

const MARKS = {
  /** An em dash with spaces: "praise — more praise". The en dash is what Polish writes there. */
  dash: /[^\n]{0,40}\s—\s[^\n]{0,40}/gu,
  /** An amount that a line may break in two: an ordinary space before the currency or inside the number. */
  amount: /(?<![\d.,])(?:\d{1,3}(?: \d{3}){1,5}[ \u00a0\u202f]?(?:zł|PLN|€|EUR)|\d[\d\u00a0\u202f.,]{0,30} (?:zł|PLN|€|EUR))(?!\p{L})/gu,
  /** Straight quotation marks around words. Inches and code are not words. */
  quote: /(?<![\p{L}\p{N}=])"\p{L}[^"\n]{1,120}"/gu,
};
export type LanguageMark = { kind: keyof typeof MARKS; count: number; examples: string[] };

const PRAISE: Record<string, RegExp> = {
  pl: /(?<!\p{L})(?:kompleksow|innowacyjn|profesjonaln|nowoczesn|najwyższ\p{L}* jakoś|najlepsz|niezawodn|wyjątkow|indywidualn\p{L}* podejś|szerok\p{L}* ofert|bogat\p{L}* doświadczen|wieloletni)\p{L}*/giu,
  en: /(?<!\p{L})(?:comprehensive|innovative|professional|cutting[- ]edge|state[- ]of[- ]the[- ]art|world[- ]class|best[- ]in[- ]class|high(?:est)?[- ]quality|leading|unique|passionate|tailor(?:ed|-made))(?!\p{L})/giu,
};
/** Languages whose rules are known. In any other nothing is said. */
export const isKnown = (language: string | null): language is "pl" | "en" => language === "pl" || language === "en";

/** The slips of typography, each kind once with its count. Null: the rules of the language are not known here. */
export function marksIn(blocks: Block[], language: string | null): LanguageMark[] | null {
  if (language !== "pl") return null;
  return (Object.keys(MARKS) as (keyof typeof MARKS)[]).flatMap((kind) => {
    const found = blocks.flatMap(({ text }) => [...text.matchAll(MARKS[kind])].map(([one]) => one.trim()));
    return found.length ? [{ kind, count: found.length, examples: found.slice(0, 3) }] : [];
  });
}

/** Words of praise in sentences without a figure: a number beside them may be the cover. */
export function praiseIn(sentences: string[], language: string | null): { word: string; sentence: string }[] {
  if (!isKnown(language)) return [];
  return sentences.flatMap((sentence) => (/\d/.test(sentence) ? [] : [...sentence.matchAll(PRAISE[language])].map(([word]) => ({ word: word.toLowerCase(), sentence: sentence.slice(0, 300) }))));
}
