import { addDays } from "@/lib/days";
import type { Moved } from "@/lib/comparison";
import { pageOf } from "@/lib/own-address";
import { type Range, rangeOf } from "@/lib/ranges";
import { PLACES_READ, type positionReading, type SURFACES } from "@/platform/db/schema";

// What the readings say: the value of a phrase, what it is held against, and when a change counts. Computed when it is
// shown, never stored. Every list of days goes from the oldest to the newest and holds only days that were read.

/** A place in Google moves from day to day, so it speaks after seven days that were read, within four weeks: twice a week they take more than three. */
export const DAYS_NEEDED = 7;
export const VALUE_DAYS = 28;
/** Pages that compete and maps that ended early are looked for in two weeks. */
export const WITHIN_DAYS = 14;
/** On how many of the last two weeks a map that ended early did not hold the firm. Those days are in no median, so they are said. */
export const shortMaps = (days: { day: string; surface: string; problem: string | null }[], today: string) =>
  days.filter((one) => one.surface === "maps" && one.problem === "cut_short" && one.day <= today && one.day > addDays(today, -WITHIN_DAYS)).length;
/** Fewer days are no reference. */
const FEWEST_BEFORE = 3;
export const FIRST_TEN = 10;

/** `past10`: not among the first ten, and the results ended before it could be told how far behind. */
export type Place = Range | "past10";
type Row = typeof positionReading.$inferSelect;
export type Read = Pick<Row, "day" | "rank" | "depth">;

const OUT = PLACES_READ + 1;
/** The best and the worst place a reading allows. Fewer than ten results are all that Google had, so the website is in none. */
const boundsOf = ({ rank, depth }: Read) => (rank !== null ? [rank, rank] : depth !== null && depth > FIRST_TEN && depth < PLACES_READ ? [depth + 1, OUT] : [OUT, OUT]);
/** The range of the middle one of an odd number of readings; one that is absent stands last. */
export function placeOf(days: Read[]): Place {
  const [best, worst] = [0, 1].map((side) => rangeOf(days.map((one) => boundsOf(one)[side]).sort((a, b) => a - b)[(days.length - 1) / 2]));
  return best === worst ? best : "past10";
}

/** The days behind the value of a phrase on a day. */
export const daysBehind = <Day extends Read>(read: Day[], day: string) => read.filter((one) => one.day <= day && one.day > addDays(day, -VALUE_DAYS)).slice(-DAYS_NEEDED);
/** Null: fewer than seven days were read within four weeks. */
export function valueOn(read: Read[], day: string): Place | null {
  const days = daysBehind(read, day);
  return days.length === DAYS_NEEDED ? placeOf(days) : null;
}

export type Median = { day: string; place: Place | null };
/** The value on each day that was read. */
export const mediansOf = (read: Read[]): Median[] =>
  read.map(({ day }, i) => {
    const days = read.slice(Math.max(0, i + 1 - DAYS_NEEDED), i + 1);
    return { day, place: days.length === DAYS_NEEDED && days[0].day > addDays(day, -VALUE_DAYS) ? placeOf(days) : null };
  });

/** What a phrase is held against. `zero`: the days before point zero. `first`: its own first readings. */
export type Baseline = { kind: "zero" | "first"; place: Place; days: number; from: string; to: string };
/** Of an even number the oldest is left out, so that the middle one is a reading. */
function baseline(kind: Baseline["kind"], days: Read[]): Baseline {
  const used = days.length % 2 ? days : days.slice(1);
  return { kind, place: placeOf(used), days: used.length, from: used[0].day, to: used.at(-1)!.day };
}
/** The last three to seven readings of the four weeks before the day of point zero. Null: there are fewer. */
export function beforeZero(read: Read[], zeroDay: string): Baseline | null {
  const days = read.filter(({ day }) => day < zeroDay && day >= addDays(zeroDay, -VALUE_DAYS)).slice(-DAYS_NEEDED);
  return days.length < FEWEST_BEFORE ? null : baseline("zero", days);
}
/**
 * The first seven readings. A change of the website ends the collecting; with too few readings before it for a reference, the
 * collecting starts again after it. Null: they are still collected.
 */
export function firstReadings(read: Read[], changes: string[]): Baseline | null {
  const sorted = changes.toSorted();
  let rest = read;
  while (rest.length) {
    const change = sorted.find((day) => day > rest[0].day);
    const days = rest.slice(0, DAYS_NEEDED).filter(({ day }) => !change || day < change);
    if (days.length === DAYS_NEEDED || (change && days.length >= FEWEST_BEFORE)) return baseline("first", days);
    if (!change) return null;
    rest = rest.filter(({ day }) => day >= change);
  }
  return null;
}

/** The best and the worst range that a place may be. */
const ORDER: Record<Place, [number, number]> = { "1-3": [0, 0], "4-10": [1, 1], "11-20": [2, 2], past10: [2, 3], beyond: [3, 3] };
export const byPlace = (a: Place, b: Place) => ORDER[a][0] - ORDER[b][0] || ORDER[a][1] - ORDER[b][1];
export const inFirstTen = (place: Place | null) => place === "1-3" || place === "4-10";
/** What the headline counts: phrases in the first ten of the results, and in the first three of Maps, which is all that the results show of it. */
export const HIT: Record<(typeof SURFACES)[number], (place: Place | null) => boolean> = { google: inFirstTen, maps: (place) => place === "1-3" };
const sideOf = (now: Place, then: Place) => (ORDER[now][0] > ORDER[then][1] ? "down" : ORDER[now][1] < ORDER[then][0] ? "up" : null);

