import { and, desc, eq, exists, gt, gte, inArray, max } from "drizzle-orm";
import { doNowIds } from "@/features/score-report/server";
import { addDays, dayIn } from "@/lib/days";
import { localInstant } from "@/lib/local-time";
import { db } from "@/platform/db/client";
import { round, run, runPlan, site, siteChange, task } from "@/platform/db/schema";
import { planRun } from "@/platform/runs/start-run";
import { AFTER_CHANGE_DAYS, FROM, roundState } from "./round-state";

/** The whole measurement is repeated so many days after the last one at the latest. */
const AT_MOST_DAYS = 30;

/** The day of the next measurement. `last`: of the last one; `since`: on which the rhythm was switched on, never a day to measure; `change`: of the newest planned change or done task after the last one; `judging`: on which a round that waits is to be judged. */
export function cycleDay(last: string, since: string, change: string | null, judging: string | null = null): string {
  const [due] = [addDays(last, AT_MOST_DAYS), ...(change ? [addDays(change, AFTER_CHANGE_DAYS)] : []), ...(judging ? [judging] : [])].sort();
  const first = addDays(since, 1);
  return due > first ? due : first;
}

/** When the next measurement is due, whether or not that has passed. Null while nothing was measured. */
export async function cycleDue(siteId: string, zone: string, since: Date): Promise<Date | null> {
  // Whatever became of it: one that failed is not paid for again and again.
  const [last] = await db.select({ at: run.createdAt }).from(run).where(and(eq(run.siteId, siteId), inArray(run.kind, ["point_zero", "cycle"]))).orderBy(desc(run.createdAt)).limit(1);
  if (!last) return null;
  const [[change], [work], waiting] = await Promise.all([
    db.select({ at: max(siteChange.at) }).from(siteChange).where(and(eq(siteChange.siteId, siteId), eq(siteChange.planned, true), gt(siteChange.at, last.at))),
    db.select({ at: max(task.doneAt) }).from(task).where(and(eq(task.siteId, siteId), eq(task.state, "done"), gt(task.doneAt, last.at))),
    roundState(siteId),
  ]);
  const newest = Math.max(change.at?.getTime() ?? 0, work.at?.getTime() ?? 0);
  // One that began since then was to judge the round: when it failed, the next one comes in its own time.
  const judging = waiting?.target && waiting.target > last.at ? dayIn(waiting.target, zone) : null;
  return localInstant(cycleDay(dayIn(last.at, zone), dayIn(since, zone), newest ? dayIn(new Date(newest), zone) : null, judging), FROM, zone);
}
/** The next time at which a measurement starts, when the day it was due has passed. */
export const nextStart = (now: Date, zone: string) => [dayIn(now, zone), addDays(dayIn(now, zone), 1)].map((day) => localInstant(day, FROM, zone)).find((at) => at > now)!;

/** Plans the next measurement and the next daily look of every site that has a point zero, and opens its first round. */
export async function planCycles(now = new Date()): Promise<void> {
  const zero = db.select().from(run).where(and(eq(run.siteId, site.id), eq(run.kind, "point_zero"), inArray(run.status, ["done", "partial"])));
  for (const one of await db.select({ id: site.id, zone: site.timeZone, since: site.measureSince, pausedAt: site.autoPausedAt }).from(site).where(exists(zero))) {
    await openFirst(one.id, now);
    await planCycle(one, now);
    await planLook(one, now);
  }
}

/** The first round needs no button: it opens once point zero is scored and there is something to do. */
async function openFirst(siteId: string, now: Date) {
  if (await db.$count(round, eq(round.siteId, siteId))) return;
  const taskIds = await doNowIds(siteId);
  if (taskIds.length) await db.insert(round).values({ siteId, number: 1, taskIds, openedAt: now }).onConflictDoNothing();
}

type Planned = { id: string; zone: string; since: Date | null; pausedAt: Date | null };

async function planCycle({ id, zone, since, pausedAt }: Planned, now: Date) {
  const own = and(eq(runPlan.siteId, id), eq(runPlan.kind, "cycle"));
  if (!since || pausedAt) return void (await db.delete(runPlan).where(own));
  let startsAt = (await cycleDue(id, zone, since))!;
  if (startsAt <= now) {
    const [planned] = await db.select({ at: runPlan.startsAt }).from(runPlan).where(own);
    // Its time has come, and the worker starts it at its next look.
    if (planned && planned.at <= now) return;
    startsAt = nextStart(now, zone);
  }
  // Not `planRun`, which keeps the earlier time: a change that was meant or taken back moves this one both ways.
  await db.insert(runPlan).values({ siteId: id, kind: "cycle", startsAt }).onConflictDoUpdate({ target: [runPlan.siteId, runPlan.kind], set: { startsAt } });
}

/** One look a day, also when the worker was off at six. */
async function planLook({ id, zone }: Planned, now: Date) {
  const today = dayIn(now, zone);
  const looks = await db.$count(run, and(eq(run.siteId, id), eq(run.kind, "drift"), gte(run.createdAt, localInstant(today, "00:00", zone))));
  const morning = localInstant(looks ? addDays(today, 1) : today, FROM, zone);
  await planRun(db, id, "drift", morning > now ? morning : now);
}
