import type { Fraction } from "@/lib/comparison";
import { addDays } from "@/lib/days";
import type { TopHosts } from "@/platform/db/schema";
import type { AiByFirm, Cell, Counted, Domains, Firm, NoData, PhraseRow, Reviews, TableRow } from "./types";
import { hostsOf, isOf } from "./types";

// One row for each firm and ours: four figures that exist already, each with what it was at point zero. No total and no order of firms.

/** A phrase has a value once so many days of it were read within so many: the same as where it stands alone. */
export const DAYS_NEEDED = 7;
export const VALUE_DAYS = 28;
/** Of those days, on so many the firm has to stand above us. */
export const DAYS_ABOVE = 4;

/** One phrase in one place on one day. `top` null or unread: nobody knows who else stood there. */
export type Day = { followedId: string; phrase: string; day: string; rank: number | null; problem: string | null; top: TopHosts | null };
type Known = { day: string; rank: number | null; organic: Record<string, number> };
/** The days of each phrase that can be read, the oldest first. */
export const readDays = (days: Day[]) =>
  new Map([...Map.groupBy(days, ({ followedId }) => followedId)].map(([id, of]) => [id, { phrase: of[0].phrase, days: of.flatMap(({ day, rank, problem, top }): Known[] => (problem || !top || "unread" in top ? [] : [{ day, rank, organic: top.organic }])).sort((a, b) => a.day.localeCompare(b.day)) }]));
/** The best place of a firm among the results, whichever of its websites holds it. */
const placeOf = (organic: Record<string, number>, hosts: string[]) => Math.min(...Object.entries(organic).flatMap(([host, rank]) => (isOf(host, hosts) ? [rank] : [])));
/** Both stand in one list, so a website that is not in it stands below all that are, however far the list goes. */
export const isAbove = ({ rank, organic }: Known, hosts: string[]) => placeOf(organic, hosts) < (rank ?? Infinity);
const lastDays = (days: Known[], until: string) => days.filter(({ day }) => day <= until && day > addDays(until, -VALUE_DAYS)).slice(-DAYS_NEEDED);

export type AboveIn = { days: Known[]; phrase: string; now: Known[] | null; then: Known[] | null };
/** For each phrase the seven days that make its value now, and those after point zero. The same days are never both. */
export function valuesOf(days: Day[], today: string, zeroDay: string | null): AboveIn[] {
  return [...readDays(days).values()].map(({ phrase, days: read }) => {
    const now = lastDays(read, today);
    const first = zeroDay ? read.filter(({ day }) => day >= zeroDay && day < addDays(zeroDay, VALUE_DAYS)).slice(0, DAYS_NEEDED) : [];
    const isNow = now.length === DAYS_NEEDED;
    return { phrase, days: read, now: isNow ? now : null, then: isNow && first.length === DAYS_NEEDED && first.at(-1)!.day < now[0].day ? first : null };
  });
}
export const stoodAbove = (days: Known[], hosts: string[]) => days.filter((one) => isAbove(one, hosts)).length >= DAYS_ABOVE;

const none = (why: NoData): Cell<never> => ({ now: null, why, since: null });
function aboveOf(values: AboveIn[], hosts: string[], zeroAt: Date | null): Cell<Fraction> {
  if (!hosts.length) return none("no_website");
  const valued = values.flatMap(({ now, then }) => (now ? [{ now, then }] : []));
  if (!valued.length) return none(values.length ? "few_days" : "not_measured");
  const both = valued.flatMap(({ now, then }) => (then ? [{ now, then }] : []));
  const last = valued.map(({ now }) => now.at(-1)!.day).sort().at(-1)!;
  const count = (of: Known[][]): Fraction => ({ hits: of.filter((days) => stoodAbove(days, hosts)).length, of: of.length });
  return {
    now: { value: count(valued.map(({ now }) => now)), at: new Date(`${last}T12:00:00Z`) }, why: null,
    since: both.length && zeroAt ? { then: count(both.map(({ then }) => then)), now: count(both.map(({ now }) => now)), at: zeroAt } : null,
  };
}

function recommendedOf(ai: AiByFirm | null, id: string | null): Cell<Fraction> {
  const its = ai?.firms.find((one) => one.id === id);
  if (!ai || !its?.now.of) return none("not_measured");
  return { now: { value: its.now, at: ai.newest.at }, why: null, since: its.since && { ...its.since, at: ai.zero.at } };
}

export type Votes = { id: string | null; reviews: number | null; rating: number | null; at: Date } | null;
/** Only of one listing: another one has reviews of its own. */
export function reviewsOf(then: Votes, now: Votes, why: NoData): Cell<Reviews> {
  if (!now) return none(why);
  if (now.reviews === null) return none("not_read");
  const value = { count: now.reviews, rating: now.rating };
  return { now: { value, at: now.at }, why: null, since: then?.id && then.id === now.id && then.reviews !== null && then.at < now.at ? { then: { count: then.reviews, rating: then.rating }, now: value, at: then.at } : null };
}

/** `then`: the reading of point zero, or the first there is. Two cut lists say nothing of each other. */
export function domainsOf(then: Counted | null, now: Counted | null, why: NoData): Cell<Domains> {
  if (!now) return none(why);
  const of = ({ count, isWhole }: Counted) => ({ count, isWhole });
  return { now: { value: of(now), at: now.at }, why: null, since: then?.isWhole && now.isWhole && then.at < now.at ? { then: of(then), now: of(now), at: then.at } : null };
}

/** The listing and the clean domains, the newest and those of point zero. `why`: what to say where the newest is not there. */
export type Held = { listing: { now: Votes; then: Votes; why: NoData }; clean: { now: Counted | null; then: Counted | null; why: NoData } };
export type TableInput = {
  us: { name: string; host: string } & Held;
  firms: { firm: Firm; held: Held }[];
  ai: AiByFirm | null;
  days: Day[];
  /** Days of the site. */
  today: string;
  zeroDay: string | null;
  zeroAt: Date | null;
};
/** Our firm first, then the others in the order in which they were chosen. */
export function tableFrom({ us, firms, ai, days, today, zeroDay, zeroAt }: TableInput): { rows: TableRow[]; phrases: PhraseRow[] } {
  const values = valuesOf(days, today, zeroDay);
  const both = ({ listing, clean }: Held) => ({ reviews: reviewsOf(listing.then, listing.now, listing.why), domains: domainsOf(clean.then, clean.now, clean.why) });
  return {
    rows: [
      { id: null, name: us.name, host: us.host, recommended: recommendedOf(ai, null), above: null, ...both(us) },
      ...firms.map(({ firm, held }): TableRow => ({ id: firm.id, name: firm.name, host: firm.host, recommended: recommendedOf(ai, firm.id), above: aboveOf(values, hostsOf(firm), zeroAt && firm.since <= zeroAt ? zeroAt : null), ...both(held) })),
    ],
    phrases: values.flatMap(({ phrase, now }) => (now ? [{ phrase, above: firms.filter(({ firm }) => stoodAbove(now, hostsOf(firm))).map(({ firm }) => firm.id) }] : [])),
  };
}
