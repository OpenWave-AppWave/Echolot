import { openWrong } from "@/features/answers";
import { openTasks } from "@/features/score-report";
import { connectionsLeft, openDisagreements } from "@/features/sites";
import { withoutQueryValues } from "@/platform/db/client";
import { pagesOutOfIndex } from "@/platform/db/inspections";
import type { Counts } from "@/platform/shell/nav";
import { nextOf } from "./next";

/** A count that could not be read is unknown, never zero, and the page does not fail with it. */
async function known(name: keyof Counts, work: Promise<number | null>) {
  try {
    return (await withoutQueryValues(work)) ?? undefined;
  } catch (error) {
    console.error(`count of ${name} not read (${error instanceof Error ? error.name : "unknown"})`);
  }
}

/** After a correction was counted in, as the pages do it. */
const tasksNow = async (id: string) => {
  await nextOf(id);
  return openTasks(id);
};

/** What waits under the items of the menu. */
export async function siteCounts(id: string): Promise<Counts> {
  const [tasks, ai, traffic, facts, connections] = await Promise.all([known("tasks", tasksNow(id)), known("ai", openWrong(id)), known("traffic", pagesOutOfIndex(id)), known("facts", openDisagreements(id)), known("connections", connectionsLeft(id))]);
  return { tasks, ai, traffic, facts, connections };
}
