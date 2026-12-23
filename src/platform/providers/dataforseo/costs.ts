import { and, count, eq, gte, sql } from "drizzle-orm";
import { z } from "zod";
import { db, type Tx } from "@/platform/db/client";
import { appSetting, providerCall, run, runStep, site } from "@/platform/db/schema";
import type { Meaning } from "./codes";
import { type Login, send, TransportError } from "./http";
import { judge, openAnswer } from "./verdict";

const BALANCE = "dataforseo_balance";
const FRESH_MS = 10 * 60_000;
/** In US dollars, as the provider keeps it. */
export type Balance = { amount: number; at: Date };
const USER = z.looseObject({ money: z.looseObject({ balance: z.number() }) });

export type LoginCheck = { ok: true; balance: Balance } | { ok: false; code: string; meaning: Meaning };

/** The free call that says whether credentials work, and how much is left. */
export async function checkLogin(login: Login, timeoutMs?: number): Promise<LoginCheck> {
  let received;
  try {
    received = await send(login, "appendix/user_data", { timeoutMs });
  } catch (error) {
    if (error instanceof TransportError) return { ok: false, code: "no_answer", meaning: "passing" };
    throw error;
  }
  const opened = openAnswer(received);
  if (!("tasks" in opened)) return { ok: false, code: opened.code, meaning: opened.meaning };
  const [task] = opened.tasks;
  const user = USER.safeParse(task?.result?.[0]).data;
  if (!task || !user) {
    const { code, meaning } = task ? judge(task, null) : { code: null, meaning: "unknown" as const };
    return { ok: false, code: code ?? "not_understood", meaning };
  }
  return { ok: true, balance: { amount: user.money.balance, at: new Date() } };
}

export async function keepBalance({ amount, at }: Balance, to: Tx | typeof db = db) {
  const row = { value: JSON.stringify({ amount }), updatedAt: at };
  await to.insert(appSetting).values({ name: BALANCE, ...row }).onConflictDoUpdate({ target: appSetting.name, set: row });
}

export async function lastBalance(): Promise<Balance | null> {
  const [row] = await db.select({ value: appSetting.value, at: appSetting.updatedAt }).from(appSetting).where(eq(appSetting.name, BALANCE));
  return row ? { amount: (JSON.parse(row.value) as { amount: number }).amount, at: row.at } : null;
}

/** The balance, at most 10 minutes old, or why it is not known now. An empty one is always read again: it may have been topped up. */
export async function readBalance(login: Login, timeoutMs?: number): Promise<LoginCheck> {
  const last = await lastBalance();
  if (last && last.amount > 0 && Date.now() - last.at.getTime() < FRESH_MS) return { ok: true, balance: last };
  const checked = await checkLogin(login, timeoutMs);
  if (checked.ok) await keepBalance(checked.balance);
  return checked;
}

/** Null when no cost is known: "no data", never nothing. */
const total = sql<string | null>`sum(${providerCall.cost})::text`;
/** One that was not taken cost nothing, unless the provider charged it all the same. */
const counted = sql`(${providerCall.state} <> 'released' or ${providerCall.cost} > 0)`;
/** A call that was made and whose cost nobody knows: the sum is too low by it. */
const unknown = sql<number>`(count(*) filter (where ${providerCall.cost} is null and ${providerCall.state} <> 'released'))::int`;

export type Costs = { since: Date; total: string | null; complete: boolean; sites: { siteId: string | null; brand: string | null; cost: string | null; unknown: number; calls: number }[] };

/** What the provider charged since the first of the month in Warsaw. `siteId` null: lists, checks and sites that were removed. */
export async function monthCosts(now = new Date()): Promise<Costs> {
  const { rows } = await db.execute<{ since: string }>(sql`select to_char((date_trunc('month', ${now.toISOString()}::timestamptz at time zone 'Europe/Warsaw') at time zone 'Europe/Warsaw') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as since`);
  const since = new Date(rows[0].since);
  const made = and(gte(providerCall.createdAt, since), counted);
  const [sites, [all]] = await Promise.all([
    db.select({ siteId: providerCall.siteId, brand: site.brand, cost: total, unknown, calls: count() }).from(providerCall).leftJoin(site, eq(site.id, providerCall.siteId)).where(made).groupBy(providerCall.siteId, site.brand).orderBy(sql`sum(${providerCall.cost}) desc nulls last`),
    db.select({ cost: total, unknown }).from(providerCall).where(made),
  ]);
  return { since, total: all.cost, complete: all.unknown === 0, sites };
}

/** What a run cost at this provider, or null when it asked nothing. */
export async function runCost(runId: string): Promise<{ total: string | null; complete: boolean; at: Date } | null> {
  const [row] = await db.select({ cost: total, unknown, calls: count(), at: sql`min(${providerCall.createdAt})`.mapWith(providerCall.createdAt) }).from(providerCall).innerJoin(runStep, eq(runStep.id, providerCall.runStepId)).innerJoin(run, eq(run.id, runStep.runId)).where(and(eq(run.id, runId), counted));
  return row.calls ? { total: row.cost, complete: row.unknown === 0, at: row.at } : null;
}
