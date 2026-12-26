import { and, count, eq, gte, inArray, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { modelCall, providerCall, run, runStep, site } from "@/platform/db/schema";

/** A table of paid calls. The columns used here have the same names in both, so one stands for the other in the types. */
type Calls = typeof providerCall | typeof modelCall;

const sums = (calls: Calls) => ({
  /** Null when no cost is known: "no data", never nothing. */
  cost: sql<string | null>`sum(${calls.cost})::text`,
  /** A call that was made and whose cost nobody knows: the sum is too low by it. */
  unknown: sql<number>`(count(*) filter (where ${calls.cost} is null and ${calls.state} <> 'released'))::int`,
});
/** One that was not taken cost nothing, unless the provider charged it all the same. */
const counted = (calls: Calls) => sql`(${calls.state} <> 'released' or ${calls.cost} > 0)`;

export type Costs = { since: Date; total: string | null; complete: boolean; sites: { siteId: string | null; brand: string | null; cost: string | null; unknown: number; calls: number }[] };

/** What the provider charged since the first of the month in Warsaw. `siteId` null: lists, checks and sites that were removed. */
export async function costsOf(table: Calls, now = new Date()): Promise<Costs> {
  const calls = table as typeof providerCall;
  const { rows } = await db.execute<{ since: string }>(sql`select to_char((date_trunc('month', ${now.toISOString()}::timestamptz at time zone 'Europe/Warsaw') at time zone 'Europe/Warsaw') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as since`);
  const since = new Date(rows[0].since);
  const made = and(gte(calls.createdAt, since), counted(calls));
  const [sites, [all]] = await Promise.all([
    db.select({ siteId: calls.siteId, brand: site.brand, ...sums(calls), calls: count() }).from(calls).leftJoin(site, eq(site.id, calls.siteId)).where(made).groupBy(calls.siteId, site.brand).orderBy(sql`sum(${calls.cost}) desc nulls last`),
    db.select({ ...sums(calls) }).from(calls).where(made),
  ]);
  return { since, total: all.cost, complete: all.unknown === 0, sites };
}

/** What a run cost at this provider, or null when it asked nothing. */
export async function runCostOf(table: Calls, runId: string): Promise<{ total: string | null; complete: boolean; at: Date } | null> {
  const calls = table as typeof providerCall;
  const [row] = await db.select({ ...sums(calls), calls: count(), at: sql`min(${calls.createdAt})`.mapWith(calls.createdAt) }).from(calls).innerJoin(runStep, eq(runStep.id, calls.runStepId)).innerJoin(run, eq(run.id, runStep.runId)).where(and(eq(run.id, runId), counted(calls)));
  return row.calls ? { total: row.cost, complete: row.unknown === 0, at: row.at } : null;
}

/** A sum, and how many calls it leaves out because nobody knows theirs. `sum` null: none is known. */
export type Amount = { sum: number | null; unknown: number };
/** `job`: of a language model its job, of DataForSEO the step of the run that asked. */
export type JobCost = { runId: string; provider: "dataforseo" | "openrouter"; job: string; platform: string | null; calls: number; cost: Amount; tokens: { in: Amount; out: Amount; cached: Amount } | null };

export const addUp = (amounts: Amount[]): Amount => ({
  sum: amounts.some(({ sum }) => sum !== null) ? amounts.reduce((all, { sum }) => all + (sum ?? 0), 0) : null,
  unknown: amounts.reduce((all, { unknown }) => all + unknown, 0),
});

/** What these runs asked and paid for, by job, in the order it was first asked. A job that asked nothing has no row. */
export async function runJobsOf(runIds: string[]): Promise<JobCost[]> {
  if (!runIds.length) return [];
  // A call that cost nothing used no tokens, so their absence is no gap.
  const tokens = (column: typeof modelCall.tokensIn | typeof modelCall.tokensOut | typeof modelCall.tokensCached) =>
    sql<Amount>`json_build_object('sum', sum(${column}), 'unknown', count(*) filter (where ${column} is null and ${modelCall.cost} is distinct from 0 and ${modelCall.state} <> 'released'))`;
  const cost = (calls: Calls) => sql<Amount>`json_build_object('sum', sum(${calls.cost}), 'unknown', count(*) filter (where ${calls.cost} is null and ${calls.state} <> 'released'))`;
  const [asked, read] = await Promise.all([
    db.select({ runId: runStep.runId, job: runStep.key, platform: runStep.platform, calls: count(), cost: cost(providerCall) }).from(providerCall).innerJoin(runStep, eq(runStep.id, providerCall.runStepId)).where(and(inArray(runStep.runId, runIds), counted(providerCall))).groupBy(runStep.runId, runStep.key, runStep.platform).orderBy(sql`min(${runStep.position})`),
    db.select({ runId: runStep.runId, job: modelCall.job, calls: count(), cost: cost(modelCall), in: tokens(modelCall.tokensIn), out: tokens(modelCall.tokensOut), cached: tokens(modelCall.tokensCached) }).from(modelCall).innerJoin(runStep, eq(runStep.id, modelCall.runStepId)).where(and(inArray(runStep.runId, runIds), counted(modelCall))).groupBy(runStep.runId, modelCall.job).orderBy(sql`min(${modelCall.createdAt})`),
  ]);
  return [
    ...asked.map((one) => ({ ...one, provider: "dataforseo" as const, tokens: null })),
    ...read.map(({ in: tokensIn, out, cached, ...one }) => ({ ...one, provider: "openrouter" as const, platform: null, tokens: { in: tokensIn, out, cached } })),
  ];
}
