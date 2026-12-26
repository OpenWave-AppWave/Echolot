import { onePrice } from "@/lib/terms";
import { loose, numbersIn, plain, wordCount, wordsOf } from "@/lib/text";
import type { PriceOwner, Recommended, StatementType, Treatment, Verdict } from "@/platform/db/answer-kinds";
import { mentions, mentionsIn } from "./detect";
import type { ConfirmedByModel, ReadByModel, RegisterRow, SlimByModel } from "./prompt";
import { measuresIn, MOST_ROWS } from "./rows";

export type Listing = { rating: number | null; votes: number | null } | null;
/** Only a part of the register was asked, and it does not bear the statement out. */
export const NOT_CONFIRMED = "not_confirmed";
export type Unchecked = "not_ours" | "no_listing" | "page_changed" | "other_service" | typeof NOT_CONFIRMED;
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
  const known = knownOf(register);
  const recommended = read.recommended.filter(({ name, quote }, i, all) => loose(name) && said(name) && said(quote) && all.findIndex((one) => loose(one.name) === loose(name)) === i);
  const statements = read.statements.flatMap((one) => (one.value.trim() && said(one.quote) ? (judged(one, sent, listing, known) ?? []) : []));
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
export const isOpen = ({ unchecked }: { unchecked: string | null }) => unchecked === NOT_CONFIRMED;
/** The open statements with what the whole register says of them. One without a clear word stays without a verdict. */
export function confirmed(read: CheckedReading, said: ConfirmedByModel, register: RegisterRow[]): CheckedReading {
  const open = read.statements.filter(isOpen);
  const known = knownOf(register);
  const statements = read.statements.map((one) => {
    const given = isOpen(one) && said.statements.find(({ number }) => number === open.indexOf(one) + 1);
    if (!given || (given.verdict !== "invented" && !register[(given.register ?? 0) - 1])) return one;
    return judged({ ...one, price_of: one.priceOf, register: given.register, verdict: given.verdict }, register, null, known) ?? one;
  });
  return { ...read, statements };
}

type Said = ReadByModel["statements"][number];
/** One statement with its verdict. Null: it says nothing that we know better. */
function judged({ type, quote, value: short, price_of, register: number, verdict: proposed }: Said, sent: RegisterRow[], listing: Listing, known: KnownRegister): Statement | null {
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
  const given: Statement = !row || proposed === "invented" ? { ...about, factId: row?.id ?? null, verdict: "invented", unchecked: null } : { ...about, factId: row.id, ...against(about, row, proposed, known) };
  if (given.verdict !== "invented" && given.verdict !== "stale") return given;
  // The model may have missed the row, or was never shown it.
  const same = sameRows(about, known);
  // A row that is not on the page any more says that the firm once wrote it. That refutes "invented", and never "stale".
  const right = same.find(({ holds }) => holds) ?? (given.verdict === "invented" ? same[0] : undefined);
  if (right) return { ...about, factId: right.id, ...against(about, right, "correct", known) };
  return sent.length < known.rows.length ? { ...about, factId: null, verdict: null, unchecked: NOT_CONFIRMED } : given;
}

type About = Pick<Statement, "type" | "quote" | "value">;
/** What becomes of a proposed verdict next to the row it speaks of. */
function against({ type, quote, value }: About, row: RegisterRow, proposed: Verdict, known: KnownRegister): Pick<Statement, "verdict" | "unchecked"> {
  // The register may be the old one of the two: its sentence is not on the page any more, or the page did not open.
  if (!row.holds) return { verdict: null, unchecked: "page_changed" };
  // The same amount for another service is not a right answer.
  if (type === "price" && row.subject && !known.of(type).tells(quote, row.subject)) return { verdict: null, unchecked: "other_service" };
  const ours = new Set(numbersIn(`${row.value} ${row.subject ?? ""}`));
  const numbers = numbersIn(value);
  // Every number of a price has to be ours. Elsewhere an answer adds numbers of its own, such as a postcode beside a street
  // or a second time beside the first: only when none is ours, and we have one, does it say something else.
  const isOther = type === "price" ? !numbers.every((one) => ours.has(one)) : numbers.length > 0 && ours.size > 0 && !numbers.some((one) => ours.has(one));
  // One price in two spellings is one price, whatever the model made of it.
  const isEqual = type === "price" && onePrice(value, row.value, quote);
  return { verdict: proposed === "correct" && isOther ? "stale" : proposed === "stale" && isEqual ? "correct" : proposed, unchecked: null };
}

