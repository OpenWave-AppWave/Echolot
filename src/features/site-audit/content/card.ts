import { createHash } from "node:crypto";
import { evened, wordsOf } from "@/lib/text";
import type { LanguageMark } from "./language";
import { READ_CRITERIA, READ_ELEMENTS, type ReadCard } from "./prompt";
import type { Faq } from "./walk";

// The card of one page: twelve criteria with 0, 1 or 2 points. The model proposes six of them with sentences; code checks
// every sentence, counts the other six and adds up. The sum is never stored.

export const CRITERIA = ["standalone", "answer_first", "units", "names", "customer_questions", "differentiator", "not_for", "no_praise", "person", "typography", "one_truth", "dates"] as const;
export type Criterion = (typeof CRITERIA)[number];
type Points = 0 | 1 | 2;
/** `why`: what stands behind points without a sentence, or why there are none. */
export type Judged = { key: Criterion; points: Points | null; good: string | null; bad: string | null; why: string | null; proposed: boolean; corrected?: true };
export type Correction = { criterion: Criterion; points: Points; by: string; at: string };

export const ELEMENTS = ["price", "faq", "process", "gets", "title", "description", "proof", "contact"] as const;
type ElementKey = (typeof ELEMENTS)[number];
export type PageElement = { key: ElementKey; state: "present" | "broken" | "missing" | null; quote: string | null };

/** What a page of a point may lack altogether: then there is no sentence to show. */
const MAY_LACK: readonly string[] = ["differentiator", "not_for"];

/** What the model proposed, once every sentence was looked for on the page. This is what is stored. */
export type CheckedCard = { goal: string; criteria: { key: (typeof READ_CRITERIA)[number]; points: Points | null; good: string | null; bad: string | null; /** No points because the text was cut. */ cut?: true }[]; elements: { key: (typeof READ_ELEMENTS)[number]; state: PageElement["state"]; quote: string | null }[]; /** Sentences that are not on the page. */ rejected: number; /** A mark of the text that was read. */ mark?: string };
/** `isCut`: the model did not see the whole page, so nothing can be said to be missing from it. */
export function checkedCard(read: ReadCard, text: string, isCut = false): CheckedCard {
  const isThere = wordsOf(text);
  let rejected = 0;
  const found = (quote: string) => {
    // Three words or fewer prove nothing: they stand on every page.
    if (!quote.trim() || (evened(quote).split(" ").length > 3 && isThere(quote))) return quote.trim() || null;
    rejected++;
    return null;
  };
  const criteria = READ_CRITERIA.map((key) => {
    const one = read.criteria.find((given) => given.key === key);
    if (!one) return { key, points: null, good: null, bad: null };
    const [good, bad] = [found(one.good), found(one.bad)];
    const lacks = one.points === 0 && MAY_LACK.includes(key) && !one.bad.trim();
    const holds = (one.points === 0 || good) && (one.points === 2 || bad || lacks);
    const lost = holds && isCut && one.points === 0 && !bad;
    return { key, points: holds && !lost ? (one.points as Points) : null, good, bad, ...(lost && { cut: true as const }) };
  });
  const elements = READ_ELEMENTS.map((key) => {
    const one = read.elements.find((given) => given.key === key);
    if (!one) return { key, state: null, quote: null };
    const quote = found(one.quote);
    return { key, state: (one.state === "missing" && !isCut) || (one.state !== "missing" && quote) ? one.state : null, quote: one.state === "missing" ? null : quote };
  });
  return { goal: read.goal.trim(), criteria, elements, rejected, mark: createHash("sha256").update(text).digest("base64url").slice(0, 12) };
}

/** What code knows of the page. Null is "not read" and makes no points. */
export type Counted = {
  faq: Faq[];
  /** Whether a question of the bank is answered on this page. */
  answersBank: boolean | null;
  praise: { word: string; sentence: string }[] | null;
  marks: LanguageMark[] | null;
  /** Prices held against each other: how many agree, how many a person must settle, and one that differs. */
  prices: { agree: number; unsure: number; differs: string | null } | null;
  /** Dates of the page (ISO) and the sentences that name a year. */
  dates: string[];
  years: { year: number; sentence: string }[];
};
const FIRST = /^(?:(?:od|do|około|ok\.|from|about|ab) )?(?:\d|tak\b|nie\b|yes\b|no\b|ja\b|nein\b)/i;
const YEAR = 365 * 24 * 3600 * 1000;

