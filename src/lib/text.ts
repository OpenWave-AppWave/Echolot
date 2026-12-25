/** One form for signs that look alike, so that a sentence is found however its page and the model write spaces, quotes and dashes. */
export const evened = (text: string) =>
  text
    .normalize("NFKC")
    .replace(/[\0\u00ad\u200b-\u200f\u2060\ufeff]/g, "")
    .replace(/[„”“‟«»″]/g, '"')
    .replace(/[‚’‘‛′]/g, "'")
    .replace(/[‐‑‒–—―−]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
const folded = (text: string) => evened(text).toLowerCase();

/** A name without what may be written either way and still be the same name to a reader. */
export const loose = (name: string) => folded(name).replace(/[^\p{L}\p{N}]/gu, "");

/** A name of a place without local letters, as lists written in English give it: "Kraków" and "Krakow" are one city. */
export const plain = (name: string) => name.toLowerCase().replaceAll("ł", "l").normalize("NFD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Whether words stand in the text, whole: "Lo" is not found in "Logo". The text is prepared once, for thousands of questions about one page. */
export function wordsOf(text: string): (words: string) => boolean {
  // Two lines that end and begin with a figure do not make one number.
  const hay = folded(text.replace(/(\d)\n(?=\d)/g, "$1 | "));
  const sign = /[\p{L}\p{N}]/u;
  const rest = /[\p{L}\p{N}]*/uy;
  return (words) => {
    const needle = folded(words);
    if (!needle) return false;
    for (let at = hay.indexOf(needle), next = 0; at >= 0; at = hay.indexOf(needle, next)) {
      const [before, after] = [hay[at - 1] ?? " ", hay[at + needle.length] ?? " "];
      if (!(sign.test(before) && sign.test(needle[0])) && !(sign.test(after) && sign.test(needle.at(-1)!))) return true;
      // Nothing that begins with a letter or a figure begins inside a word, so the rest of this one is passed over.
      rest.lastIndex = at;
      next = Math.max(at + 1, sign.test(needle[0]) ? at + rest.exec(hay)![0].length : 0);
    }
    return false;
  };
}
export const stands = (words: string, text: string) => wordsOf(text)(words);

const AMOUNT_WORDS = /(?<![\d.,])(\d{1,3}(?:[.,]\d{1,2})?)(?:(\s?[-–—]\s?|\sdo\s)(\d{1,3}(?:[.,]\d{1,2})?))?\s?(tys\.|tys(?!\p{L})|tysi(?:ąc|ące|ąca|ęcy)(?!\p{L})|thousand(?!\p{L})|mln(?!\p{L})|milion(?:y|ów|a)?(?!\p{L})|million(?!\p{L}))/giu;
/** "3–10 tys." is 3000 and 10000: an amount said in words of thousands is the amount. */
const inFull = (text: string) =>
  text.replace(AMOUNT_WORDS, (_, first: string, between: string | undefined, second: string | undefined, word: string) => {
    const times = /^(?:mln|mili)/i.test(word) ? 1_000_000 : 1_000;
    const full = (one: string) => String(Math.round(Number(one.replace(",", ".")) * times));
    return second ? `${full(first)}${between}${full(second)}` : full(first);
  });

/** The numbers of a text in one form: "1 200,50", "1.200,50" and "1200.5" are the same. */
export function numbersIn(text: string): string[] {
  return [...inFull(evened(text)).matchAll(/(?<!\d)\d{1,3}(?:[ .,]\d{3})+(?!\d)(?:[.,]\d{1,2}(?!\d))?|\d+(?:[.,]\d+)?/g)].map(([found]) => {
    const [, whole, part = ""] = /^(.*?)(?:[.,](\d{1,2}))?$/.exec(found)!;
    const digits = whole.replace(/\D/g, "");
    return `${digits.replace(/^0+(?=\d)/, "")}${part.replace(/0+$/, "") && `.${part.replace(/0+$/, "")}`}`;
  });
}

/** The lines and sentences of a page. A short one that only a table or a list shows is a sentence of its own. */
export const sentencesOf = (text: string): string[] =>
  text
    .split(/\n+/)
    .flatMap((line) => evened(line).split(/(?<=[.!?])\s+(?=[\p{Lu}"'(])/u))
    .map((sentence) => sentence.trim())
    .filter(Boolean);

export const wordCount = (text: string) => text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;

/** Two writings of one title: case, spaces and marks aside. */
export const isSameTitle = (a: string, b: string) => folded(a) === folded(b);

/** Whether a title said elsewhere is the one the page has today: it may be cut, or have or lack the name of the website after a dash. */
export function isTodays(cited: string, today: string) {
  const [said, now] = [folded(cited), folded(today)];
  const cut = /^(.{8,}?)\s*(?:\.{3}|…)$/.exec(said)?.[1];
  const [short, long] = said.length < now.length ? [said, now] : [now, said];
  return said === now || (!!cut && now.startsWith(cut)) || (long.startsWith(short) && /^\s*[-|·:•]\s/.test(long.slice(short.length)));
}
