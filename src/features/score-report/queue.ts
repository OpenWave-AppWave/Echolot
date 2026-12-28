import type { TaskReason } from "@/platform/db/schema";
import { BOT_MATTERS, isOfGroup, TOPIC_CODE } from "./matters";
import type { Proposal } from "./proposals";
import type { StagePoints } from "./rubric";
import { bottleneckOf, isFunnelShut, isHeldBack } from "./score";

/** Never more, however long the queue is. */
const AT_ONCE = 3;
/** On so many platforms assistants cite the website, and then their bots do get in. */
const PLATFORMS = 2;

export type Queued = Pick<Proposal, "matter" | "place" | "stage" | "strength" | "impact" | "effort" | "isGuess" | "reasons">;
export type QueueTask = Queued & { state: "open" | "accepted" };
/** `citedOn`: platforms whose answers cite the website. */
export type Around = { stages: StagePoints[]; citedOn: number };

const EFFORTS = ["s", "m", "l"];
/** A page without prices or facts: its structured data have nothing to say yet. */
const isLacking = ({ code, details }: TaskReason) => code === "no_numbers" || (code === "page_elements" && [details.elements, details.proposed].flat().includes("price"));
const isData = ({ matter }: Queued) => matter.startsWith("data_");
/** Places whose prices or facts are still to be written. */
export const lackingIn = (tasks: Queued[]) => new Set(tasks.filter(({ reasons }) => reasons.some(isLacking)).map(({ place }) => place));
/** Data of a page have to wait for its prices and facts. */
export const isFirst = (one: Queued, facts: Set<string>) => !(isData(one) && facts.has(one.place));

export const isQuickWin = (one: Queued, stages: StagePoints[]) => one.impact >= 2 && one.effort === "s" && one.strength !== "cheap" && !isHeldBack(one.stage, stages);

/** What is asked most first, then what assistants answer without recommending anybody. */
function wantOf({ reasons }: Queued): [number, number] {
  const { vacant } = (reasons.find(({ code }) => code === TOPIC_CODE)?.details ?? {}) as { vacant?: { hits: number; of: number } | null };
  const demands = reasons.flatMap(({ code, details }) => ((code === TOPIC_CODE || isOfGroup(code)) && typeof details.demand === "number" ? [details.demand] : []));
  return [Math.max(-1, ...demands), vacant?.of ? vacant.hits / vacant.of : -1];
}

/**
 * Why the task that leads the list stands above the next one: the first of the keys that order them in which they differ.
 * Null: there is no next one, or that key is not in favour of the first and no sentence would be true.
 */
export function whyFirst(one: QueueTask, next: QueueTask | undefined, stages: StagePoints[]) {
  if (!next) return null;
  const bottleneck = bottleneckOf(stages);
  const narrow = bottleneck.state === "known" ? bottleneck.stage : null;
  const [demand] = wantOf(one);
  const keys = [
    [Number(next.strength === "cheap") - Number(one.strength === "cheap"), null],
    [Number(one.state === "accepted") - Number(next.state === "accepted"), { key: "accepted" }],
    [Number(isQuickWin(one, stages)) - Number(isQuickWin(next, stages)), { key: "quickWin" }],
    [Number(narrow !== null && one.stage === narrow) - Number(narrow !== null && next.stage === narrow), { key: "bottleneck", stage: narrow! }],
    [one.impact - next.impact, { key: "impact" }],
    [EFFORTS.indexOf(next.effort) - EFFORTS.indexOf(one.effort), { key: "effort" }],
    [one.reasons.length - next.reasons.length, { key: "confirmations", count: one.reasons.length }],
    [Number(next.isGuess) - Number(one.isGuess), null],
    [demand - wantOf(next)[0], { key: "demand", count: demand }],
  ] as const;
  const [difference, why] = keys.find(([difference]) => difference !== 0) ?? [0, null];
  return difference > 0 ? why : null;
}

/** The whole queue in its order. */
export function queueOf<T extends Queued>(tasks: T[], { stages, citedOn }: Around): T[] {
  const bottleneck = bottleneckOf(stages);
  const narrow = bottleneck.state === "known" ? bottleneck.stage : null;
  const facts = lackingIn(tasks);
  /** From the first key to the last; the lower number stands higher. */
  const keys = (one: T): number[] => {
    const [demand, vacancy] = wantOf(one);
    return [Number(one.strength === "cheap"), Number(!(isQuickWin(one, stages) && isFirst(one, facts))), Number(narrow === null || one.stage !== narrow), -one.impact, EFFORTS.indexOf(one.effort), -one.reasons.length, Number(one.isGuess), -demand, -vacancy];
  };
  const ranked = tasks.map((one) => ({ one, by: keys(one) })).sort((a, b) => a.by.map((key, i) => key - b.by[i]).find((difference) => difference !== 0) ?? (`${a.one.matter} ${a.one.place}` < `${b.one.matter} ${b.one.place}` ? -1 : 1)).map(({ one }) => one);
  // Data of a page wait for the task that gives the page its prices and facts.
  const waits = (one: T) => isData(one) && facts.has(one.place) && one.strength !== "cheap";
  const ordered = ranked.filter((one) => !waits(one));
  for (const one of ranked.filter(waits)) {
    const behind = Math.max(ordered.findLastIndex(({ place, reasons }) => place === one.place && reasons.some(isLacking)), ordered.findLastIndex((other) => ranked.indexOf(other) < ranked.indexOf(one)));
    ordered.splice(behind + 1, 0, one);
  }
  return yielding(ordered, citedOn);
}

/** Bots that already bring the website to several assistants do get in, whatever a probe says. */
function yielding<T extends Queued>(tasks: T[], citedOn: number): T[] {
  const isBots = ({ matter }: Queued) => BOT_MATTERS.includes(matter);
  if (citedOn < PLATFORMS || !tasks.length || !isBots(tasks[0])) return tasks;
  const other = tasks.find((one) => !isBots(one) && one.strength !== "cheap");
  return other ? [other, ...tasks.filter((one) => one !== other)] : tasks;
}

/** What to do now, at most three. `waiting`: tasks of stages 4 and 5 that make no sense yet, and `isShut` says why. */
export function doNow<T extends QueueTask>(tasks: T[], around: Around): { now: T[]; rest: T[]; waiting: T[]; isShut: boolean } {
  const queue = queueOf(tasks, around);
  const waiting = queue.filter(({ stage }) => isHeldBack(stage, around.stages));
  const ready = queue.filter((one) => !waiting.includes(one));
  const rank = ({ strength, state }: T) => Number(strength === "cheap") * 2 + Number(state !== "accepted");
  const ordered = yielding(ready.toSorted((a, b) => rank(a) - rank(b)), around.citedOn);
  return { now: ordered.slice(0, AT_ONCE), rest: ordered.slice(AT_ONCE), waiting, isShut: isFunnelShut(around.stages) };
}
