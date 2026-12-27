import { and, asc, desc, eq, exists, inArray } from "drizzle-orm";
import { addDays, dayIn } from "@/lib/days";
import { localInstant } from "@/lib/local-time";
import { pageKey } from "@/lib/own-address";
import { db } from "@/platform/db/client";
import { isEnded } from "@/platform/db/ended-run";
import { type ChangedPage, pageReads } from "@/platform/db/page-read";
import { answer, page, round, run, site, task, taskDecision, topicAnswer } from "@/platform/db/schema";

// Where a round stands. Only its tasks are stored: the rest follows from what was decided about them and what was measured since.

/** When a planned measurement starts. */
export const FROM = "06:00";
/** Assistants have to read a changed page again, so a change is judged so many days after it, and once more when nobody was seen reading it. */
export const AFTER_CHANGE_DAYS = 14;
const LAST_DAYS = 28;

export type Measured = { id: string; isZero: boolean; at: Date; finishedAt: Date | null };
/** Point zero and every repeated measurement that ended with answers, the oldest first. */
export async function measuredRuns(siteId: string): Promise<Measured[]> {
  const rows = await db
    .select({ id: run.id, kind: run.kind, at: run.createdAt, finishedAt: run.finishedAt })
    .from(run)
    .where(and(eq(run.siteId, siteId), inArray(run.kind, ["point_zero", "cycle"]), isEnded(), exists(db.select().from(answer).where(eq(answer.runId, run.id)))))
    .orderBy(asc(run.createdAt));
  const zero = rows.findIndex(({ kind }) => kind === "point_zero");
  return zero < 0 ? [] : rows.slice(zero).map(({ kind, ...one }) => ({ ...one, isZero: kind === "point_zero" }));
}

type Task = typeof task.$inferSelect;
type Decision = typeof taskDecision.$inferSelect;
export type Closing = { how: "done" | "dismissed" | "gone"; at: Date };

/** How a task left the round, as it was known at a moment. Null: it is still to be done. A measurement that sees the matter again does not open it here; a member does. */
export function closingOf(one: Task, decisions: Decision[], openedAt: Date, until: Date | null): Closing | null {
  let closed: Closing | null = null;
  for (const { taskId, kind, at, by, result } of decisions) {
    if (taskId !== one.id || at <= openedAt || (until && at >= until)) continue;
    if (kind === "done" || (kind === "checked" && result?.isDone === true)) closed = { how: "done", at };
    else if (kind === "dismissed") closed = { how: "dismissed", at };
    else if (kind === "reopened" && by) closed = null;
  }
  if (closed) return closed;
  if (one.goneAt && one.goneAt > openedAt && (!until || one.goneAt < until)) return { how: "gone", at: one.goneAt };
  // It was open when the round took it, so a decision of the same moment belongs to the round.
  if (!until && (one.state === "done" || one.state === "dismissed")) return { how: one.state, at: one.doneAt ?? openedAt };
  return null;
}

/** Whether a measurement still saw the matter after it was done. `until`: when the next one began. */
function isStillThere(one: Task, { how, at }: Closing, decisions: Decision[], until: Date | null) {
  const again = decisions.findLast((other) => other.taskId === one.id && other.kind === "reopened" && !other.by && other.at > at && (!until || other.at < until));
  return how === "done" && !!again && !(one.goneAt && one.goneAt > again.at && (!until || one.goneAt < until));
}

const isAddress = (place: unknown): place is string => typeof place === "string" && /^(?:\/|https?:)/i.test(place);
const TITLES = ["title", "reindex"];

export type RoundPart = { task: Task; closed: Closing | null; isStillThere: boolean; /** The pages it changed, as `pageKey` writes them. Empty: it is about no page, or nobody knows which. */ pages: string[] };
/** A measurement that comes late enough to judge the round. `unread`: tasks whose pages nobody was seen reading again before it. */
type Look = { run: Measured; parts: RoundPart[]; unread: Set<string>; isLast: boolean };

export const lastDone = (parts: Pick<RoundPart, "closed">[]) => {
  const all = parts.flatMap(({ closed }) => (closed?.how === "done" ? [closed.at.getTime()] : []));
  return all.length ? new Date(Math.max(...all)) : null;
};
/** Each changed page once, with its last change. */
export function changedPages(parts: RoundPart[]): ChangedPage[] {
  const pages = new Map<string, ChangedPage>();
  for (const { task: { matter }, closed, pages: its } of parts) {
    if (closed?.how !== "done") continue;
    for (const key of its) {
      const before = pages.get(key);
      pages.set(key, { page: key, at: before && before.at > closed.at ? before.at : closed.at, isTitle: TITLES.includes(matter) || !!before?.isTitle });
    }
  }
  return [...pages.values()];
}

