import { addDays } from "@/lib/days";
import { isPortal } from "@/lib/portals";
import { loose } from "@/lib/text";
import { type Day, isAbove, readDays, stoodAbove, valuesOf } from "./table";
import { type AiRun, type Firm, hostsOf, isOf, type SwapProposal } from "./types";

// Whether another firm belongs on the list. Code proposes it with the numbers of both, and only a person changes the list.

export const FIRMS_MOST = 5;
const WEEKS = 4;
/** "Not now", and a firm that a member took off, hold for so many days. */
export const KEPT_AWAY = 90;
const DAY = 86_400_000;

export type SwapInput = {
  /** Those on the list now, and those that left it. */
  firms: Firm[];
  left: { name: string; host: string | null; listingId: string | null; until: Date }[];
  refused: { key: string; at: string }[];
  days: Day[];
  /** The two newest measurements that can be compared, the newest first. */
  runs: AiRun[];
  /** Websites known to be of one firm. Every other kind, and one that nobody could tell, is proposed never. */
  ofFirms: ReadonlySet<string>;
  /** Our own websites, and those that are not to be taken for ours. */
  never: string[];
  today: string;
  now: Date;
};

/** One key for one firm: its website, or its name where nothing else is known. */
export const keyOf = ({ host, name }: { host: string | null; name: string }) => host ?? loose(name);

/** The firm outside the list with the most, when it had more than the listed firm with the least, every time. */
export function swapOf(input: SwapInput): SwapProposal | null {
  const { firms, left, refused, now } = input;
  const since = new Date(now.getTime() - KEPT_AWAY * DAY);
  const away = new Set([...refused.filter(({ at }) => new Date(at) > since).map(({ key }) => key), ...left.filter(({ until }) => until > since).flatMap((one) => [keyOf(one), loose(one.name)])]);
  const listed = firms.flatMap(hostsOf);
  const isOpen = (host: string | null, name: string) => !away.has(keyOf({ host, name })) && !away.has(loose(name)) && !firms.some((one) => loose(one.name) === loose(name)) && (!host || (input.ofFirms.has(host) && !isPortal(host) && !isOf(host, [...listed, ...input.never])));
  return onGoogle(input, isOpen) ?? inAnswers(input, isOpen);
}

type IsOpen = (host: string | null, name: string) => boolean;
/** The listed firm with the least, null while the list is empty. */
const leastOf = <T extends { id: string }>(firms: Firm[], counts: T[], hits: (one: T) => number) => {
  const [least] = firms.map((firm) => ({ firm, hits: hits(counts.find(({ id }) => id === firm.id)!) })).sort((a, b) => a.hits - b.hits);
  return least ?? null;
};
const kindOf = (firms: Firm[]) => (firms.length < FIRMS_MOST ? "add" : "swap");

function onGoogle({ firms, days, today }: SwapInput, isOpen: IsOpen): SwapProposal | null {
  // Phrases that were read in every one of the last four weeks.
  const weekOf = (day: string) => Array.from({ length: WEEKS }, (_, i) => i).find((i) => day <= addDays(today, -7 * i) && day > addDays(today, -7 * (i + 1)));
  const recent = days.filter(({ day }) => weekOf(day) !== undefined);
  const weeks = [...readDays(recent)].map(([id, { days: read }]) => ({ id, byWeek: Array.from({ length: WEEKS }, (_, i) => read.filter(({ day }) => weekOf(day) === i)) })).filter(({ byWeek }) => byWeek.every((of) => of.length));
  const whole = new Set(weeks.map(({ id }) => id));
  const valued = valuesOf(recent.filter(({ followedId }) => whole.has(followedId)), today, null).flatMap(({ now }) => (now ? [now] : []));
  if (!valued.length) return null;
  // In a week a firm stands above us on a phrase when it does so on at least half of the days that were read.
  const of = (hosts: string[]) => ({ now: valued.filter((read) => stoodAbove(read, hosts)).length, weeks: Array.from({ length: WEEKS }, (_, i) => weeks.filter(({ byWeek }) => byWeek[i].filter((day) => isAbove(day, hosts)).length * 2 >= byWeek[i].length).length) });
  const counts = firms.map((firm) => ({ id: firm.id, ...of(hostsOf(firm)) }));
  const least = leastOf(firms, counts, (one) => one.now);
  const least4 = counts.find(({ id }) => id === least?.firm.id)?.weeks ?? Array(WEEKS).fill(0);
  const hosts = [...new Set(valued.flat().flatMap(({ organic }) => Object.keys(organic)))].filter((host) => isOpen(host, host));
  const [best] = hosts.map((host) => ({ host, ...of([host]) })).filter((one) => one.now > (least?.hits ?? 0) && one.weeks.every((hits, i) => hits > least4[i])).sort((a, b) => b.now - a.now || a.host.localeCompare(b.host));
  if (!best) return null;
  const kind = kindOf(firms);
  return { key: best.host, kind, from: "google", name: best.host, host: best.host, instead: kind === "swap" ? { id: least!.firm.id, name: least!.firm.name } : null, theirs: { hits: best.now, of: valued.length }, listed: least && { name: least.firm.name, hits: least.hits, of: valued.length }, before: null };
}

function inAnswers({ firms, runs }: SwapInput, isOpen: IsOpen): SwapProposal | null {
  const [newest, before] = runs;
  // Plans are made for an hour of a day, so four weeks may lack some minutes.
  if (!newest || !before || newest.at.getTime() - before.at.getTime() < (WEEKS * 7 - 0.5) * DAY) return null;
  const hitsOf = (run: AiRun, id: string) => run.firms.find((one) => one.id === id)?.hits ?? 0;
  const least = leastOf(firms, firms, ({ id }) => hitsOf(newest, id));
  // The least of each time, not the same firm: another one may have been last then.
  const bar = Math.min(...firms.map(({ id }) => hitsOf(before, id)));
  const [best] = newest.others
    .filter((one) => isOpen(one.host, one.name) && one.hits > (least?.hits ?? 0) && (before.others.find((other) => keyOf(other) === keyOf(one))?.hits ?? 0) > (firms.length ? bar : 0))
    .sort((a, b) => b.hits - a.hits || a.name.localeCompare(b.name));
  if (!best) return null;
  const kind = best.host ? kindOf(firms) : "address";
  return { key: keyOf(best), kind, from: "answers", name: best.name, host: best.host, instead: kind === "swap" ? { id: least!.firm.id, name: least!.firm.name } : null, theirs: { hits: best.hits, of: newest.of }, listed: least && { name: least.firm.name, hits: least.hits, of: newest.of }, before: before.at };
}
