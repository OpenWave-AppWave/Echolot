import { and, count, desc, eq, exists, gte, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { RoundDeps } from "@/lib/comparison";
import { addDays, dayIn } from "@/lib/days";
import { localInstant } from "@/lib/local-time";
import { db } from "@/platform/db/client";
import { type ChangeCheck, changeSubmission, page, run, runPlan, site, siteChange, siteOutage } from "@/platform/db/schema";
import { type Alert, alertsOf, isLate, isSeenByAll } from "../alerts";
import { NOT_LET_IN } from "../uptime";

/** Rows of the list of changes at once. */
const PAGE = 20;
/** Outages that have ended, the last ones. */
const ENDED = 10;
/** Days of the course of changes, today with them. */
const COURSE_DAYS = 28;
/** One that waits for a decision stands in the list of changes. */
type OtherAlert = Alert & { code: Exclude<Alert["code"], "change"> };

/** The page of changes and alerts. `view` left out: what waits for a decision, or everything when nothing does. Null: no such site. */
export async function changesNow(siteId: string, { view, page: asked }: { view?: "open" | "all"; page: number }, deps: Pick<RoundDeps, "compare">, now: Date) {
  const all = and(eq(siteChange.siteId, siteId), isNotNull(siteChange.field));
  const isSent = db.select({ id: changeSubmission.id }).from(changeSubmission).where(and(eq(changeSubmission.siteId, siteId), eq(changeSubmission.channel, "indexnow"), eq(changeSubmission.accepted, true), eq(changeSubmission.pageId, siteChange.pageId), gte(changeSubmission.covers, siteChange.at)));
  const [[about], alerts, [measured], [look], [failing], ended, [{ total }]] = await Promise.all([
    db.select({ timeZone: site.timeZone, language: site.language, probedAt: site.probedAt, probeMs: site.probeMs, measureSince: site.measureSince }).from(site).where(eq(site.id, siteId)),
    alertsOf(siteId, deps, now),
    db.select({ id: run.id }).from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "point_zero"), inArray(run.status, ["done", "partial"]))).limit(1),
    db.select({ at: runPlan.startsAt }).from(runPlan).where(and(eq(runPlan.siteId, siteId), eq(runPlan.kind, "drift"))),
    db.select({ since: siteOutage.since, confirmedAt: siteOutage.confirmedAt, problem: siteOutage.problem, second: siteOutage.second }).from(siteOutage).where(and(eq(siteOutage.siteId, siteId), eq(siteOutage.agent, "browser"), isNull(siteOutage.until))),
    db.select({ id: siteOutage.id, agent: siteOutage.agent, since: siteOutage.since, until: siteOutage.until }).from(siteOutage).where(and(eq(siteOutage.siteId, siteId), isNotNull(siteOutage.confirmedAt), isNotNull(siteOutage.until), isSeenByAll)).orderBy(desc(siteOutage.until), siteOutage.id).limit(ENDED),
    db.select({ total: count() }).from(siteChange).where(all),
  ]);
  if (!about) return null;
  // The same alerts as in the menu: what is open here is what is counted there.
  const open = alerts.flatMap(({ changeId }) => (changeId ? [changeId] : []));
  const shown = view ?? (open.length ? "open" : "all");
  // The texts are read only for the rows that are shown: a group counts every page it holds, wherever the list is cut.
  const rows = await db
    .select({ id: siteChange.id, at: siteChange.at, field: siteChange.field, address: page.address, planned: siteChange.planned, note: siteChange.note, markedAt: siteChange.markedAt, checked: siteChange.checked, isSent: exists(isSent).mapWith(Boolean) })
    .from(siteChange)
    .leftJoin(page, eq(page.id, siteChange.pageId))
    .where(shown === "open" ? and(all, inArray(siteChange.id, open)) : all)
    .orderBy(desc(siteChange.at), siteChange.id);
  const groups = alikeOf(rows, new Set(open), about.timeZone);
  // The last decision on the last page leaves that page empty: then the one before it is the last.
  const pages = Math.max(1, Math.ceil(groups.length / PAGE));
  const number = Math.min(asked, pages);
  const cut = groups.slice((number - 1) * PAGE, number * PAGE);
  const ids = cut.flatMap((group) => group.map(({ id }) => id));
  const texts = new Map((ids.length ? await db.select({ id: siteChange.id, before: siteChange.before, after: siteChange.after }).from(siteChange).where(inArray(siteChange.id, ids)) : []).map((one) => [one.id, one]));
  const isWatched = !!measured;
  const others = alerts.filter((one): one is OtherAlert => one.code !== "change");
  return {
    about, alerts: others, ended, open, shown, total, isWatched, page: number, pages, nextLook: look?.at ?? null, failing: failing ?? null,
    changes: cut.map((group) => group.map((one) => ({ ...one, before: texts.get(one.id)?.before ?? null, after: texts.get(one.id)?.after ?? null }))),
    course: await courseOf(siteId, about.timeZone, now),
    says: saysOf({ isWatched, probedAt: about.probedAt, failing: failing ?? null, waiting: alerts.length }, now),
  };
}
type Seen = NonNullable<Awaited<ReturnType<typeof changesNow>>>;
export type ChangeRow = Seen["changes"][number][number];

