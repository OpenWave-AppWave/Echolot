import type { FactSource, FactType } from "@/platform/db/schema";
import { compared, hoursIn, namesDay, namesMoney, type Price, priceIn, timeIn, timesCompared } from "@/lib/terms";
import { evened, loose, numbersIn } from "@/lib/text";

/** A fact as the register is computed from it. */
export type RegisterFact = { id: string; type: FactType; subject: string | null; value: string; quote: string | null; source: FactSource; address: string | null; confirmedAt: Date | null };

export type Contradiction = { code: "price_differs" | "price_to_check" | "time_differs" | "hours_differ" | "name_differs" | "phone_differs"; subject: string | null; facts: RegisterFact[] };
const key = (text: string | null) => evened(text ?? "").toLowerCase();

const FILLERS = /(?<!\p{L})(?:kosztuje|kosztują|cena|ceny|trwa|trwają|zajmuje|to|od|do|w|za|już|tylko|costs?|price|takes?|is|are|from|up|in|only)(?!\p{L})/gu;
/** The words around the thing in its sentence, before its value: "short" in "Haircut short 120" or "Men's" in "Men's haircut 80". Null when the sentence does not name the thing. */
function variantOf({ subject, value, quote }: RegisterFact) {
  const said = key(quote);
  const thing = key(subject);
  const start = said.indexOf(thing);
  const end = said.indexOf(key(value), start < 0 ? 0 : start + thing.length);
  if (end < 0) return null;
  const words = (start < 0 ? said.slice(0, end) : `${said.slice(0, start)} ${said.slice(start + thing.length, end)}`).replace(FILLERS, " ").replace(/[^\p{L}]+/gu, " ").trim();
  return start < 0 && !words ? null : words;
}
/** `apart`: one page lists them side by side, as two rows of a table, so they do not answer one question. `sure`: nothing says they speak of two variants. */
function sameThing({ one: a, variant: here }: Told, { one: b, variant: there }: Told) {
  return { apart: a.address === b.address && ((a.quote !== null && a.quote === b.quote) || Boolean(here && there && here !== there)), sure: here !== null && here === there };
}
type Told = { one: RegisterFact; variant: string | null };
const TERMS = ["currency", "tax", "per"] as const;
/** A price that does not say its terms has those of an equal one that does. */
function withTerms<T extends { price: Price }>(prices: T[]): T[] {
  return prices.map((one) => {
    const { price } = one;
    const terms = Object.fromEntries(TERMS.map((term) => {
      const said = new Set(prices.filter(({ price: other }) => other.low === price.low && other.high === price.high || compared(other, price) === "same").flatMap(({ price: other }) => other[term] ?? []));
      return [term, price[term] ?? (said.size === 1 ? [...said][0] : null)];
    }));
    return { ...one, price: { ...price, ...terms } as Price };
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
  const against = <T extends { one: RegisterFact }>(list: T[], differs: (a: T, b: T) => boolean) => list.filter((a) => list.some((b) => a !== b && differs(a, b))).map(({ one }) => one);
  for (const [subject, list] of Map.groupBy(of("price").filter((one) => one.subject), (one) => key(one.subject))) {
    const prices = withTerms(list.flatMap((one) => {
      const price = priceIn(one.value, one.quote ?? undefined);
      return price ? [{ one, price, variant: variantOf(one) }] : [];
    }));
    let verdict: "price_differs" | "price_to_check" | null = null;
    const involved = new Set<RegisterFact>();
    for (const [i, a] of prices.entries())
      for (const b of prices.slice(i + 1)) {
        const [x, y] = [a.price, b.price];
        const how = compared(x, y);
        const { apart, sure } = sameThing(a, b);
        if (how === "same" || apart) continue;
        if (TERMS.some((term) => x[term] && y[term] && x[term] !== y[term])) continue;
        involved.add(a.one).add(b.one);
        if (how === "differs" && sure && TERMS.every((term) => (x[term] === null) === (y[term] === null))) verdict = "price_differs";
        verdict ??= "price_to_check";
      }
    if (verdict) found.push({ code: verdict, subject: list[0].subject ?? subject, facts: [...involved] });
  }
  for (const list of Map.groupBy(of("timeline").filter((one) => one.subject), (one) => key(one.subject)).values()) {
    const sides = against(list.flatMap((one) => {
      const time = timeIn(one.value);
      return time ? [{ one, time, variant: variantOf(one) }] : [];
    }), (a, b) => timesCompared(a.time, b.time) === "differs" && sameThing(a, b).sure && !sameThing(a, b).apart);
    if (sides.length) found.push({ code: "time_differs", subject: list[0].subject, facts: sides });
  }
  // The day may stand in the value or be what it is about.
  for (const list of Map.groupBy(of("hours"), (one) => (namesDay(one.subject ?? "") ? "" : key(one.subject))).values()) {
    const sides = against(list.flatMap((one) => {
      const said = hoursIn(namesDay(one.value) || !namesDay(one.subject ?? "") ? one.value : `${one.subject} ${one.value}`);
      return said ? [{ one, said }] : [];
    }), (a, b) => [...a.said].some(([day, hours]) => b.said.has(day) && b.said.get(day) !== hours));
    if (sides.length) found.push({ code: "hours_differ", subject: namesDay(list[0].subject ?? "") ? null : list[0].subject, facts: sides });
  }
  for (const same of Map.groupBy(of("name"), (one) => loose(one.value)).values()) {
    const values = [...new Map(same.map((one) => [evened(one.value), one])).values()];
    if (values.length > 1) found.push({ code: "name_differs", subject: null, facts: values });
  }
  return found;
}

/** More than any page of a firm offers. */
const MOST_OFFERS = 5000;
/** Figures of the structured data that no sentence of the same page repeats: what a machine reads is not what a person sees. */
export function dataDiffers(data: Record<string, unknown>[], facts: RegisterFact[]): { code: "price_differs" | "phone_differs"; subject: string | null; said: string; fact: RegisterFact }[] {
  const found: ReturnType<typeof dataDiffers> = [];
  // Longer ones are no phone, name or price.
  const text = (value: unknown) => ((typeof value === "string" && value.length <= 500) || typeof value === "number" ? String(value) : null);
  const phones = facts.filter(({ type }) => type === "phone");
  const shown = new Set(phones.map(({ value }) => value.replace(/\D/g, "").slice(-9)));
  const priced = Map.groupBy(facts.filter(({ type, subject }) => type === "price" && subject).map((fact) => ({ fact, price: priceIn(fact.value, fact.quote ?? undefined) })), ({ fact }) => key(fact.subject));
  let left = MOST_OFFERS;
  for (const one of data) {
    const telephone = text(one.telephone);
    const phone = telephone?.replace(/\D/g, "").slice(-9);
    if (phone && phones.length && !shown.has(phone)) found.push({ code: "phone_differs", subject: null, said: telephone!, fact: phones[0] });
    const name = text(one.name);
    const ofName = (name && priced.get(key(name))) || [];
    if (!ofName.length) continue;
    for (const offer of [one, ...[one.offers].flat()].slice(0, Math.max(0, left)) as Record<string, unknown>[]) {
      left--;
      if (typeof offer !== "object" || offer === null) continue;
      // An offer of many has its lowest price.
      const [amount, currency] = [text(offer.price) ?? text(offer.lowPrice), text(offer.priceCurrency)];
      if (!amount || !currency) continue;
      const prices = ofName.filter(({ price }) => price?.currency === currency.toUpperCase());
      // It holds the price with tax unless it says otherwise, so a price without tax cannot be held against it.
      if (offer.valueAddedTaxIncluded !== false && prices.some(({ price }) => price!.tax === "net")) continue;
      if (prices.length && !prices.some(({ price }) => price!.amounts.includes(numbersIn(amount)[0]))) found.push({ code: "price_differs", subject: name, said: `${amount} ${currency}`, fact: prices[0].fact });
    }
  }
  return [...new Map(found.map((one) => [JSON.stringify([one.code, one.subject, one.said]), one])).values()];
}

/**
 * Whether a contradiction about a price that a run stored is one as prices are read today. Older code could read one price
 * as two; nothing is stored again for it, the finding is only not shown. Every other contradiction stands.
 */
export function stillDiffers(code: string, { subject, sides }: { subject: string | null; sides: { factId: string | null; value: string }[] }, facts: (RegisterFact & { pageId: string | null })[]): boolean {
  const held = sides.flatMap(({ factId }) => facts.find(({ id }) => id === factId) ?? []);
  if (code === "price_differs" || code === "price_to_check") return contradictions(held).length > 0;
  if (code !== "data_price_differs") return true;
  const [price, priceCurrency] = sides[1].value.split(" ");
  // The page may say the same price twice; its data is held against every one of them. A net one was only kept when the data was net.
  return dataDiffers([{ name: subject, price, priceCurrency, valueAddedTaxIncluded: false }], facts.filter(({ pageId }) => pageId === held[0]?.pageId)).length > 0;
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
  const byKind = Map.groupBy(facts, kindOf);
  return OWNER_QUESTIONS.map(([question, types]) => {
    const asked = types as readonly FactType[];
    const said = asked.flatMap((type) => byKind.get(type) ?? []);
    const values = [...new Set(said.map(({ subject, value }) => (subject && subject !== value ? `${subject}: ${value}` : value)))];
    const missing = question === "contact" && said.length ? asked.filter((type) => !said.some((one) => one.type === type)) : [];
    return { key: question, state: !asked.length ? "ask" : said.length ? "answered" : wholeSiteRead ? "not_found" : "not_checked", values: values.slice(0, SHOWN), more: Math.max(0, values.length - SHOWN), missing };
  });
}
