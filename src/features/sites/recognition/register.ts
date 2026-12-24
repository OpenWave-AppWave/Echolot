import type { FactSource, FactType } from "@/platform/db/schema";
import { evened, numbersIn } from "./text";

/** A fact as the register is computed from it. */
export type RegisterFact = { id: string; type: FactType; subject: string | null; value: string; quote: string | null; source: FactSource; address: string | null; confirmedAt: Date | null };

const CURRENCIES: [string, RegExp][] = [["PLN", /zł|\bpln\b/i], ["EUR", /€|\beur(?:o|os)?\b/i], ["USD", /\$|\busd\b/i], ["GBP", /£|\bgbp\b/i], ["CZK", /kč|\bczk\b/i], ["CHF", /\bchf\b/i]];
const PERIODS: [string, RegExp][] = [["hour", /\/ ?(?:h|godz)|za godz|per hour|hourly|pro stunde/i], ["day", /\/ ?dzień|za dzień|per day|dziennie/i], ["month", /\/ ?(?:mies|m-c|mo\b|month)|miesięcznie|per month|monthly|monatlich/i], ["year", /\/ ?(?:rok|year)|rocznie|per year|yearly/i], ["piece", /\/ ?(?:szt|m2|m²|km|os)|za sztukę|each\b/i]];
const named = (list: [string, RegExp][], text: string) => list.find(([, sign]) => sign.test(text))?.[0] ?? null;

type Price = { amounts: string; currency: string | null; tax: "net" | "gross" | null; per: string | null };
export function priceIn(value: string, quote = value): Price | null {
  const amounts = numbersIn(value);
  if (!amounts.length) return null;
  const said = `${value} ${quote}`;
  const [net, gross] = [/\bnett?o\b|\bnet\b|\+ ?vat|excl/i.test(said), /\bbrutto\b|\bgross\b|z vat|incl/i.test(said)];
  return { amounts: amounts.join("-"), currency: named(CURRENCIES, value) ?? named(CURRENCIES, quote), tax: net === gross ? null : net ? "net" : "gross", per: named(PERIODS, value) ?? named(PERIODS, quote) };
}

export type Contradiction = { code: "price_differs" | "price_to_check" | "time_differs" | "hours_differ" | "name_differs" | "phone_differs"; subject: string | null; facts: RegisterFact[] };
const key = (text: string | null) => evened(text ?? "").toLowerCase();
/** The name without what may be written either way and still be the same name to a reader. */
const loose = (name: string) => key(name).replace(/[^\p{L}\p{N}]/gu, "");

/**
 * Where the website says two things about one. Only like is compared with like: a price without tax is not one with it, and one
 * package is not another. Where one side does not say its terms, a person has to look.
 */
export function contradictions(facts: RegisterFact[]): Contradiction[] {
  const found: Contradiction[] = [];
  const of = (type: FactType) => facts.filter((one) => one.type === type);
  const oncePerValue = (list: RegisterFact[], by: (one: RegisterFact) => string) => [...new Map(list.map((one) => [by(one), one])).values()];

  for (const [subject, list] of Map.groupBy(of("price").filter((one) => one.subject), (one) => key(one.subject))) {
    const prices = list.flatMap((one) => {
      const price = priceIn(one.value, one.quote ?? undefined);
      return price ? [{ one, price }] : [];
    });
    let verdict: "price_differs" | "price_to_check" | null = null;
    const involved = new Set<RegisterFact>();
    for (const [i, a] of prices.entries())
      for (const b of prices.slice(i + 1)) {
        const [x, y] = [a.price, b.price];
        // Two rows of one table are two variants of the offer, not two answers to one question.
        if (x.amounts === y.amounts || (a.one.quote && a.one.address === b.one.address && a.one.quote === b.one.quote)) continue;
        const open = (["currency", "tax", "per"] as const).some((term) => (x[term] === null) !== (y[term] === null));
        if ((["currency", "tax", "per"] as const).some((term) => x[term] && y[term] && x[term] !== y[term])) continue;
        involved.add(a.one).add(b.one);
        if (!open) verdict = "price_differs";
        verdict ??= "price_to_check";
      }
    if (verdict) found.push({ code: verdict, subject: list[0].subject ?? subject, facts: [...involved] });
  }
  for (const [type, code] of [["timeline", "time_differs"], ["hours", "hours_differ"]] as const) {
    const list = type === "hours" ? of(type) : of(type).filter((one) => one.subject);
    for (const same of Map.groupBy(list, (one) => key(one.subject)).values()) {
      const values = oncePerValue(same, (one) => (type === "hours" ? loose(one.value) : numbersIn(one.value).join("-")));
      if (values.length > 1) found.push({ code, subject: same[0].subject, facts: values });
    }
  }
  for (const same of Map.groupBy(of("name"), (one) => loose(one.value)).values()) {
    const values = oncePerValue(same, (one) => evened(one.value));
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
      const [amount, currency] = [text(offer.price), text(offer.priceCurrency)];
      if (!name || !amount || !currency) continue;
      const prices = facts.filter(({ type, subject }) => type === "price" && key(subject) === key(name)).map((fact) => ({ fact, price: priceIn(fact.value, fact.quote ?? undefined) })).filter(({ price }) => price?.currency === currency.toUpperCase());
      if (prices.length && !prices.some(({ price }) => price!.amounts.split("-").includes(numbersIn(amount)[0]))) found.push({ code: "price_differs", subject: name, said: `${amount} ${currency}`, fact: prices[0].fact });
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
export type OwnerQuestion = { key: (typeof OWNER_QUESTIONS)[number][0]; /** `answered`: the site says it, so it is only to be confirmed. */ state: "answered" | "not_found" | "not_checked" | "ask"; values: string[] };

/** What to ask the owner, and what the site already says about it. "Not found" is said only when every page was read. */
export function ownerQuestions(facts: Pick<RegisterFact, "type" | "subject" | "value" | "confirmedAt">[], wholeSiteRead: boolean): OwnerQuestion[] {
  return OWNER_QUESTIONS.map(([question, types]) => {
    const said = facts.filter(({ type }) => (types as readonly FactType[]).includes(type));
    const values = [...new Set(said.slice(0, 40).map(({ subject, value }) => (subject && subject !== value ? `${subject}: ${value}` : value)))].slice(0, 6);
    return { key: question, state: !types.length ? "ask" : said.length ? "answered" : wholeSiteRead ? "not_found" : "not_checked", values };
  });
}
