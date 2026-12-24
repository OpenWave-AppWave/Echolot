import { eq } from "drizzle-orm";
import type { AdminStep, Result } from "@/platform/auth/access";
import { db } from "@/platform/db/client";
import { accountEvent, appSetting, user } from "@/platform/db/schema";
import { forgetTrouble, resumeProvider, type Trouble, troubleOf } from "@/platform/providers/errors";
import { PROVIDER } from "./calls";
import { type Balance, keepBalance, lastBalance } from "./costs";
import { currentLogin, sealLogin, serverLogin, SETTING } from "./credentials";
import type { Login } from "./http";

export type Connection = Trouble & {
  /** Where the login comes from; null when there is none that opens. */
  from: "server" | "settings" | null;
  /** Stored in the settings, also when it does not open or one from the server is used instead. */
  stored: { at: Date; by: string | null } | null;
  balance: Balance | null;
};

/** What the settings show. Never the login or the password. */
export async function connection(): Promise<Connection> {
  const [login, [row], trouble, balance] = await Promise.all([
    currentLogin(),
    db.select({ at: appSetting.updatedAt, by: user.name }).from(appSetting).leftJoin(user, eq(user.id, appSetting.updatedById)).where(eq(appSetting.name, SETTING)),
    troubleOf(PROVIDER),
    lastBalance(),
  ]);
  return { from: serverLogin() ? "server" : login ? "settings" : null, stored: row ?? null, ...trouble, balance };
}

/** Stores credentials that were just checked. Work that stood still goes on with them. */
export async function saveLogin(step: AdminStep, login: Login, balance: Balance) {
  const row = { value: sealLogin(login), updatedById: step.id, updatedAt: new Date() };
  await step.tx.insert(appSetting).values({ name: SETTING, ...row }).onConflictDoUpdate({ target: appSetting.name, set: row });
  await step.tx.insert(accountEvent).values({ type: "tool_saved", actorId: step.id, detail: PROVIDER });
  await keepBalance(balance, step.tx);
  await forgetTrouble(step, PROVIDER);
}

export async function removeLogin(step: AdminStep): Promise<Result> {
  const gone = await step.tx.delete(appSetting).where(eq(appSetting.name, SETTING)).returning({ name: appSetting.name });
  if (!gone.length) return { ok: false, error: "not_found" };
  await step.tx.delete(appSetting).where(eq(appSetting.name, "dataforseo_balance"));
  await step.tx.insert(accountEvent).values({ type: "tool_removed", actorId: step.id, detail: PROVIDER });
  return { ok: true };
}

export const resume = (step: AdminStep, seen: string) => resumeProvider(step, PROVIDER, seen);
