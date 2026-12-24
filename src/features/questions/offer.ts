import { demandOf, type Month } from "@/platform/db/question-kinds";

type Known = { text: string; service: string | null; cpc: number | null; months: Month[]; readAt: Date | null };
/**
 * `first`: searched, and advertisers pay for the click. `asked`: searched, and no price of a click is known. `quiet`: every
 * phrase was counted and none was searched. `unknown`: at least one has no count, so nobody can say that it is not searched.
 */
export type Offer = { service: string; phrases: number } & ({ state: "first"; phrase: string; median: number; cpc: number } | { state: "asked"; phrase: string; median: number } | { state: "quiet" } | { state: "unknown" });

const ORDER: Offer["state"][] = ["first", "asked", "quiet", "unknown"];
/** The services in the order in which to put them forward, each by its most searched phrase: sums would count the same people twice. */
export function offersOf(services: string[], phrases: Known[]): Offer[] {
  return services
    .map((service): Offer => {
      const own = phrases.filter((one) => one.service === service);
      const counted = own.flatMap((one) => { const demand = one.readAt && demandOf(one.months); return demand ? [{ ...one, median: demand.median }] : []; });
      const [top] = counted.toSorted((a, b) => b.median - a.median || (b.cpc ?? 0) - (a.cpc ?? 0));
      const about = { service, phrases: own.length };
      if (top?.median) return top.cpc ? { ...about, state: "first", phrase: top.text, median: top.median, cpc: top.cpc } : { ...about, state: "asked", phrase: top.text, median: top.median };
      return { ...about, state: own.length > 0 && counted.length === own.length ? "quiet" : "unknown" };
    })
    .sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || ("median" in b ? b.median : 0) - ("median" in a ? a.median : 0));
}