function counted(key: Criterion, of: Counted, at: Date): Omit<Judged, "key" | "proposed"> {
  const none = { points: null, good: null, bad: null, why: null };
  const grade = (bad: number, some: number): Points => (bad === 0 ? 2 : bad <= some ? 1 : 0);
  switch (key) {
    case "answer_first": {
      const answered = of.faq.filter(({ answer }) => answer);
      if (!answered.length) return { ...none, points: 0, why: "no_faq" };
      const [good, bad] = [answered.find(({ answer }) => FIRST.test(evened(answer))), answered.find(({ answer }) => !FIRST.test(evened(answer)))];
      const share = answered.filter(({ answer }) => FIRST.test(evened(answer))).length / answered.length;
      return { points: share >= 0.8 ? 2 : share > 0 ? 1 : 0, good: good?.answer.slice(0, 300) ?? null, bad: bad?.answer.slice(0, 300) ?? null, why: null };
    }
    case "customer_questions":
      if (!of.faq.length) return { ...none, points: 0, why: "no_faq" };
      return of.answersBank === null ? { ...none, why: "not_checked" } : { points: of.answersBank ? 2 : 1, good: of.faq[0].question, bad: null, why: of.answersBank ? null : "no_bank_question" };
    case "no_praise":
      return of.praise ? { points: grade(of.praise.length, 2), good: null, bad: of.praise[0]?.sentence ?? null, why: null } : { ...none, why: "language_unknown" };
    case "typography": {
      if (!of.marks) return { ...none, why: "language_unknown" };
      return { points: grade(of.marks.reduce((sum, { count }) => sum + count, 0), 3), good: null, bad: of.marks[0]?.examples[0] ?? null, why: null };
    }
    case "one_truth":
      if (!of.prices || !(of.prices.agree + of.prices.unsure || of.prices.differs)) return { ...none, why: "nothing_to_compare" };
      return { points: of.prices.differs ? 0 : of.prices.unsure ? 1 : 2, good: null, bad: of.prices.differs, why: null };
    case "dates": {
      const fresh = of.dates.map((one) => Date.parse(one)).some((one) => one <= at.getTime() && at.getTime() - one < YEAR);
      const named = of.years.find(({ year }) => year === at.getUTCFullYear());
      if (fresh || named) return { points: 2, good: named?.sentence ?? null, bad: null, why: named ? null : "dated" };
      return of.dates.length || of.years.length ? { points: 1, good: null, bad: of.years[0]?.sentence ?? null, why: "old_date" } : { ...none, points: 0, why: "no_date" };
    }
    default:
      return none;
  }
}

/** A person's points stand as long as the model shows the same sentences for them. */
export const stillHold = <One extends { criterion: string }>(corrections: One[], before: CheckedCard, now: CheckedCard): One[] => {
  const shown = (card: CheckedCard, key: string) => card.criteria.filter((one) => one.key === key).map(({ good, bad }) => JSON.stringify([good, bad]))[0];
  // Points about something the page lacks have no sentence to hold them: they stand while the text is the same.
  return corrections.filter(({ criterion }) => shown(before, criterion) === shown(now, criterion) && (shown(now, criterion) !== "[null,null]" || before.mark === now.mark));
};

export type Card = { criteria: Judged[]; points: number; /** Criteria with points. */ judged: number; /** The share of all 24 points it has at least and may have at most, in percent. */ atLeast: number; atMost: number };
export function cardOf(checked: CheckedCard | null, of: Counted, corrections: Correction[], at: Date): Card {
  const criteria = CRITERIA.map((key): Judged => {
    const read = checked?.criteria.find((one) => one.key === key);
    if (!(READ_CRITERIA as readonly string[]).includes(key)) return { key, proposed: false, ...counted(key, of, at) };
    const corrected = corrections.findLast(({ criterion }) => criterion === key);
    const own = { good: read?.good ?? null, bad: read?.bad ?? null };
    if (corrected) return { key, proposed: true, points: corrected.points, ...own, why: null, corrected: true };
    return { key, proposed: true, points: read?.points ?? null, ...own, why: !read ? "not_read" : read.cut ? "page_cut" : read.points === null ? "quote_not_found" : read.points === 0 && !own.bad ? "lacks_it" : null };
  });
  const judged = criteria.filter(({ points }) => points !== null);
  const points = judged.reduce((sum, one) => sum + one.points!, 0);
  const all = CRITERIA.length * 2;
  return { criteria, points, judged: judged.length, atLeast: Math.floor((points / all) * 100), atMost: Math.floor(((points + (CRITERIA.length - judged.length) * 2) / all) * 100) };
}
