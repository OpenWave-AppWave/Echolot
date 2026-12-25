import { names, questionKey } from "@/lib/phrases";
import { type Basket, BASKETS, type QuestionSource } from "@/platform/db/question-kinds";
import { type Firm, givesAway, LEAST_PRICE, LONGEST, SHARES, SIZE } from "./rules";
import { asksPrice } from "./words";

/** A question that may enter the set, with what it was made of. `sourceText`: the phrase, the question of other people, or the service, as it was found. */
export type Candidate = { text: string; basket: Basket; service: string | null; source: QuestionSource; sourceText: string };

/**
 * The set of the best candidates, given in the order of preference: one comparison, one question for each service as long as
 * there is room, two about prices, then the wanted shares. Whatever breaks a rule by itself is passed over.
 */
export function compose(candidates: Candidate[], { brands, services, competitors, language }: Firm): Candidate[] {
  const taken = new Map<string, Candidate>();
  const usable = [null, "maybe"].flatMap((named) => candidates.filter(({ text, basket }) => {
    if (text.length > LONGEST || (basket === "buying" && givesAway(text, competitors, services) === "sure")) return false;
    // A question that may have our name in it is taken when there is no other.
    return basket === "brand" ? named === null && names(text, brands) : givesAway(text, brands, services) === named;
  }));
  const count = (basket: Basket) => [...taken.values()].filter((one) => one.basket === basket).length;
  // One thing people asked is one question of a basket, however many ways it was worded.
  const again = ({ basket, source, sourceText }: Candidate) => source !== "profile" && [...taken.values()].some((one) => one.basket === basket && one.source === source && one.sourceText === sourceText);
  const take = (one: Candidate | undefined, room: "wanted" | "most" = "wanted") => {
    if (one && taken.size < SIZE.most && count(one.basket) < SHARES[one.basket][room] && !taken.has(questionKey(one.text)) && !again(one)) taken.set(questionKey(one.text), one);
  };
  const priced = ({ text }: Candidate) => asksPrice(text, language) === true;

  take(usable.find(({ text, basket }) => basket === "brand" && names(text, competitors)));
  for (const service of services) take(usable.find((one) => one.basket === "buying" && one.service === service), "most");
  for (const service of services) if (![...taken.values()].some((one) => one.service === service)) take(usable.find((one) => one.basket === "informational" && one.service === service), "most");
  for (const one of usable.filter(priced)) if ([...taken.values()].filter(priced).length < LEAST_PRICE) take(one);
  for (const basket of BASKETS) {
    const left = usable.filter((one) => one.basket === basket);
    // Every service in turn, or the first would fill the basket alone.
    for (let round = 0; count(basket) < SHARES[basket].wanted && round < left.length; round++) {
      const used = (service: string | null) => [...taken.values()].filter((one) => one.basket === basket && one.service === service).length;
      const next = left.filter((one) => !taken.has(questionKey(one.text)) && !again(one)).sort((a, b) => used(a.service) - used(b.service))[0];
      if (!next) break;
      take(next);
    }
  }
  return BASKETS.flatMap((basket) => [...taken.values()].filter((one) => one.basket === basket));
}