/** A round of a site, the newest without `n`. Null: there is none. */
export async function roundState(siteId: string, n?: number) {
  const [[about], [newest]] = await Promise.all([
    db.select({ zone: site.timeZone, host: site.host, since: site.measureSince, pausedAt: site.autoPausedAt }).from(site).where(eq(site.id, siteId)),
    db.select().from(round).where(eq(round.siteId, siteId)).orderBy(desc(round.number)).limit(1),
  ]);
  if (!about || !newest) return null;
  const [own] = n === undefined || n === newest.number ? [newest] : await db.select().from(round).where(and(eq(round.siteId, siteId), eq(round.number, n)));
  if (!own) return null;
  const [rows, decisions, runs] = await Promise.all([
    db.select({ task, address: page.address }).from(task).leftJoin(page, eq(page.id, task.pageId)).where(and(eq(task.siteId, siteId), inArray(task.id, own.taskIds))),
    db.select().from(taskDecision).where(inArray(taskDecision.taskId, own.taskIds)).orderBy(asc(taskDecision.at), asc(taskDecision.id)),
    measuredRuns(siteId),
  ]);
  const topics = rows.flatMap((one) => one.task.topicId ?? []);
  const answered = topics.length && runs.length ? await db.select({ runId: topicAnswer.runId, topicId: topicAnswer.topicId, address: page.address }).from(topicAnswer).innerJoin(page, eq(page.id, topicAnswer.pageId)).where(and(inArray(topicAnswer.topicId, topics), inArray(topicAnswer.runId, runs.map(({ id }) => id)))) : [];
  const { openedAt, closedAt } = own;
  /** The tasks as they stood at a moment, in the order the round took them. `runId`: the measurement that says which page answers a question. */
  const partsAt = (until: Date | null, next: Date | null, runId: string | undefined): RoundPart[] =>
    own.taskIds.flatMap((id) => {
      const found = rows.find((one) => one.task.id === id);
      if (!found) return [];
      const { task: one, address } = found;
      const closed = closingOf(one, decisions, openedAt, until);
      const places = one.place === "" || one.area === "off_site" ? [] : [one.place, address, ...one.reasons.flatMap(({ details }) => (Array.isArray(details.routes) ? (details.routes as unknown[]) : [])), answered.find((other) => other.runId === runId && other.topicId === one.topicId)?.address];
      return [{ task: one, closed, isStillThere: !!closed && isStillThere(one, closed, decisions, next), pages: [...new Set(places.filter(isAddress).flatMap((place) => pageKey(place, about.host) ?? []))] }];
    });
  const dueOn = (parts: RoundPart[], days: number) => {
    const last = lastDone(parts);
    return last && localInstant(addDays(dayIn(last, about.zone), days), FROM, about.zone);
  };

  let judged: Look | null = null;
  let early: Look | null = null;
  for (const [i, one] of runs.entries()) {
    if (one.isZero || one.at <= openedAt || (closedAt && one.at >= closedAt)) continue;
    const parts = partsAt(one.at, runs[i + 1]?.at ?? closedAt, one.id);
    const [first, last] = [dueOn(parts, AFTER_CHANGE_DAYS), dueOn(parts, LAST_DAYS)];
    if (!first || one.at < first || parts.some(({ closed }) => !closed)) continue;
    const reads = Object.values(await pageReads(siteId, changedPages(parts), one.finishedAt ?? one.at));
    const unread = new Set(parts.filter((part) => part.closed?.how === "done" && !part.isStillThere && part.pages.length > 0 && !part.pages.some((key) => reads.some((seen) => seen?.has(key)))).map((part) => part.task.id));
    const look = { run: one, parts, unread, isLast: one.at >= last! };
    if (look.isLast || !unread.size) {
      judged = look;
      break;
    }
    early = look;
  }

  const parts = judged?.parts ?? partsAt(closedAt, null, runs.at(-1)?.id);
  const isOver = parts.every(({ closed }) => closed);
  const first = dueOn(parts, AFTER_CHANGE_DAYS);
  const state: "doing" | "waiting" | "judged" = judged || closedAt || (isOver && !first) ? "judged" : isOver ? "waiting" : "doing";
  // One that came before a task was done again judges nothing any more.
  if (state !== "waiting" || (early && early.run.at < first!)) early = null;
  return {
    ...own, about, newest: newest.number, state, parts, judged, early, runs,
    /** When the measurement that a waiting round needs may start. */
    target: state === "waiting" ? (early ? dueOn(parts, LAST_DAYS) : first) : null,
  };
}
export type RoundState = NonNullable<Awaited<ReturnType<typeof roundState>>>;
