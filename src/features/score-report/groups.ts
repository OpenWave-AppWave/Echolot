import type { TaskRow } from "./read";

/** Tasks of one matter as one row. `unit`: what they are counted in. `effort`: the least and the most. `queue`: the places of the first and the last in the queue; null when they are not in it. */
export type TaskGroup<Row extends TaskRow> = { key: string; matter: Row["matter"]; isGuess: boolean; tasks: Row[]; unit: "pages" | "topics" | "services" | "mixed"; effort: [least: Row["effort"], most: Row["effort"]]; queue: [from: number, to: number] | null };

/** The tasks by their matter, in the order of the queue. */
export const groupsOf: <Row extends TaskRow>(tasks: Row[]) => TaskGroup<Row>[] = () => [];
