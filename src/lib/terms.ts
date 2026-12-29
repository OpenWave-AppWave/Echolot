import { evened, inFull, numbersIn } from "./text";

// What a price, a time and opening hours say, in a form that can be compared. Anything not understood is null, never a guess.

const CURRENCIES: [string, RegExp][] = [["PLN", /zł|\bpln\b/i], ["EUR", /€|\beur(?:o|os)?\b/i], ["USD", /\$|\busd\b/i], ["GBP", /£|\bgbp\b/i], ["CZK", /kč|\bczk\b/i], ["CHF", /\bchf\b/i]];
const PERIODS: [string, RegExp][] = [["hour", /\/ ?(?:h|godz)|za godz|per hour|hourly|pro stunde/i], ["day", /\/ ?dzień|za dzień|per day|dziennie/i], ["month", /\/ ?(?:mies|m-c|mo\b|month)|miesięcznie|per month|monthly|monatlich/i], ["year", /\/ ?(?:rok|year)|rocznie|per year|yearly/i], ["area", /\/ ?m2|za m2|per m2/i], ["piece", /\/ ?(?:szt|km|os)|za sztukę|each\b/i]];
const named = (list: [string, RegExp][], text: string) => list.find(([, sign]) => sign.test(text))?.[0] ?? null;
const CURRENCY = "zł|pln|eur|usd|gbp|kč|czk|chf";
export const namesMoney = (text: string) => named(CURRENCIES, text) !== null;

/** From and to; one that is not said is null, and the two are equal for a figure that is exact. */
export type Span = { low: number | null; high: number | null };
/** "About 200" can be held against nothing. */
const ABOUT = "(?<!\\p{L})(?:około|ok\\.|ca\\.?|about|around|approx\\p{L}*|circa|etwa)(?!\\p{L})|~";
const VAGUE = new RegExp(`${ABOUT}|(?<!\\p{L})(?:kilka|kilkanaście|several|few)(?!\\p{L})`, "iu");
const FROM = /(?<!\p{L})(?:od|from|ab|starting|ponad|powyżej|over|more than|min\.|minimum)(?!\p{L})|\d\+/iu;
const TO = /(?<!\p{L})(?:do|up to|bis|max|poniżej|under|less than)(?!\p{L})/iu;
function spanOf(text: string, numbers: number[]): Span {
  if (numbers.length > 1) return { low: Math.min(...numbers), high: Math.max(...numbers) };
  const [from, to] = [FROM.test(text), TO.test(text)];
  return { low: to && !from ? null : numbers[0], high: from ? null : numbers[0] };
}

/** `same`: they say one thing. `differs`: both cannot hold. `open`: they may both hold, such as "from 200" and "300". */
export function compared(a: Span, b: Span, equal = (x: number, y: number) => x === y): "same" | "differs" | "open" {
  const at = (key: keyof Span) => (a[key] === null || b[key] === null ? null : equal(a[key], b[key]));
  const [low, high] = [at("low"), at("high")];
  if (low !== false && high !== false && (low || high)) return "same";
  const form = ({ low: from, high: to }: Span) => (from === null ? "to" : to === null ? "from" : from === to ? "exact" : "range");
  if (form(a) === form(b)) return "differs";
  return Math.max(a.low ?? 0, b.low ?? 0) <= Math.min(a.high ?? Infinity, b.high ?? Infinity) ? "open" : "differs";
}

