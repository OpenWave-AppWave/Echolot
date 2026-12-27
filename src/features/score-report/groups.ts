import { TASK_EFFORTS } from "@/platform/db/schema";
import { TOPIC_CODE } from "./matters";
import type { TaskRow } from "./read";

/** Tasks of one matter as one row. `unit`: what they are counted in. `effort`: the least and the most. `queue`: the places of the first and the last in the queue; null when they are not in it. */
export type TaskGroup<Row extends TaskRow> = { key: string; matter: Row["matter"]; isGuess: boolean; tasks: Row[]; unit: "pages" | "topics" | "services" | "mixed"; effort: [least: Row["effort"], most: Row["effort"]]; queue: [from: number, to: number] | null };

function unitOf({ place, topicId, reasons }: TaskRow): TaskGroup<TaskRow>["unit"] {
  if (topicId || reasons.some(({ code }) => code === TOPIC_CODE)) return "topics";
  if (/^(?:\/|https?:)/i.test(place)) return "pages";
  // Without a place it is about the whole website.
  return place === "" ? "mixed" : "services";
}

/** The tasks by their matter, in the order given: a group stands where its first task stands, and something to check is apart from something to do. `numberOf`: the place of a task in the queue. */
export function groupsOf<Row extends TaskRow>(tasks: Row[], numberOf: (task: Row) => number | undefined = () => undefined): TaskGroup<Row>[] {
  return [...Map.groupBy(tasks, ({ matter, isGuess }) => `${matter}${isGuess ? "?" : ""}`)].map(([key, own]) => {
    const units = new Set(own.map(unitOf));
    const efforts = own.map(({ effort }) => effort).sort((a, b) => TASK_EFFORTS.indexOf(a) - TASK_EFFORTS.indexOf(b));
    const [from, to] = [numberOf(own[0]), numberOf(own.at(-1)!)];
    return { key, matter: own[0].matter, isGuess: own[0].isGuess, tasks: own, unit: units.size === 1 ? [...units][0] : "mixed", effort: [efforts[0], efforts.at(-1)!], queue: from === undefined || to === undefined ? null : [from, to] };
  });
}
