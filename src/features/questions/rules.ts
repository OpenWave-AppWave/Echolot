import { evened } from "@/lib/text";
import { isPersonal, names, questionKey } from "./bank";
import { type Basket, BASKETS } from "@/platform/db/question-kinds";
import { asksPrice } from "./words";

/** How many questions each basket has, and all of them together. */
export const SHARES: Record<Basket, { least: number; most: number; wanted: number }> = {
  brand: { least: 4, most: 5, wanted: 5 },
  buying: { least: 7, most: 9, wanted: 8 },
  informational: { least: 4, most: 6, wanted: 5 },
};
export const SIZE = { least: 15, most: 20 };
/** The models take no longer question. */
export const LONGEST = 500;
export const LEAST_PRICE = 2;

export type SetQuestion = { text: string; basket: Basket; service: string | null };
export type Firm = { brands: string[]; services: string[]; competitors: string[]; language: string };
/** `stops`: with this the measurement would be wrong or could not be compared. `position`: the question it is about, from 1. */
export type Broken = { rule: "size" | "share" | "too_long" | "empty" | "twice" | "brand_in_buying" | "no_brand" | "price" | "comparison" | "service" | "maybe_brand" | "rival_in_buying" | "personal"; stops: boolean; position?: number; basket?: Basket; count?: number; what?: string };

/**
 * Whether a question that should name no firm names one of these. A name that is also the name of a service, as "Naprawa Ekspresów",
 * is only suspected: the question may be about the service.
 */
export function givesAway(text: string, firms: string[], services: string[]): "sure" | "maybe" | null {
  const common = (name: string) => services.some((service) => names(service, [name]));
  return names(text, firms.filter((name) => !common(name))) ?? (names(text, firms.filter(common)) && "maybe");
}

/** What a set does not keep of the rules. The run that proposes it, the screen and the approval ask the same list. */
export function brokenRules(set: SetQuestion[], { brands, services, competitors, language }: Firm): Broken[] {
  const found: Broken[] = [];
  if (set.length < SIZE.least || set.length > SIZE.most) found.push({ rule: "size", stops: true, count: set.length });
  for (const basket of BASKETS) {
    const count = set.filter((one) => one.basket === basket).length;
    if (count < SHARES[basket].least || count > SHARES[basket].most) found.push({ rule: "share", stops: true, basket, count });
  }
  const seen = new Map<string, number>();
  for (const [i, { text, basket }] of set.entries()) {
    const position = i + 1;
    if (!evened(text)) {
      found.push({ rule: "empty", stops: true, position });
      continue;
    }
    if (text.length > LONGEST) found.push({ rule: "too_long", stops: true, position });
    if (isPersonal(text)) found.push({ rule: "personal", stops: true, position });
    const first = seen.get(questionKey(text));
    if (first) found.push({ rule: "twice", stops: true, position, what: code(first) });
    else seen.set(questionKey(text), position);
    const named = basket === "brand" ? names(text, brands) : givesAway(text, brands, services);
    if (basket === "buying" && givesAway(text, competitors, services) === "sure") found.push({ rule: "rival_in_buying", stops: true, position });
    if (basket === "brand" && !named) found.push({ rule: "no_brand", stops: true, position });
    if (basket !== "brand" && named) found.push({ rule: named === "sure" ? "brand_in_buying" : "maybe_brand", stops: named === "sure", position });
  }
  const priced = set.map(({ text }) => asksPrice(text, language));
  // In a language code does not know, nothing is claimed about prices.
  if (!priced.includes(null) && priced.filter(Boolean).length < LEAST_PRICE) found.push({ rule: "price", stops: true, count: priced.filter(Boolean).length });
  if (!set.some(({ text, basket }) => basket === "brand" && names(text, competitors))) found.push({ rule: "comparison", stops: false });
  for (const service of services.filter((one) => !set.some((question) => question.service === one))) found.push({ rule: "service", stops: false, what: service });
  return found;
}

/** P01 to P20: what the question is called in every measurement. */
export const code = (position: number) => `P${String(position).padStart(2, "0")}`;
