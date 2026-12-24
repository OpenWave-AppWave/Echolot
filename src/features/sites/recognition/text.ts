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

/** Whether the words stand in the text, whole: "Lo" is not found in "Logo". */
export function stands(words: string, text: string): boolean {
  const [needle, hay] = [folded(words), folded(text)];
  if (!needle) return false;
  const sign = /[\p{L}\p{N}]/u;
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + 1)) {
    const [before, after] = [hay[at - 1] ?? " ", hay[at + needle.length] ?? " "];
    if (!(sign.test(before) && sign.test(needle[0])) && !(sign.test(after) && sign.test(needle.at(-1)!))) return true;
  }
  return false;
}

/** The numbers of a text in one form: "1 200,50", "1.200,50" and "1200.5" are the same. */
export function numbersIn(text: string): string[] {
  return [...evened(text).matchAll(/(?<!\d)\d{1,3}(?:[ .,]\d{3})+(?!\d)(?:[.,]\d{1,2}(?!\d))?|\d+(?:[.,]\d+)?/g)].map(([found]) => {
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
