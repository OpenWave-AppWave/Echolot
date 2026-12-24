import { z } from "zod";
import { BUSINESS_TYPES, FACT_TYPES, type FactType, GENDERS, VOICES } from "@/platform/db/schema";
import type { Question } from "@/platform/providers/openrouter";
import { priceIn } from "@/lib/terms";
import { evened, numbersIn, stands, wordsOf } from "@/lib/text";

// What the model is asked about a website, and what code lets through. A person confirms the rest.

const text = z.string().max(500);
const PROFILE = z.object({
  brand: text.nullable().describe("The name of the firm or person as the pages write it"),
  fullName: text.nullable().describe("The full or legal name, only if the pages give it"),
  variants: z.array(text).max(10).describe("Other ways the pages write the brand, copied"),
  businessType: z.enum(BUSINESS_TYPES).nullable().describe("local_service: customers look for it in a city. national_service: services to firms or people anywhere. ecommerce: a shop. personal_brand: one expert"),
  country: z.string().nullable().describe("ISO 3166-1 alpha-2 code of the country most customers are in"),
  language: z.string().nullable().describe("ISO 639-1 code of the language of the pages"),
  city: text.nullable().describe("The main city of the firm as the pages write it. Null when they name none"),
  cityEnglish: text.nullable().describe("The same city as English-language maps write it, without local letters"),
  otherCities: z.array(text).max(20).describe("Other cities where the firm has a place of its own"),
  services: z.array(text).max(12).describe("What the firm sells, the most important first, each in the words of the pages"),
  voice: z.enum(VOICES).nullable().describe("How the pages speak of the firm: i, we, or neutral"),
  gender: z.enum(GENDERS).nullable().describe("Grammatical gender of the person who speaks, only when the pages use I and show it"),
});
export type ProposedProfile = z.infer<typeof PROFILE>;

const CLAIMS = z.object({
  claims: z.array(
    z.object({
      type: z.enum(FACT_TYPES),
      subject: text.nullable().describe("What it is about, in the words of the page, such as the service a price belongs to"),
      value: text.describe("The fact itself, copied from the sentence without a change"),
      quote: z.string().max(1000).describe("The whole sentence or table row, copied without a change"),
    }),
  ).max(200),
});
export type Claim = z.infer<typeof CLAIMS>["claims"][number];

const COPY = "Use only the text you are given. Never add anything you know from elsewhere, never translate, never guess: what the text does not say is null or left out.";

/** The input is the pages one after another, each under its address. */
export const profileQuestion = (input: string): Question<ProposedProfile> => ({
  job: "read_site",
  promptVersion: 1,
  schema: PROFILE,
  instructions: `You read the pages of one firm's website and fill in its profile. ${COPY} Services are what a customer can order, not topics of articles.`,
  input,
});

export const claimsQuestion = (input: string): Question<{ claims: Claim[] }> => ({
  job: "read_site",
  promptVersion: 1,
  schema: CLAIMS,
  instructions: `You list every checkable statement one page makes about its firm. ${COPY}
Types: name, person (who works there or runs it), address, phone, email, hours, service, price, timeline (how long something takes), number (any other figure), differentiator (what the firm says it does otherwise), not_done (what it does not do), client (a customer it names), education (schools, certificates), event (talks, awards, publications).
One statement for each fact: two prices in one sentence are two. "value" and "quote" are copied sign for sign, and "value" is a part of "quote". For a price take the whole of it: from, to, currency, net or gross, and what it is for one of. Leave out menus, cookie notices and what the page says about others.`,
  input,
});

const digits = (value: string) => value.replace(/\D/g, "");
const QUOTE = 600;
/** Whether the sentence holds the whole phone number, with or without its country code. */
const phoneIn = (value: string, quote: string) =>
  digits(value).length >= 7 && [...quote.matchAll(/\d(?:[\s().-]{0,3}\d){6,14}/g)].map(([one]) => digits(one)).some((one) => one === digits(value) || (one.length - digits(value).length <= 3 && one.endsWith(digits(value))) || (digits(value).length - one.length <= 3 && digits(value).endsWith(one) && one.length >= 9));
/** Whether the value stands in its sentence: "200" is not in "1 200". */
const valueIn = (value: string, quote: string) => stands(value, quote) && numbersIn(value).every((one) => numbersIn(quote).includes(one));

/** The statements that really stand on the page, and how many did not. */
export function checkedClaims(claims: Claim[], page: string): { kept: Claim[]; dropped: number } {
  const kept = new Map<string, Claim>();
  let dropped = 0;
  const said = wordsOf(page);
  for (const claim of claims) {
    const [value, quote] = [evened(claim.value), evened(claim.quote)];
    if (!value || quote.length > QUOTE || !said(quote) || !(claim.type === "phone" ? phoneIn(value, quote) : valueIn(value, quote))) {
      dropped++;
      continue;
    }
    // A subject the page does not name would tie a price to the wrong thing.
    const subject = claim.subject && said(claim.subject) ? evened(claim.subject) : null;
    const one = { type: claim.type, subject, value, quote };
    kept.set(factKey(one), one);
  }
  return { kept: [...kept.values()], dropped };
}

