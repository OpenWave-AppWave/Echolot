import type { History, RoundDeps, RoundView, TaskMove } from "@/lib/comparison";

/* eslint-disable @typescript-eslint/no-unused-vars -- the bodies are filled next */

/** A round of a site, the newest without `n`. Null: there is none. */
export async function roundOf(siteId: string, n: number | undefined, deps: RoundDeps, now = new Date()): Promise<RoundView | null> {
  return null;
}

/** The figure a task should move, its value today and the day of the check, also for a task of no round. Null: nothing measures it. */
export async function movesOf(siteId: string, taskId: string, deps: RoundDeps, now = new Date()): Promise<TaskMove | null> {
  return null;
}

/** The line over time with point zero, the noise and what happened. Null before point zero is read. */
export async function historyOf(siteId: string, deps: RoundDeps): Promise<History | null> {
  return null;
}
