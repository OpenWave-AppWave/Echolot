import { type Around, isQuickWin, type Queued, queueOf } from "./queue";
import { isHeldBack } from "./score";

/** Up to 2 weeks, up to 6 weeks, and work that never ends. */
export const HORIZONS = ["quick", "foundation", "ongoing"] as const;
export type Horizon = (typeof HORIZONS)[number];
/** Reviews, places on other websites and phrases are won month after month. */
export const ONGOING = ["reviews", "cited_sources", "facts_outside", "phrases"];

/** The plan: the queue in its order, cut by how soon each task can be done. `waits`: it makes no sense before the funnel is open. */
export function horizonsOf<T extends Queued>(tasks: T[], around: Around): Record<Horizon, { task: T; waits: boolean }[]> {
  const plan: ReturnType<typeof horizonsOf<T>> = { quick: [], foundation: [], ongoing: [] };
  for (const task of queueOf(tasks, around)) plan[ONGOING.includes(task.matter) ? "ongoing" : isQuickWin(task, around.stages) ? "quick" : "foundation"].push({ task, waits: isHeldBack(task.stage, around.stages) });
  return plan;
}
