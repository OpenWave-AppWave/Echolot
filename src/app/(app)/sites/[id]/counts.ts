import { and, eq, inArray } from "drizzle-orm";
import { openWrong } from "@/features/answers";
import { alertsOf } from "@/features/cycles";
import { openTasks } from "@/features/score-report";
import { connectionsLeft, openDisagreements } from "@/features/sites";
import { db, withoutQueryValues } from "@/platform/db/client";
import { pagesOutOfIndex } from "@/platform/db/inspections";
import { run, UNDER_WAY } from "@/platform/db/schema";
import type { Counts } from "@/platform/shell/nav";
import { nextOf } from "./next";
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

/** After a correction was counted in, as the pages do it. */
const tasksNow = async (id: string) => {
  await nextOf(id);
  return openTasks(id);
};

const [wrong, alerts] = [reused<number | null>(15_000), reused<number | null>(15_000)];

/** The wrong statements and the alerts go through whole measurements, and while a run is under way every open page draws again up to once a second: then the last count serves for a while. */
const isUnderWay = async (id: string) => !!(await db.$count(run, and(eq(run.siteId, id), inArray(run.status, [...UNDER_WAY]))));
const wrongNow = async (id: string) => wrong(id, () => openWrong(id), await isUnderWay(id));
const alertsNow = async (id: string) => alerts(id, async () => (await alertsOf(id, roundDeps)).length, await isUnderWay(id));

/** What waits under the items of the menu. */
export async function siteCounts(id: string): Promise<Counts> {
  const [tasks, changes, ai, traffic, facts, connections] = await Promise.all([known("tasks", tasksNow(id)), known("changes", alertsNow(id)), known("ai", wrongNow(id)), known("traffic", pagesOutOfIndex(id)), known("facts", openDisagreements(id)), known("connections", connectionsLeft(id))]);
  return { tasks, changes, ai, traffic, facts, connections };
}
