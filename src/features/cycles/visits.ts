import { and, desc, eq, gt, inArray, isNotNull, lt, notInArray } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { MEASUREMENTS, run, siteChange, siteVisit } from "@/platform/db/schema";
import { alertsOf } from "./alerts";

export type SinceLine = { kind: "needs_you" | "measurement" | "change"; count: number; at: Date; href: string };
export type SinceVisit = { /** Null: the first visit. */ since: Date | null; lines: SinceLine[] };

/** Who comes back sooner is still on the same visit. */
const VISIT_MS = 60 * 60_000;
const newest = (all: Date[]) => new Date(Math.max(...all.map(Number)));

/** What is new on a site since a member last opened it, the most important first: a line of each kind, so never more than five. */
export async function sinceOf(siteId: string, userId: string, now = new Date()): Promise<SinceVisit> {
  const [visit] = await db.select().from(siteVisit).where(and(eq(siteVisit.siteId, siteId), eq(siteVisit.userId, userId)));
  // The visit under way may be stored already.
  const since = visit && (now.getTime() - visit.seenAt.getTime() > VISIT_MS ? visit.seenAt : visit.prevAt);
  if (!since) return { since: null, lines: [] };
  const alerts = await alertsOf(siteId, now);
  const open = alerts.flatMap(({ changeId }) => changeId ?? []);
  const [measured, changes] = await Promise.all([
    db.select({ id: run.id, at: run.finishedAt }).from(run).where(and(eq(run.siteId, siteId), inArray(run.kind, [...MEASUREMENTS]), inArray(run.status, ["done", "partial"]), gt(run.finishedAt, since))).orderBy(desc(run.finishedAt)),
    // One that waits for a decision is in the first line.
    db.select({ at: siteChange.at }).from(siteChange).where(and(eq(siteChange.siteId, siteId), isNotNull(siteChange.field), gt(siteChange.at, since), notInArray(siteChange.id, open))),
  ]);
  const raised = alerts.filter(({ raisedAt }) => raisedAt > since);
  const page = `/sites/${siteId}/changes`;
  return {
    since,
    lines: [
      ...(raised.length ? [{ kind: "needs_you" as const, count: raised.length, at: newest(raised.map(({ raisedAt }) => raisedAt)), href: page }] : []),
      ...(measured.length ? [{ kind: "measurement" as const, count: measured.length, at: measured[0].at!, href: `/sites/${siteId}/runs/${measured[0].id}` }] : []),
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
