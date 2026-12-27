import { and, desc, eq, exists, inArray, isNotNull, ne } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { isEnded } from "@/platform/db/ended-run";
import { page, run, site, SITE_KINDS, siteChange, siteProbe } from "@/platform/db/schema";
import { BOTS, type Check, checksOf, closedTo, verdictOf } from "./checks";
import { materialOf } from "./material";

const CHANGES = 10;
/** The most urgent first; within one state the stronger first. */
const STATES: Check["state"][] = ["wrong", "maybe", "access", "unknown", "note", "good"];
const STRENGTHS: Check["strength"][] = ["strong", "medium", "cheap"];
export const sorted = <Code extends string>(checks: Check<Code>[]) => checks.toSorted((a, b) => STATES.indexOf(a.state) - STATES.indexOf(b.state) || STRENGTHS.indexOf(a.strength) - STRENGTHS.indexOf(b.strength));

/** Of the website, for every screen about its stages. */
export const ABOUT_SITE = { timeZone: site.timeZone, language: site.language, host: site.host, basePath: site.basePath, typedAddress: site.typedAddress };

/** Stage 3 as the last measurement that has ended left it, judged now from what it stored. */
export async function stageNow(siteId: string) {
  const probes = db.select().from(siteProbe).where(and(eq(siteProbe.runId, run.id), inArray(siteProbe.kind, SITE_KINDS)));
  const [[about], [last], changes] = await Promise.all([
    db.select(ABOUT_SITE).from(site).where(eq(site.id, siteId)),
    db.select({ id: run.id, kind: run.kind, createdAt: run.createdAt }).from(run).where(and(eq(run.siteId, siteId), ne(run.kind, "drift"), isEnded(), exists(probes))).orderBy(desc(run.createdAt)).limit(1),
    db.select({ id: siteChange.id, at: siteChange.at, field: siteChange.field, before: siteChange.before, after: siteChange.after, address: page.address }).from(siteChange).innerJoin(page, eq(page.id, siteChange.pageId)).where(and(eq(siteChange.siteId, siteId), isNotNull(siteChange.field))).orderBy(desc(siteChange.at), siteChange.id).limit(CHANGES),
  ]);
  if (!about) return null;
  const found = last && (await materialOf(siteId, last.id));
  if (!found) return { about, measured: null, changes };
  const { material, proofs } = found;
  const checks = sorted(checksOf(material));
  const closed = closedTo(material);
  const bots = BOTS.map(({ token, role }) => ({ token, role, closed: closed(token), got: material.bots.find(({ bot }) => bot === token)?.got ?? null }));
  return { about, changes, measured: { run: last, material, proofs, checks, bots, ...verdictOf(material, checks) } };
}
export type Measured = NonNullable<NonNullable<Awaited<ReturnType<typeof stageNow>>>["measured"]>;