const NAMES = ["name", "person", "client"];
/** Kinds whose figures mean nothing without what they are about: "12 months" may be a warranty or a lease. */
const FIGURES = ["number", "timeline", "hours"];
/** The rows of which code alone can tell that they say what the answer says. An equal number is not enough; what stays unclear is for the model to compare. */
function sameRows(about: About, { rows, of }: KnownRegister): RegisterRow[] {
  const { type, quote, value } = about;
  const [inQuote, inValue] = [hasIn(quote), hasIn(value)];
  // The same words about something else, such as another person's role, are not the same.
  const isAbout = ({ subject }: RegisterRow) => (!subject || wordsIn(subject).every(inQuote)) && of(type).isOnly(quote, subject);
  if (type !== "price") return rows.filter((row) => row.type === type && saysSame(about, row, inValue) && isAbout(row));
  const equal = rows.filter((row) => row.type === "price" && row.subject && onePrice(value, row.value, quote));
  // shortcut: among more services at one price code does not look for the one that is meant, the model does; needs an index of services by word.
  return equal.length > MOST_ROWS ? [] : equal.filter(isAbout);
}
function saysSame({ type, value }: About, row: RegisterRow, inValue: (word: string) => boolean) {
  // A name with a year, a number or any other word is more than the name.
  if (NAMES.includes(type)) return wordCount(value) <= wordCount(row.value) && wordsIn(row.value).every(inValue) && mentions(value, row.value) && numbersIn(value).every((one) => numbersIn(row.value).includes(one));
  const isEqual = loose(value) !== "" && loose(value) === loose(row.value);
  if (!FIGURES.includes(type)) return isEqual;
  if (!row.subject) return isEqual && /\p{L}/u.test(value);
  const unit = measuresIn(value).at(-1);
  return isEqual || (!!unit && unit === measuresIn(row.value).at(-1) && numbersIn(value).join() === numbersIn(row.value).join());
}

const wordsIn = (subject: string) => subject.match(/[\p{L}\p{N}]+/gu) ?? [subject];
/** Which words stand in a text, prepared once. The "5" of "5 pages" is not in "5 000 zł". */
function hasIn(text: string): (word: string) => boolean {
  const [numbers, letters, says] = [numbersIn(text), plain(text), mentionsIn(text)];
  // A form of a word changes at most its last two letters, and none of a word with a figure. Without the others the slow search for its forms is left out.
  const mayHave = (word: string) => letters.includes(/\p{N}/u.test(word) ? word : word.slice(0, Math.max(2, word.length - 2)));
  return (word) => (/^\d+$/.test(word) ? numbers.includes(numbersIn(word)[0]) : mayHave(plain(word)) && says(word));
}

type KnownRegister = ReturnType<typeof knownOf>;
/** The register with what the statements of one answer are compared with, worked out once for all of them. */
function knownOf(rows: RegisterRow[]) {
  const kinds = new Map<string, ReturnType<typeof subjectsOf>>();
  /** What the rows of one type are about. */
  const of = (type: string) => {
    const ready = kinds.get(type) ?? subjectsOf([...new Set(rows.flatMap((row) => (row.type === type && row.subject ? [row.subject] : [])))]);
    kinds.set(type, ready);
    return ready;
  };
  return { rows, of };
}

/** Tells the subjects of one type apart by their words: services with a price, roles of people, what hours or a number are of. */
function subjectsOf(names: string[]) {
  const subjects = names.map((subject) => ({ name: loose(subject), words: wordsIn(subject), has: hasIn(subject) }));
  const words = [...new Set(subjects.flatMap((one) => one.words))];
  const quotes = new Map<string, { has: (word: string) => boolean; named: string[]; /** Subjects that stand there whole. */ whole: string[] }>();
  function look(quote: string) {
    let said = quotes.get(quote);
    if (!said) {
      const has = hasIn(quote);
      const named = words.filter(has);
      const inQuote = new Set(named);
      quotes.set(quote, (said = { has, named, whole: subjects.filter((one) => one.words.every((word) => inQuote.has(word))).map(({ name }) => name) }));
    }
    return said;
  }
  /**
   * Whether the words name this subject and no other one of its type. Every word and number that tells it from the others
   * has to stand there: "package" alone says nothing about which of the packages is meant.
   */
  function tells(quote: string, ours: string) {
    const said = look(quote);
    const [name, all, inOurs] = [loose(ours), wordsIn(ours), hasIn(ours)];
    // For another subject any word is enough: answers shorten names.
    if (!said.named.every(inOurs)) return false;
    // shortcut: a subject the register does not have is not noticed, when its name shares the telling word; needs the full list of subjects.
    const own = all.filter((word) => !subjects.some((other) => other.name !== name && other.has(word)));
    return (own.length ? own : all).every(said.has);
  }
  /**
   * Whether code may settle what the words say of this subject. Not when they name another one too, also one whose name is a
   * part of ours: who has which role, or which number belongs to what, is for the model to read.
   */
  const isOnly = (quote: string, ours: string | null) => (ours ? tells(quote, ours) && look(quote).whole.every((name) => name === loose(ours)) : !look(quote).named.length);
  return { tells, isOnly };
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