/** Two facts with one key say the same. */
export const factKey = ({ type, subject, value }: { type: FactType; subject: string | null; value: string }) => JSON.stringify([type, evened(subject ?? "").toLowerCase(), evened(value).toLowerCase()]);

/** The profile without anything the read pages do not say. The labels are the model's judgement and wait for a person all the same. */
export function checkedProfile(profile: ProposedProfile, pages: string): ProposedProfile {
  const stand = wordsOf(pages);
  const said = (words: string | null) => (words && stand(words) ? evened(words) : null);
  const list = (words: string[]) => [...new Map(words.flatMap((one) => said(one) ?? []).map((one) => [one.toLowerCase(), one])).values()];
  const brand = said(profile.brand);
  const city = said(profile.city);
  return {
    ...profile,
    brand,
    fullName: said(profile.fullName),
    variants: list(profile.variants).filter((one) => one !== brand),
    country: /^[a-z]{2}$/i.test(profile.country ?? "") ? profile.country!.toUpperCase() : null,
    language: /^[a-z]{2,3}$/i.test(profile.language ?? "") ? profile.language!.toLowerCase() : null,
    city,
    cityEnglish: city && profile.cityEnglish,
    otherCities: list(profile.otherCities).filter((one) => one !== city),
    services: list(profile.services),
  };
}

// shortcut: 3000 sentences of one page; raise it when a price list is longer.
const MOST_SENTENCES = 3000;
/** Sentences with a number that no kept statement holds, as facts of their own: none of the site's numbers may be missing. */
export function numbersLeft(sentences: string[], held: { quote: string | null }[]): Claim[] {
  const quotes = new Set(held.flatMap(({ quote }) => (quote ? [evened(quote)] : [])));
  const holding = new Map<string, string[]>();
  for (const quote of quotes) for (const one of new Set(numbersIn(quote))) holding.set(one, [...(holding.get(one) ?? []), quote]);
  const left = new Map<string, Claim>();
  for (const sentence of sentences) {
    if (quotes.size + left.size >= MOST_SENTENCES) break;
    if (quotes.has(sentence) || left.has(sentence)) continue;
    const missing = [...new Set(numbersIn(sentence))].filter((one) => !holding.get(one)?.some((quote) => sentence.includes(quote) || quote.includes(sentence)));
    if (missing.length) for (const part of parts(sentence)) if (numbersIn(part).some((one) => missing.includes(one))) left.set(part, { type: "number", subject: null, value: part.length <= 120 ? part : numbersIn(part).join(", "), quote: part });
  }
  return [...left.values()];
}

/** A sentence without an end, such as a long table, in pieces that can be stored and shown. */
function parts(sentence: string): string[] {
  if (sentence.length <= QUOTE) return [sentence];
  const found: string[] = [];
  let part = "";
  for (const word of sentence.split(" ").flatMap((one) => one.match(/.{1,300}/gu) ?? [])) {
    // "1 200" stays in one piece.
    if (part.length + word.length + 1 > QUOTE - 100 && !(/\d$/.test(part) && /^\d/.test(word) && part.length + word.length < QUOTE)) {
      found.push(part);
      part = "";
    }
    part += `${part && " "}${word}`;
  }
  return [...found, part];
}

const PRICES = ["price", "lowPrice", "highPrice", "minPrice", "maxPrice"];
/** More than any website of a firm says there. */
const MOST_DATA = 200_000;
/**
 * Whether the page's structured data says a fact too. A price is looked for among prices and a phone among phones: a "3" in a
 * menu is not three people. The data is prepared once, for thousands of questions.
 */
export function inStructuredData(data: Record<string, unknown>[]): (claim: Pick<Claim, "type" | "value">) => boolean {
  const under = (...keys: string[]) => data.flatMap((one) => keys.flatMap((key) => (typeof one[key] === "string" || typeof one[key] === "number" ? [String(one[key]).slice(0, 200)] : [])));
  const phones = new Set(under("telephone").map((one) => digits(one).slice(-9)));
  const amounts = new Set(under(...PRICES).flatMap(numbersIn));
  const text = data.flatMap((one) => Object.values(one).filter((said): said is string => typeof said === "string" && /\p{L}/u.test(said))).join(" | ").slice(0, MOST_DATA);
  const [words, numbers] = [wordsOf(text), new Set(numbersIn(text))];
  return ({ type, value }) => {
    if (type === "phone") return digits(value) !== "" && phones.has(digits(value).slice(-9));
    if (type !== "price") return words(value) && numbersIn(value).every((one) => numbers.has(one));
    const asked = priceIn(value)?.amounts ?? [];
    return asked.length > 0 && asked.every((one) => amounts.has(one));
  };
}
