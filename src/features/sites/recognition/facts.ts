import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { isForeignKeyViolation, type Result } from "@/platform/auth/access";
import { db } from "@/platform/db/client";
import { fact, FACT_TYPES, finding, page, run } from "@/platform/db/schema";
import { readingsOf, usable } from "./readings";
import { ownerQuestions } from "./register";

const text = z.string().trim().min(1).max(500);
export const FACT_INPUT = z.object({ type: z.enum(FACT_TYPES), subject: z.string().trim().max(200), value: text, source: z.enum(["owner", "document"]), reference: text, sourceDate: z.iso.date() });

/** The register of a site: every fact that holds now, what does not agree, and what only the owner can answer. */
export async function registerOf(siteId: string) {
  const [facts, [latest]] = await Promise.all([
    db.select({ fact, address: page.address }).from(fact).leftJoin(page, eq(page.id, fact.pageId)).where(and(eq(fact.siteId, siteId), isNull(fact.until))).orderBy(fact.since, fact.id),
    db.select({ id: run.id }).from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "recognition"), eq(run.status, "done"))).orderBy(desc(run.createdAt)).limit(1),
  ]);
  const [readings, findings] = latest ? await Promise.all([readingsOf(latest.id), db.select().from(finding).where(eq(finding.runId, latest.id)).orderBy(finding.createdAt)]) : [[], []];
  const read = readings.filter(usable).length;
  return {
    facts: facts.map((row) => ({ ...row.fact, address: row.address })).sort((a, b) => FACT_TYPES.indexOf(a.type) - FACT_TYPES.indexOf(b.type)),
    findings,
    read,
    all: readings.length,
    questions: ownerQuestions(facts.map((row) => row.fact), read > 0 && read === readings.length),
  };
}

/** Adds what the owner or a document says. It is confirmed by its source. */
export async function addFact(siteId: string, memberId: string, { subject, ...values }: z.infer<typeof FACT_INPUT>): Promise<Result> {
  try {
    await db.insert(fact).values({ siteId, subject: subject || null, ...values, confirmedAt: new Date(), confirmedBy: memberId });
    return { ok: true };
  } catch (error) {
    if (isForeignKeyViolation(error)) return { ok: false, error: "site_gone" };
    throw error;
  }
}

const current = (siteId: string, id: string) => and(eq(fact.id, id), eq(fact.siteId, siteId), isNull(fact.until));
/** Notes that the owner confirms a fact of the site. */
export async function confirmFact(siteId: string, memberId: string, id: string): Promise<Result> {
  const rows = await db.update(fact).set({ confirmedAt: new Date(), confirmedBy: memberId }).where(and(current(siteId, id), isNull(fact.confirmedAt))).returning({ id: fact.id });
  return rows.length ? { ok: true } : { ok: false, error: "fact_changed" };
}
/** Ends a fact that does not hold. It stays in the history. */
export async function closeFact(siteId: string, id: string): Promise<Result> {
  const rows = await db.update(fact).set({ until: new Date() }).where(current(siteId, id)).returning({ id: fact.id });
  return rows.length ? { ok: true } : { ok: false, error: "fact_changed" };
}
