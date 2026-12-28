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

const FIGURE = "(?:\\d{1,3}(?:[ .,]\\d{3}){1,4}(?!\\d)(?:[.,]\\d{1,2}(?!\\d))?|\\d{1,12}(?:[.,]\\d{1,2})?(?!\\d))";
const TO = "(?: ?- ?| (?:do|to|bis) )";
const SIGN = "(?:[€$£]|(?<!\\p{L})(?:PLN|EUR|USD|GBP|CZK|CHF))";
/** "Between 2 and 15" is "from 3 to 10". */
const BETWEEN = /(?<!\p{L})(?:pomiędzy|między|between) ([€$£]?\d[^\n]{0,30}?) (?:a|and) (?=[€$£]?\d)/giu;
/** A "k" means thousands only next to a currency: "4k" alone may be a screen. */
const WITH_K = new RegExp(`(?<![\\d.,])${FIGURE} ?k?(?:${TO}${FIGURE} ?k)? ?(?:zł|${SIGN}(?! ?\\d))|${SIGN} ?${FIGURE} ?k?(?:${TO}${SIGN}? ?${FIGURE} ?k)?(?!\\p{L})`, "giu");
const AMOUNT_WORDS = new RegExp(`(?<![\\d.,m])(${FIGURE})(?:(${TO})(${FIGURE}))? ?(tys\\.|tys(?!\\p{L})|tysi(?:ąc|ące|ąca|ęcy)(?!\\p{L})|thousand(?!\\p{L})|mln(?!\\p{L})|milion(?:y|ów|a)?(?!\\p{L})|million(?!\\p{L}))`, "giu");
/** One number in one form: "1 200,50" is "1200.5". */
function plainNumber(found: string) {
  const [, whole, part = ""] = /^(.*?)(?:[.,](\d{1,2}))?$/.exec(found)!;
  const digits = whole.replace(/\D/g, "");
  return `${digits.replace(/^0+(?=\d)/, "")}${part.replace(/0+$/, "") && `.${part.replace(/0+$/, "")}`}`;
}
/** An evened text with its amounts written out: "2-15 tys. złotych" is "2000-15000 zł". For reading numbers, never for showing. */
export const inFull = (text: string) =>
  text
    .replace(BETWEEN, "od $1 do ")
    .replace(WITH_K, (money) => money.replace(/(?<=\d) ?k(?!\p{L})/giu, " tys."))
    .replace(AMOUNT_WORDS, (_, first: string, between: string | undefined, second: string | undefined, word: string) => {
      const times = /^(?:mln|mili)/i.test(word) ? 1_000_000 : 1_000;
      const full = (one: string) => String(Math.round(Number(plainNumber(one)) * times));
      if (!second) return full(first);
      // "800 do 1,5 tys.": only the second number is in thousands.
      return `${Number(plainNumber(first)) < Number(plainNumber(second)) ? full(first) : first}${between}${full(second)}`;
    })
    .replace(/(?<=\d ?)zło(?:tych|te|ty)(?!\p{L})/giu, "zł");

/** The numbers of a text in one form: "1 200,50", "1.200,50" and "1200.5" are the same. */
export const numbersIn = (text: string): string[] => [...inFull(evened(text)).matchAll(/(?<!\d)\d{1,3}(?:[ .,]\d{3})+(?!\d)(?:[.,]\d{1,2}(?!\d))?|\d+(?:[.,]\d+)?/g)].map(([found]) => plainNumber(found));

/** The lines and sentences of a page. A short one that only a table or a list shows is a sentence of its own; "15 tys. PLN" is one. */
export const sentencesOf = (text: string): string[] =>
  text
    .split(/\n+/)
    .flatMap((line) => evened(line).split(/(?<=[.!?])\s+(?=[\p{Lu}"'(])(?!(?<=tys\.\s+)(?:PLN|EUR|USD|GBP|CZK|CHF)(?!\p{L}))/u))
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

/** Polish typography for what the app says: a one-letter word stays with the word after it, a unit with its number, and a part with its whole ("21 z 47"). */
export const tied = (text: string) =>
  text
    .replace(/(?<![\p{L}\p{N}])([aiouwz]) /giu, "$1\u00a0")
    .replace(/(?<=[\d#}]) (?=z\u00a0[\d#{])/gu, "\u00a0")
    .replace(/(?<=[\d#}]) (?=(?:USD|zł|km|s|MB)(?![\p{L}\p{N}]))/gu, "\u00a0");

/** Every message of a tree of messages, tied. */
export const tiedAll = <Tree>(tree: Tree): Tree => (typeof tree === "string" ? tied(tree) : Object.fromEntries(Object.entries(tree as object).map(([key, one]) => [key, tiedAll(one)]))) as Tree;

/** Where the word before the first difference of two texts begins: what both say ahead of it can be left out. */
export function wordBeforeDifference(a: string, b: string): number {
  let same = 0;
  while (same < a.length && a[same] === b[same]) same++;
  const word = a.lastIndexOf(" ", same - 1);
  return word < 1 ? 0 : a.lastIndexOf(" ", word - 1) + 1;
}