/** What the page may say first. That nothing needs attention takes a measurement, a visit of now that got an answer, and no alert; otherwise it says which of these is missing. */
export function saysOf({ isWatched, probedAt, failing, waiting }: { isWatched: boolean; probedAt: Date | null; failing: { confirmedAt: Date | null; problem: string | null; second: string | null } | null; waiting: number }, now: Date) {
  if (!isWatched) return "before";
  const isOld = isLate(probedAt, now);
  if (!isOld && failing?.confirmedAt && failing.second !== "no_block_seen" && failing.problem !== NOT_LET_IN) return "down";
  if (waiting) return "waiting";
  if (isOld) return "late";
  return failing ? (failing.problem === NOT_LET_IN ? "notLetIn" : "failing") : "clear";
}

/** What reading a changed page again said. A new price that the facts do not hold is a question for a person, not a fault of the page. */
export function verdictOf({ checked, isSent }: { checked: ChangeCheck | null; isSent: boolean }) {
  if (!checked || checked.once) return "unread";
  if (checked.ok) return isSent ? "sent" : "good";
  return !checked.stale.length && checked.codes.length > 0 && checked.codes.every((code) => code === "numbers_unregistered") ? "toCheck" : "wrong";
}

type Listed = Pick<typeof siteChange.$inferSelect, "id" | "at" | "field" | "planned" | "note" | "markedAt" | "checked"> & { address: string | null; isSent: boolean };
/** Changes of one kind on one day, on different pages, with the same decision and the same result of the check, are one row; the newest stands first. */
function alikeOf<Row extends Listed>(rows: Row[], open: Set<string>, timeZone: string): Row[][] {
  // A page that changed twice on that day is no second page.
  const times = new Map<string, number>();
  return [...Map.groupBy(rows, (one) => {
    const day = dayIn(one.at, timeZone);
    const spot = `${day} ${one.field} ${one.address}`;
    times.set(spot, (times.get(spot) ?? 0) + 1);
    return JSON.stringify([day, one.field, times.get(spot), open.has(one.id), !!one.markedAt, one.planned, one.note, verdictOf(one), one.checked?.codes, one.checked?.stale]);
  }).values()];
}

/** Changes per day. `count` null: nobody looked on that day, which is not a day without changes. Days before the first look are left out. */
async function courseOf(siteId: string, timeZone: string, now: Date) {
  const today = dayIn(now, timeZone);
  const start = localInstant(addDays(today, 1 - COURSE_DAYS), "00:00", timeZone);
  const [looks, changes] = await Promise.all([
    db.select({ at: run.createdAt }).from(run).where(and(eq(run.siteId, siteId), or(and(eq(run.kind, "drift"), eq(run.status, "done")), and(eq(run.kind, "cycle"), inArray(run.status, ["done", "partial"]))), gte(run.createdAt, start))),
    db.select({ day: sql<string>`to_char(${siteChange.at} at time zone ${timeZone}, 'YYYY-MM-DD')`.as("day"), count: count() }).from(siteChange).where(and(eq(siteChange.siteId, siteId), isNotNull(siteChange.field), gte(siteChange.at, start))).groupBy(sql`day`),
  ]);
  const found = new Map(changes.map((one) => [one.day, one.count]));
  const looked = new Set([...looks.map(({ at }) => dayIn(at, timeZone)), ...found.keys()]);
  const from = [...looked].sort()[0];
  const days: { day: string; count: number | null }[] = [];
  for (let day = from; day && day <= today; day = addDays(day, 1)) days.push({ day, count: looked.has(day) ? (found.get(day) ?? 0) : null });
  // Today is no gap while its look is still to come.
  if (days.at(-1)?.count === null) days.pop();
  return days;
}
