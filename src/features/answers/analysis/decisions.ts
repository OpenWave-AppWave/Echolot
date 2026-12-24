import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { siteAddress } from "@/lib/site-address";
import type { Result } from "@/platform/auth/access";
import { LOOKALIKE_KINDS, PRICE_OWNERS, SOURCE_TYPES, VERDICTS } from "@/platform/db/answer-kinds";
import { db } from "@/platform/db/client";
import { answer, answerReading, answerRuling, answerSource, answerStatement, site, siteLookalike, siteProbe, sourceDomain, statementDecision } from "@/platform/db/schema";
import { statementKey } from "./judged";

// What people say about what was read. It lies beside the readings, so another model or a newer run never takes it away.

/** One claim may stand in many answers, and a person judges it once. */
export const DECISION = z.object({
  statements: z.array(z.object({ answerId: z.uuid(), key: z.string().min(1).max(1000) })).min(1).max(500),
  /** `proposed`: the word of the model again. An owner other than the firm: no fact about the firm, so no verdict. */
  verdict: z.enum([...VERDICTS, "market", "other_firm", "proposed"]),
});
export type Decision = z.infer<typeof DECISION>;

export async function decide(siteId: string, by: string, { statements, verdict }: Decision): Promise<Result> {
  const ids = [...new Set(statements.map(({ answerId }) => answerId))];
  const there = await db.select({ answerId: answerReading.answerId, type: answerStatement.type, quote: answerStatement.quote, value: answerStatement.value }).from(answerStatement).innerJoin(answerReading, eq(answerReading.id, answerStatement.readingId)).where(and(eq(answerReading.siteId, siteId), inArray(answerReading.answerId, ids)));
  const known = new Map(there.map((one) => [`${one.answerId} ${statementKey(one)}`, one.type]));
  const wanted = [...new Map(statements.map((one) => [`${one.answerId} ${one.key}`, one])).entries()];
  const isOwner = (PRICE_OWNERS as readonly string[]).includes(verdict);
  if (wanted.some(([key]) => !known.has(key) || (isOwner && known.get(key) !== "price"))) return { ok: false, error: "statement_changed" };
  await db.transaction(async (tx) => {
    for (const [name, { answerId, key: statement }] of wanted) {
      if (verdict === "proposed") {
        await tx.delete(statementDecision).where(and(eq(statementDecision.answerId, answerId), eq(statementDecision.statement, statement)));
        continue;
      }
      const row = { verdict: isOwner ? null : (verdict as (typeof VERDICTS)[number]), priceOf: known.get(name) !== "price" ? null : isOwner ? (verdict as (typeof PRICE_OWNERS)[number]) : ("firm" as const), by, at: new Date() };
      await tx.insert(statementDecision).values({ answerId, statement, ...row }).onConflictDoUpdate({ target: [statementDecision.answerId, statementDecision.statement], set: row });
    }
  });
  return { ok: true };
}

/** `null` takes the word of a person back, and code decides again. */
export async function rule(siteId: string, by: string, answerId: string, isUs: boolean | null): Promise<Result> {
  const [found] = await db.select({ id: answer.id }).from(answer).where(and(eq(answer.id, answerId), eq(answer.siteId, siteId), eq(answer.state, "valid")));
  if (!found) return { ok: false, error: "answer_gone" };
  if (isUs === null) await db.delete(answerRuling).where(eq(answerRuling.answerId, answerId));
  else await db.insert(answerRuling).values({ answerId, isUs, by }).onConflictDoUpdate({ target: answerRuling.answerId, set: { isUs, by, at: new Date() } });
  return { ok: true };
}

export const LOOKALIKE = z.object({ kind: z.enum(LOOKALIKE_KINDS), value: z.string().trim().min(2).max(200) });
export type Lookalike = z.infer<typeof LOOKALIKE>;
/** More than a firm has namesakes, and few enough to look for in every answer. */
const LOOKALIKES = 50;

export async function addLookalike(siteId: string, by: string, { kind, value: typed }: Lookalike): Promise<Result> {
  const [found] = await db.select({ host: site.host, brand: site.brand, brandVariants: site.brandVariants }).from(site).where(eq(site.id, siteId));
  if (!found) return { ok: false, error: "site_gone" };
  const value = kind === "host" ? siteAddress(typed)?.host : typed;
  if (!value) return { ok: false, error: "address_invalid" };
  // Our own name or website on this list would take away every hit.
  const own = kind === "host" ? found.host === value || found.host.endsWith(`.${value}`) : [found.brand, ...found.brandVariants].some((name) => name?.trim().toLowerCase() === value.toLowerCase());
  if (own) return { ok: false, error: "lookalike_is_us" };
  if ((await db.$count(siteLookalike, eq(siteLookalike.siteId, siteId))) >= LOOKALIKES) return { ok: false, error: "lookalikes_full" };
  await db.insert(siteLookalike).values({ siteId, kind, value, by }).onConflictDoNothing();
  return { ok: true };
}

export async function dropLookalike(siteId: string, { kind, value }: Lookalike): Promise<Result> {
  await db.delete(siteLookalike).where(and(eq(siteLookalike.siteId, siteId), eq(siteLookalike.kind, kind), eq(siteLookalike.value, value)));
  return { ok: true };
}

export const DOMAIN = z.object({ host: z.string().min(3).max(253), type: z.enum(SOURCE_TYPES) });
/** What kind of website a domain is holds for every site, so only one that this site was shown, in an answer or in what Google shows for it, can be corrected. */
export async function typeDomain(siteId: string, memberId: string, { host, type }: z.infer<typeof DOMAIN>): Promise<Result> {
  const [cited] = await db.select({ host: answerSource.host }).from(answerSource).innerJoin(answer, eq(answer.id, answerSource.answerId)).where(and(eq(answer.siteId, siteId), eq(answerSource.host, host))).limit(1);
  const [shown] = cited ? [cited] : await db.select({ id: siteProbe.id }).from(siteProbe).where(and(eq(siteProbe.siteId, siteId), inArray(siteProbe.kind, ["phrase", "google"]), sql`${siteProbe.facts}->'organic' @> ${JSON.stringify([{ host }])}::jsonb`)).limit(1);
  if (!shown) return { ok: false, error: "not_found" };
  const row = { type, typedBy: "member" as const, memberId, modelCallId: null, at: new Date() };
  await db.insert(sourceDomain).values({ host, ...row }).onConflictDoUpdate({ target: sourceDomain.host, set: row });
  return { ok: true };
}
