import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { isForeignKeyViolation, type Result } from "@/platform/auth/access";
import { db, type Tx } from "@/platform/db/client";
import { fact, FACT_TYPES, finding, page, run, runStep } from "@/platform/db/schema";
import { factKey } from "./claims";
import { readingsOf, usable } from "./readings";
import { ownerQuestions, stillDiffers } from "./register";

const text = z.string().trim().min(1).max(500);
/** The day of the person may have begun before the one of the server. */
const DAY = 86_400_000;
export const FACT_INPUT = z.object({ type: z.enum(FACT_TYPES), subject: z.string().trim().max(200), value: text, source: z.enum(["owner", "document"]), reference: text, sourceDate: z.iso.date().refine((date) => new Date(date).getTime() <= Date.now() + DAY) });

const openFacts = (siteId: string, on: Pick<Tx, "select"> = db) => on.select({ fact, address: page.address }).from(fact).leftJoin(page, eq(page.id, fact.pageId)).where(and(eq(fact.siteId, siteId), isNull(fact.until))).orderBy(fact.since, fact.id);
/** What stands on six pages is one fact with six addresses; the owner's word is another source. */
const sameKey = (one: typeof fact.$inferSelect) => `${one.source} ${factKey(one)}`;

/** The facts that hold now, each once. */
export async function factsOf(siteId: string) {
  return [...Map.groupBy(await openFacts(siteId), (row) => sameKey(row.fact)).values()].map((rows) => {
    const inData = rows.map((row) => row.fact.inStructuredData);
    return {
      ...rows[0].fact,
      addresses: rows.flatMap(({ address }) => address ?? []).sort(),
      confirmedAt: rows.find((row) => row.fact.confirmedAt)?.fact.confirmedAt ?? null,
      inStructuredData: inData.includes(true) ? true : inData.every((one) => one === null) ? null : false,
    };
  });
}

/** What the last run that built the register found, without what somebody has closed since. */
export async function lastRegister(siteId: string) {
  const [latest] = await db.select({ id: run.id }).from(runStep).innerJoin(run, eq(run.id, runStep.runId)).where(and(eq(run.siteId, siteId), eq(run.kind, "recognition"), eq(runStep.key, "build_register"), eq(runStep.status, "done"))).orderBy(desc(run.createdAt)).limit(1);
  if (!latest) return { readings: [], findings: [], isBuilt: false };
  const [readings, findings, open] = await Promise.all([readingsOf(latest.id), db.select().from(finding).where(eq(finding.runId, latest.id)).orderBy(finding.createdAt), openFacts(siteId)]);
  const holds = new Set<string | null>([null, ...open.map((row) => row.fact.id)]);
  const facts = open.map(({ fact: one, address }) => ({ ...one, address }));
  const isHeld = ({ code, details }: (typeof findings)[number]) => {
    const said = details as Parameters<typeof stillDiffers>[1];
    return said.sides.every(({ factId }) => holds.has(factId)) && stillDiffers(code, said, facts);
  };
  return { isBuilt: true, readings, findings: findings.filter(isHeld) };
}

/** How many things the website says in two ways; null when nobody has read its facts yet. */
export async function openDisagreements(siteId: string): Promise<number | null> {
  const { findings, isBuilt } = await lastRegister(siteId);
  return isBuilt ? findings.length : null;
}

/** The register of a site: every fact that holds now, what does not agree, and what only the owner can answer. */
export async function registerOf(siteId: string) {
  const [facts, { readings, findings }] = await Promise.all([factsOf(siteId), lastRegister(siteId)]);
  // A page whose statements nobody could list says nothing about what is missing.
  const read = readings.filter((one) => usable(one)?.droppedClaims != null).length;
  return {
    facts: facts.sort((a, b) => FACT_TYPES.indexOf(a.type) - FACT_TYPES.indexOf(b.type)),
    findings,
    read,
    all: readings.length,
    // What the owner has said is not what the website says.
    questions: ownerQuestions(facts.filter(({ source }) => source === "site"), read > 0 && read === readings.length),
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

/** Changes a fact wherever the website repeats it. */
const change = (siteId: string, id: string, set: Partial<typeof fact.$inferInsert>, unless: (one: typeof fact.$inferSelect) => boolean = () => false) =>
  db.transaction(async (tx): Promise<Result> => {
    const open = (await openFacts(siteId, tx)).map((row) => row.fact);
    const one = open.find((row) => row.id === id);
    const same = one ? open.filter((row) => sameKey(row) === sameKey(one) && !unless(row)) : [];
    const rows = same.length ? await tx.update(fact).set(set).where(and(inArray(fact.id, same.map((row) => row.id)), isNull(fact.until))).returning({ id: fact.id }) : [];
    return rows.length ? { ok: true } : { ok: false, error: "fact_changed" };
  });
/** Notes that the owner confirms a fact of the site. */
export const confirmFact = (siteId: string, memberId: string, id: string) => change(siteId, id, { confirmedAt: new Date(), confirmedBy: memberId }, (one) => one.confirmedAt !== null);
/**
 * A person's pick between confirmed facts: the others end wherever the website repeats them, all at once and only while the
 * picked one still holds, so that two opposite picks cannot end both.
 */
export const pickFact = (siteId: string, keep: string[], close: string[]) =>
  db.transaction(async (tx): Promise<Result> => {
    // The second of two picks waits here, and then reads what the first has left.
    await tx.select({ id: fact.id }).from(fact).where(and(eq(fact.siteId, siteId), isNull(fact.until))).orderBy(fact.id).for("update");
    const open = (await openFacts(siteId, tx)).map((row) => row.fact);
    const kept = open.filter((one) => keep.includes(one.id) && one.confirmedAt);
    if (!kept.length) return { ok: false, error: "fact_changed" };
    const [held, ended] = [new Set(kept.map(sameKey)), new Set(open.filter((one) => close.includes(one.id)).map(sameKey))];
    const ids = open.filter((one) => ended.has(sameKey(one)) && !held.has(sameKey(one))).map((one) => one.id);
    if (!ids.length) return { ok: false, error: "fact_changed" };
    await tx.update(fact).set({ until: new Date() }).where(inArray(fact.id, ids));
    return { ok: true };
  });
/** Ends a fact that does not hold. It stays in the history. */
export const closeFact = (siteId: string, id: string) => change(siteId, id, { until: new Date() });