export type Price = Span & { amounts: string[]; currency: string | null; tax: "net" | "gross" | null; per: string | null };
const taxIn = (text: string): Price["tax"] => {
  const [net, gross] = [/\bnett?o\b|\bnet\b|\+ ?vat|excl/i.test(text), /\bbrutto\b|\bgross\b|z vat|incl/i.test(text)];
  return net === gross ? null : net ? "net" : "gross";
};
/** One price in two spellings. A currency only one of them names makes no difference; that they are net or for an hour does. */
export const isSamePrice = (a: Price, b: Price) => a.amounts.join() === b.amounts.join() && a.low === b.low && a.high === b.high && (a.currency === b.currency || !a.currency || !b.currency) && a.tax === b.tax && a.per === b.per;
/** Said "about" a figure, it is still that figure: nothing to call wrong. */
const plain = (text: string) => text.replace(new RegExp(ABOUT, "giu"), "");
const prices = new Map<string, Price | null>();
/** One answer asks about the same prices again and again, next to a register of thousands of rows. */
function priceOnce(value: string, quote = value) {
  const key = JSON.stringify([value, quote]);
  let price = prices.get(key);
  if (price === undefined) {
    // shortcut: all are dropped at once, keep the newest when one answer goes through more than fits.
    if (prices.size >= 10_000) prices.clear();
    prices.set(key, (price = priceIn(plain(value), plain(quote))));
  }
  return price;
}
/** Whether two written prices are one. `quote`: the sentence the first one was copied from. */
export function onePrice(a: string, b: string, quote = a) {
  const [one, other] = [priceOnce(a, quote), priceOnce(b)];
  return !!one && !!other && isSamePrice(one, other);
}
/** What the value itself says wins; the rest of its sentence speaks only where the value is silent. */
export function priceIn(value: string, quote = value): Price | null {
  const whole = evened(quote);
  const at = whole.toLowerCase().indexOf(evened(value).toLowerCase());
  // "from" may have stayed outside the value that was copied.
  const before = /(?:^|\s)((?:od|from|ab|do|up to|ponad|powyżej|over|około|ok\.|about) ?)$/i.exec(whole.slice(Math.max(0, at - 12), Math.max(0, at)))?.[1] ?? "";
  const own = inFull(before + evened(value));
  if (VAGUE.test(own) || /\d\s?(?:tys|k|mln|thousand|million)(?!\p{L})/iu.test(own) || (/netto|\bnet\b/i.test(own) && /brutto|\bgross\b/i.test(own))) return null;
  // Figures that are no amounts: "/ m2", "/ 2 osoby", "23% VAT", "60 min".
  const amounts = numbersIn(own.replace(new RegExp(`m2|\\d+(?:[.,]\\d+)?\\s?(?:min|h|godz)\\p{L}*|\\d+(?:[.,]\\d+)?\\s?%|(?:/|(?<!\\p{L})(?:za|per|for))\\s?\\d+\\s?(?!${CURRENCY})\\p{L}+`, "giu"), " "));
  if (!amounts.length) return null;
  return { amounts, ...spanOf(own, amounts.map(Number)), currency: named(CURRENCIES, own) ?? named(CURRENCIES, whole), tax: /netto|brutto|\bnet\b|gross|vat/i.test(own) ? taxIn(own) : taxIn(whole), per: named(PERIODS, own) ?? named(PERIODS, whole) };
}

const HOUR = 1 / 24;
const UNITS: [number, string][] = [
  [HOUR / 60, "min(?:ut\\p{L}*|s)?"],
  [HOUR, "h|godz\\p{L}*|hours?|stunden?"],
  // Five working days are a week.
  [1.4, "(?:dni|dzień|dnia|days?|tagen?)\\s(?:robocz\\p{L}*)|(?:working|business)\\sdays?|werktagen?"],
  [1, "dni|dzień|dnia|dob[ay]|dób|days?|tagen?|tage"],
  [7, "tydzień|tygodni\\p{L}*|weeks?|wochen?"],
  [30, "miesi\\p{L}*|months?|monaten?"],
  [365, "lat|lata|rok\\p{L}*|years?|jahren?"],
];
const ALONE = "(?:(?:w|we|za|do|od|ciągu|jeden|jedna|jedną|jedno|trwa|in|a|an|one|within|up to|from|bis|ab) )*";
/** "1 h 30 min" in hours. */
const HOURS_AND_MINUTES = /(?<!\d)(\d{1,3})\s?(?:h|godz\p{L}*\.?|hours?)\s?(?:i |and )?(\d{1,2})\s?(?:min\p{L}*\.?)?(?=$|[^\p{L}\d])/giu;
/** How long something takes, in days. Null for what is not understood: no unit, two units, a number in words. */
export function timeIn(value: string): (Span & { unit: number }) | null {
  const text = evened(value).replace(HOURS_AND_MINUTES, (_, hours: string, rest: string) => `${Number(hours) * 60 + Number(rest)} min`);
  if (VAGUE.test(text)) return null;
  for (const [unit, names] of UNITS) {
    const found = new RegExp(`(?<![\\p{L}\\d])(\\d+(?:[.,]\\d+)?)\\s?(?:(?:-|do|to|bis)\\s?(\\d+(?:[.,]\\d+)?)\\s?)?(?:${names})(?!\\p{L})`, "iu").exec(text);
    if (found) {
      const numbers = [found[1], found[2]].flatMap((one) => (one ? [Number(one.replace(",", "."))] : []));
      // Another figure beside it makes it something else, and "2011 roku" is a date.
      if (/\d/.test(text.replace(found[0], "")) || (unit === 365 && numbers.some((one) => one > 100))) return null;
      const { low, high } = spanOf(text, numbers);
      return { unit, low: low && low * unit, high: high && high * unit };
    }
    // "a week"; but "two weeks" is not one.
    if (new RegExp(`^${ALONE}(?:${names})\\.?$`, "iu").test(text)) {
      const { low, high } = spanOf(text, [unit]);
      return { unit, low, high };
    }
  }
  return null;
}
/** A year is no deadline: "since 2011", "30 years on the market". */
const SPAN = `\\d{1,3}(?:[.,]\\d)?\\s?(?:(?:-|do|to|bis)\\s?\\d{1,3}(?:[.,]\\d)?\\s?)?(?:${UNITS.slice(0, -1).map(([, names]) => names).join("|")})(?!\\p{L})`;
const DUE = "(?<!\\p{L})(?:termin\\p{L}*|realiz\\p{L}*|wykona\\p{L}*|dosta(?:w|rcz)\\p{L}*|wysył\\p{L}*|wyśle\\p{L}*|trwa(?:ją)?|zajmuj\\p{L}*|gotow\\p{L}*|deliver\\p{L}*|shipp?(?:ing|ed|s)?|dispatch\\p{L}*|deadlines?|turnaround|lead time|takes?|ready|complet\\p{L}*)(?!\\p{L})";
/** Nothing that ends a thought, and no other figure, stands between the two. */
const BESIDE = "[^\\d.,;!?|]{0,40}?";
const TERM = new RegExp(`${DUE}${BESIDE}(?<![\\p{L}\\d.,])(${SPAN})|(?<![\\p{L}\\d.,])(${SPAN})${BESIDE}${DUE}`, "giu");
/** The deadlines and times of delivery that a text promises, each once: "5 dni roboczych". A guarantee or a year is none. */
export const termsIn = (text: string) => [...new Set([...evened(text).matchAll(TERM)].map(([, after, before]) => (after ?? before).toLowerCase()))];

