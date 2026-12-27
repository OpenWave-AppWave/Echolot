import { headers } from "next/headers";
import { alertsOf } from "@/features/cycles";
import { tasksOfNow } from "@/features/score-report";
import type { Compared, RoundDeps } from "@/lib/comparison";
import { withoutQueryValues } from "@/platform/db/client";
import type { Counts } from "@/platform/shell/nav";
import { nextOf, roundNow } from "./next";
import { reused } from "./reused";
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

/** Comparing goes through whole measurements, and every page of a site asks for it, while a run is under way up to once a second: open pages share one comparison and it serves for a while. What else makes an alert is cheap and read each time. */
const compared = reused<Compared>(15_000);
async function alertsNow(id: string) {
  // A member who corrects something gets the page back within that request: there everything is compared again, and the next pages have it.
  const isAction = (await headers()).has("next-action");
  const compare: RoundDeps["compare"] = (siteId, base, run) => compared(`${siteId} ${base} ${run}`, () => roundDeps.compare(siteId, base, run), !isAction);
  return (await alertsOf(id, { compare })).length;
}

/** What waits under the items of the menu. */
export async function siteCounts(id: string): Promise<Counts> {
  const [tasks, changes] = await Promise.all([known("tasks", tasksNow(id)), known("changes", alertsNow(id))]);
  return { tasks, changes };
}
