import { compared, type Price, priceIn, type Span } from "@/lib/terms";
import { evened, inFull, numbersIn, sentencesOf, stands } from "@/lib/text";
import type { Block } from "./walk";

// One version of the truth: the prices of the structured data and of the files for machines against the prices people read.

export type PagePrice = Price & { sentence: string; heading: string | null };
/** A price as the structured data give it. */
export type Offer = Span & { name: string | null; currency: string | null; tax: Price["tax"]; per: string | null; said: string };

const NUMBER = "\\d{1,3}(?:[ .,]\\d{3}){1,4}(?!\\d)(?:[.,]\\d{2}(?!\\d))?|\\d{1,12}(?:[.,]\\d{1,2})?(?!\\d)";
const UNIT = "zł|pln|eur|euro|usd|gbp|kč|czk|chf|€|\\$|£";
const BEFORE = "(?:(?<!\\p{L})(?:od|from|ab|do|up to|bis|ponad|powyżej|over|około|ok\\.|ca\\.?|about) ?)?";
const AFTER = "(?: ?(?:netto|brutto|net|gross|\\+ ?vat))?(?: ?/ ?\\p{L}+\\d?)?";
/** One amount or one range, with the words that belong to it. */
const MONEY = new RegExp(`${BEFORE}(?<![\\d.,])(?:(?:${NUMBER})(?: ?(?:${UNIT}))?(?: ?- ?| do | to | bis ))?(?:${NUMBER}) ?(?:${UNIT})(?!\\p{L})${AFTER}|${BEFORE}[$€£] ?(?:${NUMBER})(?: ?- ?[$€£]? ?(?:${NUMBER}))?${AFTER}`, "giu");

/** An amount of money as it is written, also "about 200 zł" and "PLN 200", which are no exact price. */
const MONEY_SAID = /(?<![\d.,])\d[\d \u00a0\u202f.,]{0,15} ?(?:zł|PLN|EUR|€|USD|GBP)(?!\p{L})|(?<!\p{L})(?:PLN|EUR|USD|GBP) ?\d|[€$£] ?\d/u;
export const saysMoney = (text: string) => MONEY_SAID.test(inFull(evened(text)));
/** Every number of the sentences that speak of money. */
export const amountsSaid = (text: string) => new Set(sentencesOf(text).filter(saysMoney).flatMap(numbersIn));

// A stranger wrote the text: what one amount is read from, and how many are read, are bounded.
const AROUND = 500;
const MOST = 500;
const LONGEST_FILE = 300_000;

/** Every price of a sentence by itself: "przegląd 150 zł, naprawa 200-300 zł" holds two, not one range. */
export function pricesIn(sentence: string): Price[] {
  const whole = inFull(evened(sentence));
  const found: Price[] = [];
  for (const match of whole.matchAll(MONEY)) {
    const near = whole.length > 2 * AROUND ? whole.slice(Math.max(0, match.index - AROUND), match.index + match[0].length + AROUND) : whole;
    const price = priceIn(match[0], near);
    if (price && found.push(price) === MOST) break;
  }
  return found;
}

/** The prices of a page with the sentence and the heading each stands under. */
export function pagePrices(blocks: Block[]): PagePrice[] {
  let heading: string | null = null;
  return blocks.flatMap(({ kind, text }) => {
    if (kind === "heading") heading = text.slice(0, 300);
    return sentencesOf(text).flatMap((sentence) => pricesIn(sentence).map((price) => ({ ...price, sentence: sentence.slice(0, 500), heading })));
  }).slice(0, MOST);
}

const isUnder = (name: string, { heading }: PagePrice) => !!heading && (stands(name, heading) || stands(heading, name));
/** A price that says it is net, or for an hour, is not held against one that does not say it. */
const canCompare = (offer: Offer, page: PagePrice) => (offer.per ?? null) === (page.per ?? null) && (page.tax ?? "gross") === (offer.tax ?? "gross");
const isSameBound = (one: number | null, other: number | null) => one !== null && one === other;

type PriceVerdict = { state: "agree" | "open" } | { state: "differs" | "maybe"; page: PagePrice } | { state: "absent" };
/**
 * What the page says of one price of the structured data. `differs` needs the name of the service beside the other price;
 * without a name nobody can tell which price it should be. `absent`: the page has no price in that currency.
 */
export function heldAgainst(offer: Offer, prices: PagePrice[]): PriceVerdict {
  // Without a currency there is nothing to compare; that the currency is missing is said elsewhere.
  if (!offer.currency) return { state: "open" };
  const same = prices.filter(({ currency }) => currency === offer.currency);
  if (!same.length) return { state: "absent" };
  // A sentence or a row that names the service says more than the heading it stands under.
  const inSentence = offer.name ? same.filter((price) => stands(offer.name!, price.sentence)) : [];
  const named = inSentence.length || !offer.name ? inSentence : same.filter((price) => isUnder(offer.name!, price));
  if (named.length) {
    const comparable = named.filter((price) => canCompare(offer, price));
    const other = comparable.find((price) => compared(offer, price) === "differs");
    return other && comparable.every((price) => compared(offer, price) === "differs") ? { state: "differs", page: other } : { state: comparable.some((price) => compared(offer, price) === "same") ? "agree" : "open" };
  }
  // Net and gross differ by the tax alone, and different periods by their length.
  const comparable = same.filter((price) => canCompare(offer, price));
  if (comparable.some((price) => compared(offer, price) === "same" || isSameBound(price.low, offer.low) || isSameBound(price.high, offer.high))) return { state: "agree" };
  return comparable.length ? { state: "maybe", page: comparable[0] } : { state: "open" };
}

/** Prices of a file for machines that its page does not have, each amount once. */
/** `said`: the amounts the pages name in any way, which a file may repeat. */
export function notOnPage(file: string, page: PagePrice[], said = new Set<string>()): { amount: string; currency: string; sentence: string }[] {
  const there = new Set(page.flatMap(({ amounts, currency }) => amounts.map((amount) => `${amount} ${currency}`)));
  const found = new Map<string, { amount: string; currency: string; sentence: string }>();
  for (const sentence of sentencesOf(file.slice(0, LONGEST_FILE)))
    for (const { amounts, currency } of pricesIn(sentence))
      for (const amount of amounts) {
        const key = `${amount} ${currency}`;
        if (currency && !there.has(key) && !said.has(amount) && !found.has(key) && found.size < 50) found.set(key, { amount, currency, sentence: sentence.slice(0, 500) });
      }
  return [...found.values()];
}

/** A number of schema.org, which may stand as text: "200.00", "1 200,00". */
export const numberOf = (value: unknown): number | null => {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const [only, ...more] = typeof value === "string" ? numbersIn(value.slice(0, 50)) : [];
  return only !== undefined && !more.length ? Number(only) : null;
};
