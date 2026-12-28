import { and, asc, desc, eq, exists, getTableColumns, inArray, isNotNull, isNull, ne, notInArray, or, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { GOOGLE_KINDS, questionSet, PAID_ROUTINE, REPEATED, run, runEvent, runPlan, runStep, site, siteProbe, siteSource } from "@/platform/db/schema";
import { type FlowRow, flowRows, ROUTINE } from "./flow";
import { lastWorkerReport } from "./status";

export type SiteFlow = { site: typeof site.$inferSelect & { /** A set of questions is approved, so there is something to measure. */ questionsApproved: boolean; /** Search Console and Analytics are each connected, in need of attention or skipped. */ dataSettled: boolean; /** The newest point zero, whatever became of it. */ pointZero: Pick<typeof run.$inferSelect, "id" | "status"> | null }; rows: FlowRow[] };

/** The whole measurement repeats itself, and nothing holds it. */
const repeats = ({ measureSince, autoPausedAt }: Pick<typeof site.$inferSelect, "measureSince" | "autoPausedAt">) => !!measureSince && !autoPausedAt;

/** The flow of these sites, or of all of them. A site that is gone is absent. */
export async function siteFlows(ids?: string[], now = new Date()): Promise<SiteFlow[]> {
  if (ids?.length === 0) return [];
  const approved = db.select().from(questionSet).where(and(eq(questionSet.siteId, sql`"site"."id"`), isNotNull(questionSet.approvedAt)));
  const settled = db.select({ count: sql`count(*)` }).from(siteSource).where(and(eq(siteSource.siteId, sql`"site"."id"`), inArray(siteSource.kind, [...GOOGLE_KINDS]), ne(siteSource.state, "not_connected")));
  const sites = await db.select({ ...getTableColumns(site), questionsApproved: sql<boolean>`${exists(approved)}`, dataSettled: sql<boolean>`(${settled}) = ${GOOGLE_KINDS.length}::bigint` }).from(site).where(ids && inArray(site.id, ids)).orderBy(asc(site.host), asc(site.basePath));
  if (!sites.length) return [];
  const mine = sites.map(({ id }) => id);
  const latest = db.$with("latest").as(db.selectDistinctOn([run.siteId, run.kind]).from(run).where(inArray(run.siteId, mine)).orderBy(run.siteId, run.kind, desc(run.createdAt)));
  const [worker, sources, plans, runs, steps] = await Promise.all([
    lastWorkerReport(),
    db.select().from(siteSource).where(inArray(siteSource.siteId, mine)).orderBy(asc(siteSource.kind)),
    db.select().from(runPlan).where(inArray(runPlan.siteId, mine)),
    db.with(latest).select().from(latest).orderBy(desc(latest.createdAt)),
    db
      .with(latest)
      .select({
        runId: runStep.runId, id: runStep.id, key: runStep.key, platform: runStep.platform, status: runStep.status, done: runStep.done, total: runStep.total,
        usualGapMs: runStep.usualGapMs, errorCode: runStep.errorCode, startedAt: runStep.startedAt,
        lastEventAt: sql<Date | null>`(select ${runEvent.at} from ${runEvent} where ${runEvent.runStepId} = ${runStep.id} order by ${runEvent.id} desc limit 1)`.mapWith(runEvent.at),
      })
      .from(runStep)
      .innerJoin(latest, eq(latest.id, runStep.runId))
      .orderBy(asc(runStep.position)),
  ]);
  return sites.map((one) => ({
    site: { ...one, pointZero: runs.find(({ siteId, kind }) => siteId === one.id && kind === "point_zero") ?? null },
    rows: flowRows(
      {
        // The worker stamps a new site with its next report.
        workerSeenAt: one.workerSeenAt ?? worker?.reportedAt ?? null,
        sources: sources.filter(({ siteId }) => siteId === one.id),
        // One that is held, or was switched off since, is not announced.
        plans: plans.filter(({ siteId, kind }) => siteId === one.id && !(one.autoPausedAt && PAID_ROUTINE.includes(kind)) && !(REPEATED.includes(kind) && !repeats(one))),
        repeats: repeats(one),
        runs: runs.filter(({ siteId }) => siteId === one.id).map((found) => ({ ...found, steps: steps.filter(({ runId }) => runId === found.id) })),
      },
      now,
    ),
  }));
}

/** The newest stored event: read it before the flow, so that a stream started after it misses nothing. */
export async function lastEventId() {
  const [last] = await db.select({ id: runEvent.id }).from(runEvent).orderBy(desc(runEvent.id)).limit(1);
  return last?.id ?? 0;
}

const eventsWithNames = () =>
  db
    .select({ ...getTableColumns(runEvent), runKind: run.kind, key: runStep.key, platform: runStep.platform })
    .from(runEvent)
    .leftJoin(run, eq(run.id, runEvent.runId))
    .leftJoin(runStep, eq(runStep.id, runEvent.runStepId));
export type FlowEvent = Awaited<ReturnType<typeof eventsWithNames>>[number];

/**
 * The last things that happened for a site, the newest first; `stepIds`: only in these steps. Of a look, which every visit
 * starts, only the changes it found: `lastLook` says the rest in one sentence.
 */
export const recentEvents = (siteId: string, limit: number, stepIds?: string[]) =>
  eventsWithNames().where(and(eq(runEvent.siteId, siteId), stepIds ? inArray(runEvent.runStepId, stepIds) : or(isNull(run.kind), notInArray(run.kind, [...ROUTINE]), eq(runEvent.type, "site_changed")))).orderBy(desc(runEvent.id)).limit(limit);

/** The last look at the website that ended: when, how many changes it found, and how many of its pages did not open. */
export async function lastLook(siteId: string) {
  const [last] = await db
    .select({
      id: runEvent.id, at: runEvent.at,
      changes: sql<number>`(select count(*)::int from ${runEvent} e where e.run_id = ${run.id} and e.type = 'site_changed')`,
      pages: db.$count(siteProbe, and(eq(siteProbe.runId, run.id), eq(siteProbe.kind, "page"))),
      closed: db.$count(siteProbe, and(eq(siteProbe.runId, run.id), eq(siteProbe.kind, "page"), or(isNull(siteProbe.statusCode), ne(siteProbe.statusCode, 200), sql`${siteProbe.facts}->>'challenge' = 'true'`))),
      /** Without an earlier reading there was nothing to compare with. */
      compared: sql<boolean>`exists (select 1 from ${siteProbe} p where p.site_id = ${run.siteId} and p.run_id <> ${run.id} and p.kind = 'page' and p.agent = 'browser' and p.facts->>'page' is not null and p.at < ${run.createdAt})`,
    })
    .from(runEvent)
    .innerJoin(run, eq(run.id, runEvent.runId))
    .where(and(eq(runEvent.siteId, siteId), eq(run.kind, "drift"), eq(runEvent.type, "run_finished"), eq(runEvent.code, "done")))
    .orderBy(desc(runEvent.id))
    .limit(1);
  return last ?? null;
}