const FEWEST_HELD = 3;
/** Long enough to count: three values or more, from the first to the last over seven days or more. */
const lasts = (held: Median[]) => held.length >= FEWEST_HELD && held[0].day <= addDays(held.at(-1)!.day, 1 - DAYS_NEEDED);

/** `changed`: the newest values that last are in one other range. `moving`: they are on one side of the reference, and not in one range. */
export type Verdict = { state: "changed" | "moving"; side: "up" | "down" } | { state: "same" };
export function verdictOf(medians: Median[], { place, to }: Baseline): Verdict {
  const after = medians.filter(({ day }) => day > to);
  const from = after.findLastIndex((_, i) => lasts(after.slice(i)));
  if (from < 0) return { state: "same" };
  const last = after.slice(from).map((one) => one.place);
  const side = last[0] ? sideOf(last[0], place) : null;
  if (!side || !last.every((one) => one && sideOf(one, place) === side)) return { state: "same" };
  return { state: last.every((one) => one === last[0]) ? "changed" : "moving", side };
}

/** The day from which a phrase is out of the first ten: it had stayed there long enough to count, and has been out as long. */
export function leftFirstTen(medians: Median[]): string | null {
  const out = medians.findLastIndex(({ place }) => !place || inFirstTen(place)) + 1;
  if (!lasts(medians.slice(out))) return null;
  let start = 0;
  for (let i = 0; i < out; i++) {
    if (!inFirstTen(medians[i].place)) start = i + 1;
    else if (lasts(medians.slice(start, i + 1))) return medians[out].day;
  }
  return null;
}

type Counted = { value: Place | null; baseline: Baseline | null; verdict: Verdict | null };
/** How many phrases stand high enough, now and in the reference: only those that have both are counted, in both. */
export function headlineOf(rows: Counted[], isMeasured: boolean, isHit = HIT.google) {
  const counted = rows.filter(({ value, baseline }) => value && (baseline || !isMeasured));
  const held = (state: "changed" | "moving", side: "up" | "down") => counted.filter(({ verdict }) => verdict?.state === state && verdict.side === side).length;
  return {
    hits: counted.filter(({ value }) => isHit(value)).length,
    of: counted.length,
    few: rows.length - counted.length,
    /** `first`: how many of them have their own first readings for it. */
    before: isMeasured && counted.length ? { hits: counted.filter(({ baseline }) => isHit(baseline!.place)).length, first: counted.filter(({ baseline }) => baseline!.kind === "first").length } : null,
    up: held("changed", "up"),
    down: held("changed", "down"),
    /** On one side of the reference long enough to count, and not yet in one range. */
    wavering: { up: held("moving", "up"), down: held("moving", "down") },
  };
}

/** The headline against point zero. A count that changed says so only when phrases moved that way for good. Null: nothing to hold it against. */
export function movedOf({ hits, of, before, up, down }: ReturnType<typeof headlineOf>): Moved | null {
  if (!before) return null;
  const side = hits > before.hits && up ? "better" : hits < before.hits && down ? "worse" : "same";
  return { then: { hits: before.hits, of }, now: { hits, of }, noise: null, side };
}

export type CourseDay = { day: string; hits: number; of: number; /** Something was read on it. */ isRead: boolean };
/** The headline of each day, from the first that has one. */
export function courseOf(rows: Read[][], from: string, to: string, isHit = HIT.google): CourseDay[] {
  const read = new Set(rows.flatMap((days) => days.map(({ day }) => day)));
  const course: CourseDay[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const values = rows.map((days) => valueOn(days, day)).filter((place) => place !== null);
    if (values.length || course.length) course.push({ day, hits: values.filter(isHit).length, of: values.length, isRead: read.has(day) });
  }
  return course;
}

/** The course without the days on which nothing was to be read. `stored`: every day with a reading or a failed one. */
export const withoutRest = (course: CourseDay[], stored: ReadonlySet<string>, isDue: (day: string) => boolean) => course.filter(({ day }) => stored.has(day) || isDue(day));

export type Rivals = { pages: [string, string]; how: "returned" | "together"; days: number };
const DAYS_TOGETHER = 2;
/**
 * Two of our pages for one phrase, within two weeks: Google went from one to the other and back, or showed both on two days or
 * more. One page that took over from another for good is no rivalry.
 */
export function rivalsOf(read: Pick<Row, "day" | "url" | "otherUrls">[], day: string): Rivals | null {
  const days = read.filter((one) => one.url && one.day <= day && one.day > addDays(day, -WITHIN_DAYS)).map((one) => [one.url!, ...(one.otherUrls ?? [])].map((url) => ({ url, key: pageOf(url) ?? url })));
  const turns = days.map(([best]) => best).filter(({ key }, i, all) => key !== all[i - 1]?.key);
  const back = turns.findLastIndex(({ key }, i) => i > 1 && key === turns[i - 2].key);
  if (back > 0) {
    const pair = [turns[back], turns[back - 1]];
    return { pages: [pair[0].url, pair[1].url], how: "returned", days: days.filter(([best]) => pair.some(({ key }) => key === best.key)).length };
  }
  const together = Map.groupBy(days.flatMap((pages) => pages.flatMap((a, i) => pages.slice(i + 1).map((b) => [a, b].sort((x, y) => x.key.localeCompare(y.key))))), (pair) => pair.map(({ key }) => key).join(" "));
  const [most] = [...together.values()].sort((a, b) => b.length - a.length);
  return most?.length >= DAYS_TOGETHER ? { pages: [most[0][0].url, most[0][1].url], how: "together", days: most.length } : null;
}
