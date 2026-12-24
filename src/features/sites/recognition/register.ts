import type { FactSource, FactType } from "@/platform/db/schema";
import { compared, hoursIn, namesDay, namesMoney, type Price, priceIn, timeIn, timesCompared } from "./terms";
import { evened, loose, numbersIn } from "./text";

/** A fact as the register is computed from it. */
export type RegisterFact = { id: string; type: FactType; subject: string | null; value: string; quote: string | null; source: FactSource; address: string | null; confirmedAt: Date | null };

export type Contradiction = { code: "price_differs" | "price_to_check" | "time_differs" | "hours_differ" | "name_differs" | "phone_differs"; subject: string | null; facts: RegisterFact[] };
const key = (text: string | null) => evened(text ?? "").toLowerCase();

const FILLERS = /(?<!\p{L})(?:kosztuje|kosztują|cena|ceny|to|od|do|za|już|tylko|costs?|price|is|are|from|up|only)(?!\p{L})/gu;
/** What stands between the thing and its price, such as "short" in "Haircut short 120": it names a variant of the offer. */
function variantOf({ subject, value, quote }: RegisterFact) {
  const [said, start] = [key(quote), key(quote).indexOf(key(subject))];
  const end = said.indexOf(key(value), start + key(subject).length);
  return start < 0 || end < 0 ? "" : said.slice(start + key(subject).length, end).replace(FILLERS, " ").replace(/[^\p{L}]+/gu, " ").trim();
}
const TERMS = ["currency", "tax", "per"] as const;
/** A price that does not say its terms has those of an equal one that does. */
function withTerms(prices: { one: RegisterFact; price: Price }[]) {
  return prices.map(({ one, price }) => {
    const terms = Object.fromEntries(TERMS.map((term) => {
      const said = new Set(prices.filter(({ price: other }) => other.low === price.low && other.high === price.high || compared(other, price) === "same").flatMap(({ price: other }) => other[term] ?? []));
      return [term, price[term] ?? (said.size === 1 ? [...said][0] : null)];
    }));
    return { one, price: { ...price, ...terms } as Price };
  });
}

/**
 * Where the website says two things about one. Only like is compared with like: a price without tax is not one with it, and one
 * package is not another. Where one side does not say its terms, a person has to look.
 */
export function contradictions(facts: RegisterFact[]): Contradiction[] {
  const found: Contradiction[] = [];
  const of = (type: FactType) => facts.filter((one) => one.type === type);
  /** Those of a list that cannot hold together with another one of it. */
  const against = <T,>(list: { one: RegisterFact; said: T }[], differs: (a: T, b: T) => boolean) => list.filter((a) => list.some((b) => a !== b && differs(a.said, b.said))).map(({ one }) => one);
  const understood = <T,>(list: RegisterFact[], read: (value: string) => T | null) => list.flatMap((one) => {
    const said = read(one.value);
    return said ? [{ one, said }] : [];
  });

  for (const [subject, list] of Map.groupBy(of("price").filter((one) => one.subject), (one) => key(one.subject))) {
    const prices = withTerms(list.flatMap((one) => {
      const price = priceIn(one.value, one.quote ?? undefined);
      return price ? [{ one, price }] : [];
    }));
    let verdict: "price_differs" | "price_to_check" | null = null;
    const involved = new Set<RegisterFact>();
    for (const [i, a] of prices.entries())
      for (const b of prices.slice(i + 1)) {
        const [x, y] = [a.price, b.price];
        const how = compared(x, y);
        const [here, there] = [variantOf(a.one), variantOf(b.one)];
        const samePage = a.one.address === b.one.address;
        // Two rows of one table are two variants of the offer, not two answers to one question.
        if (how === "same" || (samePage && ((a.one.quote && a.one.quote === b.one.quote) || (here && there && here !== there)))) continue;
        if (TERMS.some((term) => x[term] && y[term] && x[term] !== y[term])) continue;
        involved.add(a.one).add(b.one);
        if (how === "differs" && here === there && TERMS.every((term) => (x[term] === null) === (y[term] === null))) verdict = "price_differs";
        verdict ??= "price_to_check";
      }
    if (verdict) found.push({ code: verdict, subject: list[0].subject ?? subject, facts: [...involved] });
  }
  for (const list of Map.groupBy(of("timeline").filter((one) => one.subject), (one) => key(one.subject)).values()) {
    const sides = against(understood(list, timeIn), (a, b) => timesCompared(a, b) === "differs");
    if (sides.length) found.push({ code: "time_differs", subject: list[0].subject, facts: sides });
  }
  // The day may stand in the value or be what it is about.
  for (const list of Map.groupBy(of("hours"), (one) => (namesDay(one.subject ?? "") ? "" : key(one.subject))).values()) {
    const sides = against(list.flatMap((one) => {
      const said = hoursIn(namesDay(one.value) || !namesDay(one.subject ?? "") ? one.value : `${one.subject} ${one.value}`);
      return said ? [{ one, said }] : [];
    }), (a, b) => [...a].some(([day, hours]) => b.has(day) && b.get(day) !== hours));
    if (sides.length) found.push({ code: "hours_differ", subject: namesDay(list[0].subject ?? "") ? null : list[0].subject, facts: sides });
  }
  for (const same of Map.groupBy(of("name"), (one) => loose(one.value)).values()) {
    const values = [...new Map(same.map((one) => [evened(one.value), one])).values()];
    if (values.length > 1) found.push({ code: "name_differs", subject: null, facts: values });
  }
  return found;
}

