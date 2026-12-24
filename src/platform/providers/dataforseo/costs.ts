import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, type Tx } from "@/platform/db/client";
import { appSetting, providerCall } from "@/platform/db/schema";
import { costsOf, runCostOf } from "@/platform/providers/costs";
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

export const monthCosts = (now?: Date) => costsOf(providerCall, now);
export const runCost = (runId: string) => runCostOf(providerCall, runId);
