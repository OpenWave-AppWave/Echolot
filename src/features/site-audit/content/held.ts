import { evened, numbersIn, sentencesOf, stands } from "@/lib/text";
import type { PageReading } from "./page-reading";
import { type notOnPage, pagePrices, pricesIn } from "./prices";
import type { Block } from "./walk";

// What stands elsewhere, held against the pages people read: files for machines, documents, and the answers of assistants.

export type FilesHeld = {
  /** Prices of a file that its page does not have. Of a file about the whole website: that no studied page has. */
  files: { address: string; rawId: string | null; isOfPage: boolean; missing: ReturnType<typeof notOnPage>; count: number; /** What the page of the file says instead. */ says?: string[] }[];
  /** A page was not read, so a file may have been left unheld. */
  partly?: boolean;
  /** Documents that by their name hold what customers ask for. */
  documents: { page: string; address: string; text: string }[];
};

const FACTS = /cennik|price|preis|regulamin|warunki|terms|oferta|offer|katalog|catalog|specyfikacj|specification/i;
const BEHIND = /(?:zaloguj|log ?in|sign ?in)[^.\n]{0,40}(?:cen|price|ofert|offer|cennik)|(?:cen|price|cennik)[^.\n]{0,40}(?:po zalogowaniu|after logging in|log ?in to)/iu;
/** Price lists and terms that a page only links to. A name is a hint, not a proof. */
export const documentsOf = (pages: { address: string; reading: Pick<PageReading, "files" | "links"> }[]): FilesHeld["documents"] =>
  pages.flatMap(({ address: page, reading }) => [...reading.files.examples.filter(({ address, text }) => FACTS.test(`${text} ${decoded(address)}`)), ...reading.links.filter(({ text }) => BEHIND.test(text))].map((one) => ({ page, ...one }))).slice(0, 50);
const decoded = (address: string) => {
  try {
    return decodeURIComponent(address);
  } catch {
    return address;
  }
};

export type WrongStatement = { type: string; quote: string; value: string; subject: string | null; known: string | null; answers: number };
export type WrongStatements = { valid: number; read: number; wrong: WrongStatement[] };
type Said = Pick<WrongStatement, "type" | "value" | "subject">;
type OnSite = WrongStatement & { page: string; rawId: string | null; sentence: string; /** The sentence, or the heading over it, names the same service. */ named: boolean };
export type AnswersHeld = { /** Answers that may be judged, and those of them that were read. */ valid: number; read: number; wrong: number; /** Answers with one of our pages among their sources. */ ownCited: number; /** Pages the wrong statements were looked for on. */ searched: number; /** The wrong statements that were looked for. */ sought?: Said[]; /** One was found wrong later, and nobody looked for it. */ isUnsought?: boolean; onSite: OnSite[]; /** Contradictions the register held at that moment; null when it was not built. */ disagreements: number | null };

/** What is known today of the answers of a run and of the register. */
export type KnownNow = { said: WrongStatements; disagreements: number | null };
/** What a run held, with the corrections members have made since. The pages stay as they were read. */
export function heldNow(held: AnswersHeld, { said, disagreements }: KnownNow): AnswersHeld {
  const find = <One extends Said>(all: One[], { type, value, subject }: Said) => all.find((one) => one.type === type && one.value === value && one.subject === subject);
  return {
    ...held, valid: said.valid, read: said.read, wrong: said.wrong.length, disagreements,
    onSite: held.onSite.flatMap((one) => { const now = find(said.wrong, one); return now ? [{ ...one, ...now }] : []; }),
    isUnsought: said.wrong.some((one) => !find(held.sought ?? [], one)),
  };
}

/** Where a page itself says what an assistant said wrongly. One place that names the service comes before any other. */
export function whereSaid(blocks: Block[], { type, value, subject }: Pick<WrongStatement, "type" | "value" | "subject">, prices = () => pagePrices(blocks)): Pick<OnSite, "sentence" | "named"> | null {
  const isOf = (sentence: string, heading: string | null) => !!subject && (stands(subject, sentence) || (!!heading && (stands(subject, heading) || stands(heading, subject))));
  const found: Pick<OnSite, "sentence" | "named">[] = [];
  if (type === "price") {
    const wanted = pricesIn(value);
    for (const price of prices()) {
      const alike = wanted.filter((one) => one.currency === price.currency);
      if (alike.some((one) => one.low === price.low && one.high === price.high)) found.push({ sentence: price.sentence, named: isOf(price.sentence, price.heading) });
      // One amount of a range is a place to look at, never a sure one.
      else if (alike.some((one) => one.amounts.some((amount) => price.amounts.includes(amount)))) found.push({ sentence: price.sentence, named: false });
    }
  } else {
    // One bare word or number stands on every page.
    if (evened(value).length < 5 && !numbersIn(value).length) return null;
    let heading: string | null = null;
    for (const { kind, text } of blocks) {
      if (kind === "heading") heading = text;
      for (const sentence of sentencesOf(text)) if (stands(value, sentence)) found.push({ sentence: sentence.slice(0, 500), // A number or an address of the firm is its own wherever it stands.
      named: isOf(sentence, heading) || (/^(?:phone|email)$/.test(type) && /[@]|\d{3}[ -]?\d{3}/.test(value)) });
    }
  }
  return found.find(({ named }) => named) ?? found[0] ?? null;
}
