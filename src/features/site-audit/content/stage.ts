import { and, desc, eq, exists, inArray, ne } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { isEnded } from "@/platform/db/ended-run";
import { MEASUREMENTS, run, site, siteProbe } from "@/platform/db/schema";
import { ABOUT_SITE, sorted } from "../stage";
import { citationChecks, citationVerdict, understandingChecks, understandingVerdict } from "./checks";
import { heldNow } from "./held";
import { contentOfRun } from "./material";
import type { Joined } from "./steps";

/** Stages 4 and 5 as the last measurement that has ended left them, judged now from what it stored and what members corrected. `runId`: of this measurement alone, with the contradictions it held itself. */
export async function contentNow(siteId: string, { wrongStatements, openDisagreements }: Joined, runId?: string) {
  const probes = db.select().from(siteProbe).where(and(eq(siteProbe.runId, run.id), eq(siteProbe.kind, "content")));
  const [[about], [last]] = await Promise.all([
    db.select(ABOUT_SITE).from(site).where(eq(site.id, siteId)),
    db.select({ id: run.id, kind: run.kind, createdAt: run.createdAt }).from(run).where(and(eq(run.siteId, siteId), runId ? and(eq(run.id, runId), inArray(run.kind, [...MEASUREMENTS])) : ne(run.kind, "drift"), isEnded(), exists(probes))).orderBy(desc(run.createdAt)).limit(1),
  ]);
  const found = about && last && (await contentOfRun(siteId, last.id));
  if (!found) return null;
  const { proofs, firms } = found;
  const { answers } = found.content;
  const content = { ...found.content, answers: answers && heldNow(answers, { said: await wrongStatements(siteId, last.id, !!runId), disagreements: runId ? answers.disagreements : await openDisagreements(siteId) }) };
  const [understanding, citation] = [understandingChecks(content), citationChecks(content)];
  return { about, run: last, content, proofs, firms, understanding: { checks: sorted(understanding), ...understandingVerdict(content, understanding) }, citation: { checks: sorted(citation), ...citationVerdict(content, citation) } };
}
