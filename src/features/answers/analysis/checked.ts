import { onePrice } from "@/lib/terms";
import { loose, numbersIn, wordsOf } from "@/lib/text";
import type { PriceOwner, Recommended, StatementType, Treatment, Verdict } from "@/platform/db/answer-kinds";
import { mentions } from "./detect";
import type { ReadByModel, RegisterRow } from "./prompt";

export type Listing = { rating: number | null; votes: number | null } | null;
export type Unchecked = "not_ours" | "no_listing" | "page_changed" | "other_service";
export type Statement = { type: StatementType; quote: string; value: string; priceOf: PriceOwner | null; factId: string | null; /** Null: there is nothing to compare it with, for the reason in `unchecked`. */ verdict: Verdict | null; unchecked: Unchecked | null };
export type CheckedReading = { refused: boolean; recommended: Recommended[]; treatment: Treatment; quote: string | null; statements: Statement[] };

/** The words a reader sees, without the signs of markdown and the addresses of links. The parts of the pattern cannot overlap: it runs on the text of an answer while a page is drawn. */
const plainOf = (markdown: string) => markdown.replace(/!?\[([^\][]{0,500})\]\((?:[^()\s]|\([^()\s]{0,200}\)){0,2000}(?:\s[^()]{0,300})?\)/g, "$1").replace(/[*_`#|]+/g, " ");

/** Whether words stand in an answer, as it is written or as a reader sees it. */
export function saidIn(text: string): (quote: string) => boolean {
  const [inText, inPlain] = [wordsOf(text), wordsOf(plainOf(text))];
  return (quote) => inPlain(plainOf(quote)) || inText(quote);
}

/**
 * What stays of a reading: only what stands in the answer, with verdicts that the register or the listing bears out. The
 * model proposes, this code refuses, and a person decides.
 */
export function checked(read: ReadByModel, text: string, register: RegisterRow[], listing: Listing): CheckedReading {
  const said = saidIn(text);
  const recommended = read.recommended.filter(({ name, quote }, i, all) => loose(name) && said(name) && said(quote) && all.findIndex((one) => loose(one.name) === loose(name)) === i);
  const statements = read.statements.flatMap(({ type, quote, value: short, price_of, register: number, verdict: proposed }): Statement[] => {
    if (!short.trim() || !said(quote)) return [];
    // A number that the words do not hold is the model's own: the words speak for themselves then.
    const inQuote = numbersIn(quote);
    const value = numbersIn(short).every((one) => inQuote.includes(one)) ? short : quote.slice(0, 200);
    const row = (number && register[number - 1]) || null;
    const priceOf = type === "price" ? (price_of ?? "firm") : null;
    const about = { type, quote, value, priceOf };
    if (priceOf && priceOf !== "firm") return [{ ...about, factId: null, verdict: null, unchecked: "not_ours" }];
    if (proposed === "collision") return [{ ...about, factId: null, verdict: proposed, unchecked: null }];
    if (type === "rating" || type === "reviews") {
      const verdict = nextToListing(type, value, listing);
      return [{ ...about, factId: null, verdict, unchecked: verdict ? null : "no_listing" }];
    }
    // "It does not say" is worth nothing when we do not know it either.
    if (proposed === "incomplete" && !row) return [];
    if (!row || proposed === "invented") return [{ ...about, factId: row?.id ?? null, verdict: "invented", unchecked: null }];
    // The register may be the old one of the two: its sentence is not on the page any more, or the page did not open.
    if (!row.holds) return [{ ...about, factId: row.id, verdict: null, unchecked: "page_changed" }];
    // The same amount for another service is not a right answer.
    if (type === "price" && row.subject && !tells(quote, row, register)) return [{ ...about, factId: row.id, verdict: null, unchecked: "other_service" }];
    const known = new Set(numbersIn(`${row.value} ${row.subject ?? ""}`));
    const numbers = numbersIn(value);
    // Every number of a price has to be ours. Elsewhere an answer adds numbers of its own, such as a postcode beside a street
    // or a second time beside the first: only when none is ours, and we have one, does it say something else.
    const isOther = type === "price" ? !numbers.every((one) => known.has(one)) : numbers.length > 0 && known.size > 0 && !numbers.some((one) => known.has(one));
    // One price in two spellings is one price, whatever the model made of it.
    const isEqual = type === "price" && onePrice(value, row.value, quote);
    return [{ ...about, factId: row.id, verdict: proposed === "correct" && isOther ? "stale" : proposed === "stale" && isEqual ? "correct" : proposed, unchecked: null }];
  });
  const { treatment, quote } = read.our_firm;
  // Without words of the answer that show it, what stays is what is certain: some statement about the firm, or nothing.
  const shown = treatment === "not_named" || said(quote);
  return { refused: read.refused, recommended, treatment: shown ? treatment : statements.some(({ verdict }) => verdict && verdict !== "collision") ? "described" : "not_named", quote: shown && treatment !== "not_named" ? quote : null, statements };
}

/**
 * Whether the words name the service of this row and no other one with a price. Every word and number that tells it from the
 * others has to stand there: "package" alone says nothing about which of the packages is meant.
 */
function tells(quote: string, row: RegisterRow, register: RegisterRow[]) {
  const wordsIn = (subject: string) => subject.match(/[\p{L}\p{N}]+/gu) ?? [subject];
  // The "5" of "5 pages" is not in "5 000 zł".
  const has = (text: string, word: string) => (/^\d+$/.test(word) ? numbersIn(text).includes(numbersIn(word)[0]) : mentions(text, word));
  const lacks = (subject: string, other: string) => wordsIn(subject).filter((word) => !has(other, word));
  const subjects = register.flatMap(({ type, subject }) => (type === "price" && subject ? [subject] : []));
  // shortcut: a service the register does not have is not noticed, when its name shares the telling word; needs the full list of services.
  const isNamed = (subject: string) => {
    const own = wordsIn(subject).filter((word) => !subjects.some((other) => loose(other) !== loose(subject) && has(other, word)));
    return lacks(own.length ? own.join(" ") : subject, quote).length === 0;
  };
  const ours = row.subject!;
  // For ours every word is needed, for another one any is enough: answers shorten names.
  return isNamed(ours) && !subjects.some((other) => lacks(other, ours).some((word) => has(quote, word)));
}

/** The website cannot tell what its reviews say: the listing can. */
function nextToListing(type: "rating" | "reviews", value: string, listing: Listing): Verdict | null {
  const known = type === "rating" ? listing?.rating : listing?.votes;
  if (known === null || known === undefined) return null;
  const said = numbersIn(value).map(Number);
  // No number, or none at all: "there are no reviews".
  if (!said.length || (said[0] === 0 && known > 0)) return known > 0 ? "incomplete" : "correct";
  return said[0] === (type === "rating" ? Math.round(known * 10) / 10 : known) || said[0] === known ? "correct" : "stale";
}
