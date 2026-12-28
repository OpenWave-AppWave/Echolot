import { alertsOf } from "@/features/cycles";
import { tasksOfNow } from "@/features/score-report";
import { withoutQueryValues } from "@/platform/db/client";
import type { Counts } from "@/platform/shell/nav";
import { nextOf, roundNow } from "./next";
import { roundDeps } from "./round-deps";

/** A count that could not be read is unknown, never zero, and the page does not fail with it. */
async function known(name: keyof Counts, work: Promise<number | null>) {
  try {
    return (await withoutQueryValues(work)) ?? undefined;
  } catch (error) {
    console.error(`count of ${name} not read (${error instanceof Error ? error.name : "unknown"})`);
  }
}

/** Those of the panel beside the figures, after a correction was counted in, as the pages do it. */
const tasksNow = async (id: string) => {
  await nextOf(id);
  return tasksOfNow(id, await roundNow(id));
};

/** What waits under the items of the menu. */
export async function siteCounts(id: string): Promise<Counts> {
  const [tasks, changes] = await Promise.all([known("tasks", tasksNow(id)), known("changes", alertsOf(id, roundDeps).then(({ length }) => length))]);
  return { tasks, changes };
}
