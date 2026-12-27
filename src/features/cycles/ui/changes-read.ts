import { and, count, desc, eq, exists, gte, inArray, isNotNull, isNull } from "drizzle-orm";
import type { RoundDeps } from "@/lib/comparison";
import { db } from "@/platform/db/client";
import { changeSubmission, page, run, runPlan, site, siteChange, siteOutage } from "@/platform/db/schema";
import { type Alert, alertsOf, isSeenByAll } from "../alerts";

/** Changes on the page at once. */
const PAGE = 20;
/** Outages that have ended, the last ones. */
const ENDED = 10;
/** One that waits for a decision stands in the list of changes. */
type OtherAlert = Alert & { code: Exclude<Alert["code"], "change"> };

/** The page of changes and alerts. `view` left out: what waits for a decision, or everything when nothing does. Null: no such site. */
export async function changesNow(siteId: string, { view, page: asked }: { view?: "open" | "all"; page: number }, deps: Pick<RoundDeps, "compare">, now: Date) {
  const all = and(eq(siteChange.siteId, siteId), isNotNull(siteChange.field));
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
  const isSent = db.select({ id: changeSubmission.id }).from(changeSubmission).where(and(eq(changeSubmission.siteId, siteId), eq(changeSubmission.channel, "indexnow"), eq(changeSubmission.accepted, true), eq(changeSubmission.pageId, siteChange.pageId), gte(changeSubmission.covers, siteChange.at)));
  // The last decision on the last page leaves that page empty: then the one before it is the last.
  const pages = Math.max(1, Math.ceil((shown === "open" ? open.length : total) / PAGE));
  const number = Math.min(asked, pages);
  const changes = await db
    .select({ id: siteChange.id, at: siteChange.at, field: siteChange.field, before: siteChange.before, after: siteChange.after, address: page.address, planned: siteChange.planned, note: siteChange.note, markedAt: siteChange.markedAt, checked: siteChange.checked, isSent: exists(isSent).mapWith(Boolean) })
    .from(siteChange)
    .leftJoin(page, eq(page.id, siteChange.pageId))
    .where(shown === "open" ? and(all, inArray(siteChange.id, open)) : all)
    .orderBy(desc(siteChange.at), siteChange.id)
    .limit(PAGE)
    .offset((number - 1) * PAGE);
  return { about, alerts: alerts.filter((one): one is OtherAlert => one.code !== "change"), ended, open, shown, total, changes, page: number, pages, isWatched: !!measured, nextLook: look?.at ?? null, failing: failing ?? null };
}
export type ChangeRow = NonNullable<Awaited<ReturnType<typeof changesNow>>>["changes"][number];
