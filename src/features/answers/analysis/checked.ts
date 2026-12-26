import { onePrice } from "@/lib/terms";
import { loose, numbersIn, wordsOf } from "@/lib/text";
import type { PriceOwner, Recommended, StatementType, Treatment, Verdict } from "@/platform/db/answer-kinds";
import { mentions } from "./detect";
import type { ConfirmedByModel, ReadByModel, RegisterRow, SlimByModel } from "./prompt";
import { measuresIn } from "./rows";

export type Listing = { rating: number | null; votes: number | null } | null;
export type Unchecked = "not_ours" | "no_listing" | "page_changed" | "other_service" | /** Only a part of the register was asked, and it does not bear the statement out. */ "not_confirmed";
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
 * model proposes, this code refuses, and a person decides. `sent`: the rows the model was shown, by whose numbers it speaks.
 * `register`: all of them; while some were not shown, nothing is called invented or out of date.
 */
export function checked(read: ReadByModel, text: string, sent: RegisterRow[], listing: Listing, register = sent): CheckedReading {
  const said = saidIn(text);
  const recommended = read.recommended.filter(({ name, quote }, i, all) => loose(name) && said(name) && said(quote) && all.findIndex((one) => loose(one.name) === loose(name)) === i);
  const statements = read.statements.flatMap((one) => (one.value.trim() && said(one.quote) ? (judged(one, sent, listing, register) ?? []) : []));
  const { treatment, quote } = read.our_firm;
  // Without words of the answer that show it, what stays is what is certain: some statement about the firm, or nothing.
  const shown = treatment === "not_named" || said(quote);
  const isAbout = (one: Statement) => isOpen(one) || (one.verdict !== null && one.verdict !== "collision");
  return { refused: read.refused, recommended, treatment: shown ? treatment : statements.some(isAbout) ? "described" : "not_named", quote: shown && treatment !== "not_named" ? quote : null, statements };
}

/** A reading of an answer that does not speak of the firm: whom it recommends, and amounts that are nobody's facts here. */
export const checkedSlim = ({ amounts, ...read }: SlimByModel, text: string): CheckedReading =>
  checked({ ...read, our_firm: { treatment: "not_named", quote: "" }, statements: amounts.map((one) => ({ ...one, type: "price", register: null, verdict: "correct" })) }, text, [], null);

/** Whether the rest of the register has to be asked about a statement. */
export const isOpen = ({ unchecked }: Statement) => unchecked === "not_confirmed";
/** The open statements with what the whole register says of them. One without a clear word stays without a verdict. */
export function confirmed(read: CheckedReading, said: ConfirmedByModel, register: RegisterRow[]): CheckedReading {
  const open = read.statements.filter(isOpen);
  const statements = read.statements.map((one) => {
    const given = isOpen(one) && said.statements.find(({ number }) => number === open.indexOf(one) + 1);
    if (!given || (given.verdict !== "invented" && !register[(given.register ?? 0) - 1])) return one;
    return judged({ ...one, price_of: one.priceOf, register: given.register, verdict: given.verdict }, register, null, register) ?? one;
  });
  return { ...read, statements };
}

type Said = ReadByModel["statements"][number];
/** One statement with its verdict. Null: it says nothing that we know better. */
function judged({ type, quote, value: short, price_of, register: number, verdict: proposed }: Said, sent: RegisterRow[], listing: Listing, register: RegisterRow[]): Statement | null {
  // A number that the words do not hold is the model's own: the words speak for themselves then.
  const inQuote = numbersIn(quote);
  const value = numbersIn(short).every((one) => inQuote.includes(one)) ? short : quote.slice(0, 200);
  const row = (number && sent[number - 1]) || null;
  const priceOf = type === "price" ? (price_of ?? "firm") : null;
  const about = { type, quote, value, priceOf };
  if (priceOf && priceOf !== "firm") return { ...about, factId: null, verdict: null, unchecked: "not_ours" };
  if (proposed === "collision") return { ...about, factId: null, verdict: proposed, unchecked: null };
  if (type === "rating" || type === "reviews") {
    const verdict = nextToListing(type, value, listing);
    return { ...about, factId: null, verdict, unchecked: verdict ? null : "no_listing" };
  }
  // "It does not say" is worth nothing when we do not know it either.
  if (proposed === "incomplete" && !row) return null;
  const given: Statement = !row || proposed === "invented" ? { ...about, factId: row?.id ?? null, verdict: "invented", unchecked: null } : { ...about, factId: row.id, ...against(about, row, proposed, register) };
  if (given.verdict !== "invented" && given.verdict !== "stale") return given;
  // The model may have missed the row, or was never shown it.
  const same = register.filter((one) => saysSame(about, one, register));
  const right = same.find(({ holds }) => holds) ?? same[0];
  if (right) return { ...about, factId: right.id, ...against(about, right, "correct", register) };
  return sent.length < register.length ? { ...about, factId: null, verdict: null, unchecked: "not_confirmed" } : given;
}