/** Figures of the structured data that no sentence of the same page repeats: what a machine reads is not what a person sees. */
export function dataDiffers(data: Record<string, unknown>[], facts: RegisterFact[]): { code: "price_differs" | "phone_differs"; subject: string | null; said: string; fact: RegisterFact }[] {
  const found: ReturnType<typeof dataDiffers> = [];
  const text = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value) : null);
  for (const one of data) {
    const phone = text(one.telephone)?.replace(/\D/g, "").slice(-9);
    const phones = facts.filter(({ type }) => type === "phone");
    if (phone && phones.length && !phones.some(({ value }) => value.replace(/\D/g, "").slice(-9) === phone)) found.push({ code: "phone_differs", subject: null, said: text(one.telephone)!, fact: phones[0] });
    const name = text(one.name);
    const offers = [one, ...[one.offers].flat()].filter((offer): offer is Record<string, unknown> => typeof offer === "object" && offer !== null);
    for (const offer of offers) {
      // An offer of many has its lowest price.
      const [amount, currency] = [text(offer.price) ?? text(offer.lowPrice), text(offer.priceCurrency)];
      if (!name || !amount || !currency) continue;
      const prices = facts.filter(({ type, subject }) => type === "price" && key(subject) === key(name)).map((fact) => ({ fact, price: priceIn(fact.value, fact.quote ?? undefined) })).filter(({ price }) => price?.currency === currency.toUpperCase());
      // It holds the price with tax unless it says otherwise, so a price without tax cannot be held against it.
      if (offer.valueAddedTaxIncluded !== false && prices.some(({ price }) => price!.tax === "net")) continue;
      if (prices.length && !prices.some(({ price }) => price!.amounts.includes(numbersIn(amount)[0]))) found.push({ code: "price_differs", subject: name, said: `${amount} ${currency}`, fact: prices[0].fact });
    }
  }
  return [...new Map(found.map((one) => [JSON.stringify([one.code, one.subject, one.said]), one])).values()];
}

/**
 * The questions to the owner in the order of the source: name and face, services, prices, time, area, difference, refusals,
 * clients, education, contact, reviews, profiles; then the two the audit asks for, the course of the work and its terms.
 */
export const OWNER_QUESTIONS = [
  ["name", ["name", "person"]],
  ["services", ["service"]],
  ["prices", ["price"]],
  ["time", ["timeline"]],
  ["area", []],
  ["difference", ["differentiator"]],
  ["refusals", ["not_done"]],
  ["clients", ["client"]],
  ["education", ["education", "event"]],
  ["contact", ["phone", "email", "hours", "address"]],
  ["reviews", []],
  ["profiles", []],
  ["process", []],
  ["terms", []],
] as const satisfies [string, FactType[]][];
const SHOWN = 6;
export type OwnerQuestion = {
  key: (typeof OWNER_QUESTIONS)[number][0];
  /** `answered`: the site says it, so it is only to be confirmed. */
  state: "answered" | "not_found" | "not_checked" | "ask";
  values: string[];
  /** How many more the site says than are listed. */
  more: number;
  /** For a question about several things: those the site does not say. */
  missing: FactType[];
};

/** What to ask the owner, and what the site already says about it. "Not found" is said only when every page was read. */
export function ownerQuestions(facts: Pick<RegisterFact, "type" | "subject" | "value">[], wholeSiteRead: boolean): OwnerQuestion[] {
  // A sentence with a number that only code has noted still says a price or a time.
  const kindOf = ({ type, value }: (typeof facts)[number]) => (type !== "number" ? type : namesMoney(value) ? "price" : timeIn(value) ? "timeline" : type);
  return OWNER_QUESTIONS.map(([question, types]) => {
    const asked = types as readonly FactType[];
    const said = facts.filter((one) => asked.includes(kindOf(one)));
    const values = [...new Set(said.map(({ subject, value }) => (subject && subject !== value ? `${subject}: ${value}` : value)))];
    const missing = question === "contact" && said.length ? asked.filter((type) => !said.some((one) => one.type === type)) : [];
    return { key: question, state: !asked.length ? "ask" : said.length ? "answered" : wholeSiteRead ? "not_found" : "not_checked", values: values.slice(0, SHOWN), more: Math.max(0, values.length - SHOWN), missing };
  });
}
