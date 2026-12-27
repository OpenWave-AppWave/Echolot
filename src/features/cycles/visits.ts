import { and, desc, eq, gt, inArray, isNotNull, lt, notInArray } from "drizzle-orm";
import type { RoundDeps } from "@/lib/comparison";
import { db } from "@/platform/db/client";
import { MEASUREMENTS, run, siteChange, siteOutage, siteVisit } from "@/platform/db/schema";
import { alertsOf, isSeenByAll } from "./alerts";

export type SinceLine = { kind: "needs_you" | "outage" | "failed" | "measurement" | "change"; count: number; /** Of an outage: when it began. */ from?: Date; at: Date; href: string };
export type SinceVisit = { /** Null: the first visit. */ since: Date | null; lines: SinceLine[] };

/** Who comes back sooner is still on the same visit. */
const VISIT_MS = 60 * 60_000;
const newest = (all: Date[]) => new Date(Math.max(...all.map(Number)));

/** What is new on a site since a member last opened it, the most important first: a line of each kind, so never more than five. */
export async function sinceOf(siteId: string, userId: string, deps: Pick<RoundDeps, "compare">, now = new Date()): Promise<SinceVisit> {
  const [visit] = await db.select().from(siteVisit).where(and(eq(siteVisit.siteId, siteId), eq(siteVisit.userId, userId)));
  // The visit under way may be stored already.
  const since = visit && (now.getTime() - visit.seenAt.getTime() > VISIT_MS ? visit.seenAt : visit.prevAt);
  if (!since) return { since: null, lines: [] };
  const alerts = await alertsOf(siteId, deps, now);
  const open = alerts.flatMap(({ changeId }) => changeId ?? []);
  const [ended, outages, changes] = await Promise.all([
    db.select({ id: run.id, kind: run.kind, status: run.status, at: run.finishedAt }).from(run).where(and(eq(run.siteId, siteId), inArray(run.kind, [...MEASUREMENTS]), inArray(run.status, ["done", "partial", "failed"]), gt(run.finishedAt, since))).orderBy(desc(run.finishedAt)),
    // One that goes on is in the first line.
    db.select({ from: siteOutage.since, at: siteOutage.until }).from(siteOutage).where(and(eq(siteOutage.siteId, siteId), eq(siteOutage.agent, "browser"), isNotNull(siteOutage.confirmedAt), gt(siteOutage.until, since), isSeenByAll)).orderBy(desc(siteOutage.until)),
    // One that waits for a decision is in the first line.
    db.select({ at: siteChange.at }).from(siteChange).where(and(eq(siteChange.siteId, siteId), isNotNull(siteChange.field), gt(siteChange.at, since), notInArray(siteChange.id, open))),
  ]);
  const raised = alerts.filter(({ raisedAt }) => raisedAt > since);
  const failed = ended.filter(({ status }) => status === "failed");
  const measured = ended.filter(({ status }) => status !== "failed");
  const page = `/sites/${siteId}/changes`;
  return {
    since,
    lines: [
      ...(raised.length ? [{ kind: "needs_you" as const, count: raised.length, at: newest(raised.map(({ raisedAt }) => raisedAt)), href: page }] : []),
      ...(outages.length ? [{ kind: "outage" as const, count: outages.length, from: outages[0].from, at: outages[0].at!, href: page }] : []),
      ...(failed.length ? [{ kind: "failed" as const, count: failed.length, at: failed[0].at!, href: `/sites/${siteId}/cost` }] : []),
      ...(measured.length ? [{ kind: "measurement" as const, count: measured.length, at: measured[0].at!, /* Only point zero has a report. */ href: measured[0].kind === "point_zero" ? `/sites/${siteId}/runs/${measured[0].id}` : `/sites/${siteId}/ai` }] : []),
      ...(changes.length ? [{ kind: "change" as const, count: changes.length, at: newest(changes.map(({ at }) => at)), href: `${page}?view=all` }] : []),
    ],
  };
}

/** Stores that a member opened the site. */
export async function markVisit(siteId: string, userId: string, now = new Date()): Promise<void> {
  await db
    .insert(siteVisit)
    .values({ siteId, userId, seenAt: now })
    .onConflictDoUpdate({ target: [siteVisit.siteId, siteVisit.userId], set: { prevAt: siteVisit.seenAt, seenAt: now }, setWhere: lt(siteVisit.seenAt, new Date(now.getTime() - VISIT_MS)) });
}
