import { demandOf, type Month } from "@/platform/db/question-kinds";

type Known = { text: string; service: string | null; cpc: number | null; months: Month[]; readAt: Date | null };
/**
 * `asked`: searched in the usual month. `season`: the median is 0 and some months still have searches. `quiet`: every month of
 * every phrase was counted and is 0. `unknown`: at least one phrase has no count, so nobody can say that it is not searched.
 */
export type Offer = { service: string; phrases: number } & ({ state: "asked"; phrase: string; median: number; /** Null: the price of a click is not known. */ cpc: number | null } | { state: "season"; phrase: string; months: number; of: number; most: number } | { state: "quiet" } | { state: "unknown" });

const ORDER: Offer["state"][] = ["asked", "season", "quiet", "unknown"];
const total = ({ months }: Known) => months.reduce((sum, { volume }) => sum + volume, 0);
/** The services by demand, each by its most searched phrase: sums would count the same people twice. The price of a click only settles a tie. */
export function offersOf(services: string[], phrases: Known[]): Offer[] {
  const demand = (one: Offer) => (one.state === "asked" ? one.median : one.state === "season" ? one.most : 0);
  const price = (one: Offer) => (one.state === "asked" ? (one.cpc ?? 0) : 0);
  return services
    .map((service): Offer => {
      const own = phrases.filter((one) => one.service === service);
      const counted = own.flatMap((one) => { const demand = one.readAt && demandOf(one.months); return demand ? [{ ...one, median: demand.median }] : []; });
      const [top] = counted.toSorted((a, b) => b.median - a.median || total(b) - total(a) || (b.cpc ?? 0) - (a.cpc ?? 0));
      const about = { service, phrases: own.length };
      if (top?.median) return { ...about, state: "asked", phrase: top.text, median: top.median, cpc: top.cpc || null };
      if (top && total(top)) return { ...about, state: "season", phrase: top.text, months: top.months.filter(({ volume }) => volume).length, of: top.months.length, most: Math.max(...top.months.map(({ volume }) => volume)) };
      return { ...about, state: own.length > 0 && counted.length === own.length ? "quiet" : "unknown" };
    })
    .sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || demand(b) - demand(a) || price(b) - price(a));
}

/** Whether the first can be said to lead. A seasonal service may be searched more over a year, so then nothing is said. */
export const leads = (offers: Offer[]) => offers.length > 1 && offers[0].state === "asked" && !offers.some(({ state }) => state === "season");
