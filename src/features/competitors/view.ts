import { and, eq } from "drizzle-orm";
import { addDays, dayIn } from "@/lib/days";
import { siteAddress } from "@/lib/site-address";
import { db } from "@/platform/db/client";
import { type Change, comparedIn, COMPARED_EVERY, lastComparison, rivalChanges, type RivalChange } from "@/platform/db/rivals";
import { place, runPlan, site } from "@/platform/db/schema";
import { type Deps, firmsOf } from "./step";
import { sheetOf, swapProposal, tableOf } from "./server";
import type { AiByFirm, AiRun } from "./types";

/** The task a change is a reason of. */
type TaskOf = (change: Pick<Change, "kind" | "consequence" | "topicId">) => { id: string } | null;
export type Joined = Pick<Deps, "listingNow" | "adsIn"> & { ai: AiByFirm | null; /** The two newest measurements that can be compared. */ runs: AiRun[]; taskOf: TaskOf };
/** `linkPlaceId`: the website it is about, on the list of places for links. */
export type Shown = RivalChange & { taskId: string | null; linkPlaceId: string | null };

/** Everything the page of competitors shows, from what is stored. Null: there is no such site, or its profile is not confirmed. */
export async function competitorsView(siteId: string, { taskOf, ai, runs, ...reads }: Joined, now = new Date()) {
  const [[about], [cycle], firms, table, last, proposal, places] = await Promise.all([
    db.select({ zone: site.timeZone, confirmedAt: site.confirmedAt, measureSince: site.measureSince, pausedAt: site.autoPausedAt, rivalsSince: site.rivalsSince }).from(site).where(eq(site.id, siteId)),
    db.select({ at: runPlan.startsAt }).from(runPlan).where(and(eq(runPlan.siteId, siteId), eq(runPlan.kind, "cycle"))),
    firmsOf(siteId),
    tableOf(siteId, { ai, ...reads }, now),
    lastComparison(siteId),
    swapProposal(siteId, runs, now),
    db.select({ id: place.id, host: place.host }).from(place).where(eq(place.siteId, siteId)),
  ]);
  if (!about?.confirmedAt || !table) return null;
  const ids = new Set(firms.map(({ id }) => id));
  // The database keeps microseconds, a date of JavaScript does not.
  // Of a firm that left the list nothing is to be done any more. A place that names no firm is about all of them.
  const compared = last ? await comparedIn(last.runId) : [];
  const partsOf = (id: string) => compared.find(({ firmId }) => firmId === id)?.parts ?? [];
  const linkPlaceOf = ({ consequence, url }: RivalChange) => (consequence === "place" && url ? (places.find(({ host }) => host === siteAddress(url)?.host)?.id ?? null) : null);
  const changes = (last ? await rivalChanges(siteId, last.at, new Date(last.at.getTime() + 1)) : []).filter(({ firmIds }) => !firmIds.length || firmIds.some((id) => ids.has(id))).map((one): Shown => ({ ...one, taskId: taskOf(one)?.id ?? null, linkPlaceId: linkPlaceOf(one) }));
  const since = last?.at ?? table.zeroAt;
  const due = since && addDays(dayIn(since, about.zone), COMPARED_EVERY);
  const planned = cycle && dayIn(cycle.at, about.zone);
  const isOn = !!about.measureSince && !about.pausedAt && !!about.rivalsSince;
  return {
    zone: about.zone, firms, ...table, proposal, comparedAt: last?.at ?? null, isOn,
    /** Nothing could be held against an earlier reading, so nothing may be called unchanged. */ isFirst: !firms.some(({ id }) => partsOf(id).length),
    /** Whose website could not be compared. */ missed: last ? firms.filter(({ id, host }) => (host ? !partsOf(id).includes("site") : !partsOf(id).length)).map(({ name }) => name) : [],
    /** The whole measurement repeats itself, so only the yes to competitors is missing. */ isRepeating: !!about.measureSince,
    /** The earliest day of the next comparison. Null: none comes by itself. */
    nextOn: isOn && due ? (planned && planned > due ? planned : due) : null,
    // One that has a task or waits for one goes first, then those that only tell something.
    toDo: changes.filter(({ consequence }) => consequence !== "inform"), toKnow: changes.filter(({ consequence }) => consequence === "inform"),
  };
}
export type View = NonNullable<Awaited<ReturnType<typeof competitorsView>>>;
export { sheetOf };
