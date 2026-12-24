import { loose } from "@/lib/text";

/** One page as the provider's reader got it, without or with JavaScript. */
export type Rendered = { status: number | null; problem: string | null; title: string | null; canonical: string | null; words: number | null; headings: string[]; /** Null when the text was not read: only one offer page is. */ amounts: string[] | null };
/** `hypothesis`: fewer words alone, which a consent notice or a clock makes too. */
export type Outcome = { state: "same" | "missing" | "fewer_words" | "same_everywhere" | "empty" | "unknown"; headings: string[]; amounts: string[]; words: [number, number] | null };

/** Fewer words than this without JavaScript is a page that shows nothing. */
const EMPTY = 30;
const TOLERATED = 0.1;
const isRead = (one: Rendered | null | undefined): one is Rendered & { words: number } => !!one && !one.problem && one.words !== null;

/** What a bot that runs no JavaScript misses on a page. `others`: the other pages without JavaScript. */
export function compareRendering(plain: Rendered | null, js: Rendered | null, others: (Rendered | null)[]): Outcome {
  const none = { headings: [], amounts: [], words: null };
  if (!isRead(plain) || !isRead(js)) return { state: "unknown", ...none };
  const words: [number, number] = [plain.words, js.words];
  const lacks = (from: string[], all: string[]) => {
    const there = new Set(from.map(loose));
    return all.filter((one) => !there.has(loose(one)));
  };
  const [headings, amounts] = [lacks(plain.headings, js.headings), plain.amounts && js.amounts ? lacks(plain.amounts, js.amounts) : []];
  const less = js.words > EMPTY && plain.words < js.words * (1 - TOLERATED);
  const gone = { headings, amounts, words };
  if (plain.words < EMPTY && less) return { state: "empty", ...gone };
  const read = others.filter(isRead);
  // The same title everywhere with all the text in place is a slip in the titles, not a page built in the browser.
  if ((less || headings.length > 0) && read.length > 0 && read.every((one) => one.title === plain.title && one.canonical === plain.canonical)) return { state: "same_everywhere", ...gone };
  if (headings.length || amounts.length) return { state: "missing", ...gone };
  return { state: less ? "fewer_words" : "same", ...gone };
}