/** Two times in different units are equal when they are near: a month is 30 days or 4 weeks. */
export const timesCompared = (a: Span & { unit: number }, b: Span & { unit: number }) => compared(a, b, (x, y) => Math.abs(x - y) <= (a.unit === b.unit ? 1e-9 : 0.15 * Math.max(x, y)));

const DAYS = ["pn|pon|poniedzia\\p{L}*|mon(?:days?)?", "wt|wtor\\p{L}*|tue(?:s(?:days?)?)?", "śr|sr|środ\\p{L}*|wed(?:nesdays?)?", "czw|czwart\\p{L}*|thu(?:rs(?:days?)?)?", "pt|piąt\\p{L}*|fri(?:days?)?", "sob|sobot\\p{L}*|sat(?:urdays?)?", "nd|niedz\\p{L}*|sun(?:days?)?"];
const DAY = `(?<!\\p{L})(?:${DAYS.join("|")})(?!\\p{L})\\.?`;
const TIME = "\\d{1,2}(?:[:.]\\d{2})?\\s?(?:am|pm)?";
const TOKENS = new RegExp(`(?<from>${DAY})(?:\\s?(?:-|do|to)\\s?(?<to>${DAY}))?|(?<hours>${TIME}\\s?(?:-|do|to)\\s?${TIME}|zamknięte|nieczynne|closed)`, "giu");
const dayOf = (text: string) => DAYS.findIndex((names) => new RegExp(`^(?:${names})\\.?$`, "iu").test(text));
const minutes = (text: string) => {
  const [, hour, minute = "0", half = ""] = /^(\d{1,2})(?:[:.](\d{2}))?\s?(am|pm)?$/i.exec(text.trim())!;
  return (Number(hour) % (half ? 12 : 25)) * 60 + Number(minute) + (/pm/i.test(half) ? 720 : 0);
};
export const namesDay = (text: string) => new RegExp(DAY, "iu").test(evened(text));
/** The hours of each day, Monday 0; under "any" those that name no day. */
export function hoursIn(value: string): Map<number | "any", string> | null {
  let parts = [...evened(value).matchAll(TOKENS)].map(({ groups }) => {
    const { from, to, hours } = groups!;
    if (hours) return { hours: /^\d/.test(hours) ? hours.split(/\s?(?:-|do|to)\s?/i).map(minutes).join("-") : "closed" };
    const [first, last] = [dayOf(from), to ? dayOf(to) : dayOf(from)];
    return { days: Array.from({ length: ((last - first + 7) % 7) + 1 }, (_, i) => (first + i) % 7) };
  });
  // "9-17 pn-pt": the hours stand before their days. Where both orders meet, nobody can tell which belongs to which.
  if (parts[0]?.hours && parts.some(({ days }) => days)) {
    if (parts.at(-1)!.hours) return null;
    parts = parts.toReversed();
  }
  const found = new Map<number | "any", string>();
  let days: (number | "any")[] = [];
  let told = false;
  for (const part of parts) {
    if (part.days) {
      days = told ? part.days : [...days, ...part.days];
      told = false;
    } else {
      for (const day of days.length ? days : (["any"] as const)) found.set(day, [found.get(day), part.hours].filter(Boolean).join(", "));
      told = true;
    }
  }
  return found.size ? found : null;
}
