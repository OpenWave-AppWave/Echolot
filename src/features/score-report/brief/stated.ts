import { disputesOf, isSameFact } from "../disputes";
import type { BriefFact, Register } from "./data";
import { code } from "./markdown";
import type { BriefText } from "./text";

/** Only a confirmed fact that nothing contradicts may be stated. All the others are questions to the owner. */
export function sorted(register: Register) {
  const { disputes, gone, disputed } = disputesOf(register);
  const free = register.facts.filter((fact) => !disputed.has(fact.id));
  const stated = free.filter((fact) => fact.confirmedAt);
  // The same thing written another way is not asked again.
  return { stated, unconfirmed: free.filter((fact) => !fact.confirmedAt && !stated.some((one) => isSameFact(one, fact))), disputes, gone };
}

/** `mark`: how words that are not ours are set. */
export function sourceOf(fact: BriefFact, { text, day }: { text: BriefText; day: (date: Date) => string }, mark = code): { source: string; date: string } {
  if (fact.source === "site") {
    const date = day(fact.confirmedAt ?? fact.since);
    const pages = mark(fact.addresses.join(", "));
    return { source: fact.confirmedAt ? text.facts.website(pages, date) : pages, date };
  }
  const date = fact.sourceDate ?? day(fact.since);
  return { source: text.facts[fact.source](mark(fact.reference ?? ""), date), date };
}
