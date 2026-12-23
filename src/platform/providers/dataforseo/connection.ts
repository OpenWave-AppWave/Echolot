import { and, eq, sql } from "drizzle-orm";
import type { AdminStep, Result } from "@/platform/auth/access";
import { db } from "@/platform/db/client";
import { accountEvent, appSetting, providerError, user } from "@/platform/db/schema";
import { PROVIDER } from "./calls";
import { type Balance, keepBalance, lastBalance } from "./costs";
import { currentLogin, sealLogin, serverLogin, SETTING } from "./credentials";
import type { Login } from "./http";

export type Connection = {
  /** Where the login comes from; null when there is none that opens. */
  from: "server" | "settings" | null;
  /** Stored in the settings, also when it does not open or one from the server is used instead. */
  stored: { at: Date; by: string | null } | null;
  /** Work with the provider stands still until somebody acts. */
  paused: { code: string; at: Date } | null;
  lastError: { code: string; at: Date } | null;
  balance: Balance | null;
};

/** What the settings show. Never the login or the password. */
export async function connection(): Promise<Connection> {
  const [login, [row], [error], balance] = await Promise.all([
    currentLogin(),
    db.select({ at: appSetting.updatedAt, by: user.name }).from(appSetting).leftJoin(user, eq(user.id, appSetting.updatedById)).where(eq(appSetting.name, SETTING)),
    db.select().from(providerError).where(eq(providerError.provider, PROVIDER)),
    lastBalance(),
  ]);
  // That there is no login is already said by `from`.
  const shown = error && error.code !== "not_connected" ? { code: error.code, at: error.at } : null;
  return { from: serverLogin() ? "server" : login ? "settings" : null, stored: row ?? null, paused: shown && error.pausedAt ? { code: error.code, at: error.pausedAt } : null, lastError: shown, balance };
}

const goOn = ({ tx }: AdminStep) => tx.delete(providerError).where(eq(providerError.provider, PROVIDER));

/** Stores credentials that were just checked. Work that stood still goes on with them. */
export async function saveLogin(step: AdminStep, login: Login, balance: Balance) {
  const row = { value: sealLogin(login), updatedById: step.id, updatedAt: new Date() };
  await step.tx.insert(appSetting).values({ name: SETTING, ...row }).onConflictDoUpdate({ target: appSetting.name, set: row });
  await step.tx.insert(accountEvent).values({ type: "tool_saved", actorId: step.id, detail: PROVIDER });
  await keepBalance(balance, step.tx);
  await goOn(step);
}

export async function removeLogin(step: AdminStep): Promise<Result> {
  const gone = await step.tx.delete(appSetting).where(eq(appSetting.name, SETTING)).returning({ name: appSetting.name });
  if (!gone.length) return { ok: false, error: "not_found" };
  await step.tx.delete(appSetting).where(eq(appSetting.name, "dataforseo_balance"));
  await step.tx.insert(accountEvent).values({ type: "tool_removed", actorId: step.id, detail: PROVIDER });
  return { ok: true };
}

/** Lets work go on after the reason the person saw; one that came meanwhile stays. */
export async function resume(step: AdminStep, seen: string): Promise<Result> {
  const gone = await step.tx.delete(providerError).where(and(eq(providerError.provider, PROVIDER), eq(providerError.code, seen), sql`${providerError.pausedAt} is not null`)).returning();
  if (!gone.length) return { ok: false, error: "pause_changed" };
  await step.tx.insert(accountEvent).values({ type: "tool_resumed", actorId: step.id, detail: PROVIDER });
  return { ok: true };
}
