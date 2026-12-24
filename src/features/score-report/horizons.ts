import { type Around, isFirst, isQuickWin, lackingIn, type Queued, queueOf } from "./queue";
import { isHeldBack } from "./score";

/** Up to 2 weeks, up to 6 weeks, and work that never ends. */
export const HORIZONS = ["quick", "foundation", "ongoing"] as const;
export type Horizon = (typeof HORIZONS)[number];
/** Reviews, places on other websites and phrases are won month after month. */
export const ONGOING = ["reviews", "cited_sources", "facts_outside", "phrases"];

/** What has to be done before a task makes sense: the funnel has to open, or the page needs its prices and facts. */
export type Waits = "funnel" | "facts" | null;

/** The plan: the queue in its order, cut by how soon each task can be done. */
export function horizonsOf<T extends Queued & { state?: string }>(tasks: T[], around: Around): Record<Horizon, { task: T; waits: Waits }[]> {
  const plan: ReturnType<typeof horizonsOf<T>> = { quick: [], foundation: [], ongoing: [] };
  const facts = lackingIn(tasks.filter(({ state }) => state !== "done"));
  for (const task of queueOf(tasks, around)) {
    const waits = isHeldBack(task.stage, around.stages) ? "funnel" : isFirst(task, facts) ? null : "facts";
    plan[ONGOING.includes(task.matter) ? "ongoing" : !waits && isQuickWin(task, around.stages) ? "quick" : "foundation"].push({ task, waits });
  }
  return plan;
}