type About = Pick<Statement, "type" | "quote" | "value">;
/** What becomes of a proposed verdict next to the row it speaks of. */
function against({ type, quote, value }: About, row: RegisterRow, proposed: Verdict, register: RegisterRow[]): Pick<Statement, "verdict" | "unchecked"> {
  // The register may be the old one of the two: its sentence is not on the page any more, or the page did not open.
  if (!row.holds) return { verdict: null, unchecked: "page_changed" };
  // The same amount for another service is not a right answer.
  if (type === "price" && row.subject && !tells(quote, row, register)) return { verdict: null, unchecked: "other_service" };
  const known = new Set(numbersIn(`${row.value} ${row.subject ?? ""}`));
  const numbers = numbersIn(value);
  // Every number of a price has to be ours. Elsewhere an answer adds numbers of its own, such as a postcode beside a street
  // or a second time beside the first: only when none is ours, and we have one, does it say something else.
  const isOther = type === "price" ? !numbers.every((one) => known.has(one)) : numbers.length > 0 && known.size > 0 && !numbers.some((one) => known.has(one));
  // One price in two spellings is one price, whatever the model made of it.
  const isEqual = type === "price" && onePrice(value, row.value, quote);
  return { verdict: proposed === "correct" && isOther ? "stale" : proposed === "stale" && isEqual ? "correct" : proposed, unchecked: null };
}

const NAMES = ["name", "person", "client"];
/** Kinds whose figures mean nothing without what they are about: "12 months" may be a warranty or a lease. */
const FIGURES = ["number", "timeline", "hours"];
/** Whether code alone can tell that a row says what the answer says. An equal number is not enough; what stays unclear is for the model to compare. */
function saysSame({ type, quote, value }: About, row: RegisterRow, register: RegisterRow[]) {
  if (row.type !== type) return false;
  if (type === "price") return !!row.subject && onePrice(value, row.value, quote) && tells(quote, row, register);
  // A name with a year or a number is more than the name.
  if (NAMES.includes(type)) return mentions(value, row.value) && numbersIn(value).every((one) => numbersIn(row.value).includes(one));
  const isEqual = loose(value) !== "" && loose(value) === loose(row.value);
  if (!FIGURES.includes(type)) return isEqual;
  if (!row.subject) return isEqual && /\p{L}/u.test(value);
  const unit = measuresIn(value).at(-1);
  const isSameAmount = !!unit && unit === measuresIn(row.value).at(-1) && numbersIn(value).join() === numbersIn(row.value).join();
  return (isEqual || isSameAmount) && wordsIn(row.subject).every((word) => has(quote, word));
}

const wordsIn = (subject: string) => subject.match(/[\p{L}\p{N}]+/gu) ?? [subject];
// The "5" of "5 pages" is not in "5 000 zł".
const has = (text: string, word: string) => (/^\d+$/.test(word) ? numbersIn(text).includes(numbersIn(word)[0]) : mentions(text, word));
/**
 * Whether the words name the service of this row and no other one with a price. Every word and number that tells it from the
 * others has to stand there: "package" alone says nothing about which of the packages is meant.
 */
function tells(quote: string, row: RegisterRow, register: RegisterRow[]) {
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
