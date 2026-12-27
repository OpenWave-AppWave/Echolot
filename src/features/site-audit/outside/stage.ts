import { and, desc, eq, exists, inArray, ne } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { isEnded } from "@/platform/db/ended-run";
import { OUTSIDE_KINDS, run, siteProbe } from "@/platform/db/schema";
import { sorted } from "../stage";
import { candidateChecks, candidateVerdict, indexChecks, indexVerdict } from "./checks";
import { outsideOf } from "./material";

/** The last measurement that has ended and asked about the surroundings of the website. */
export async function lastWithOutside(siteId: string) {
  const probes = db.select().from(siteProbe).where(and(eq(siteProbe.runId, run.id), inArray(siteProbe.kind, OUTSIDE_KINDS)));
  const [last] = await db.select({ id: run.id, kind: run.kind, createdAt: run.createdAt }).from(run).where(and(eq(run.siteId, siteId), ne(run.kind, "drift"), isEnded(), exists(probes))).orderBy(desc(run.createdAt)).limit(1);
  return last ?? null;
}

/** Stages 1 and 2 as that measurement left them, judged now from what it stored. */
export async function outsideNow(siteId: string) {
  const last = await lastWithOutside(siteId);
  const found = last && (await outsideOf(siteId, last.id));
  if (!found) return null;
  const { outside, proofs } = found;
  const [index, candidate] = [indexChecks(outside), candidateChecks(outside)];
  return { run: last, outside, proofs, index: { checks: sorted(index), ...indexVerdict(index) }, candidate: { checks: sorted(candidate), ...candidateVerdict(outside, candidate) } };
}
