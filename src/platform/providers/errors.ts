import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { AdminStep, Result } from "@/platform/auth/access";
import { db } from "@/platform/db/client";
import { accountEvent, providerError } from "@/platform/db/schema";
import { StepError } from "@/platform/runs/steps";

const safeCode = (code: string) => (/^\w{1,40}$/.test(code) ? code : "unknown");

/** Keeps the last error of a provider for the instance card: its code only, never what the provider answered. Best effort. */
export async function noteProviderError(provider: string, code: string) {
  const row = { code: safeCode(code), at: new Date() };
  await db
    .insert(providerError)
    .values({ provider, ...row })
    // The reason of a pause stays until somebody deals with it.
    .onConflictDoUpdate({ target: providerError.provider, set: row, setWhere: isNull(providerError.pausedAt) })
    .catch(() => console.error(`error of ${provider} not stored`));
}

export const providerErrors = () => db.select().from(providerError).orderBy(desc(providerError.at));

/** Nothing asks this provider any more, in the whole instance, until a person deals with the reason. */
export async function pauseProvider(provider: string, code: string) {
  const row = { code: safeCode(code), at: new Date() };
  await db
    .insert(providerError)
    .values({ provider, ...row, pausedAt: row.at })
    .onConflictDoUpdate({ target: providerError.provider, set: { ...row, pausedAt: sql`coalesce(${providerError.pausedAt}, ${row.at.toISOString()}::timestamptz)` } });
}

export const pausedProviders = () => db.select().from(providerError).where(isNotNull(providerError.pausedAt));

/** Pauses the provider and ends what asked it: its step waits for a person. */
export async function stopProvider(provider: string, code: string): Promise<never> {
  await pauseProvider(provider, code);
  throw new StepError("provider", code, provider);
}

export type Trouble = {
  /** Work with the provider stands still until somebody acts. */
  paused: { code: string; at: Date } | null;
  lastError: { code: string; at: Date } | null;
};

/** What the settings show about a provider. What is not set up yet is said there by itself. */
export async function troubleOf(provider: string): Promise<Trouble> {
  const [error] = await db.select().from(providerError).where(eq(providerError.provider, provider));
  if (!error || ["not_connected", "model_not_chosen"].includes(error.code)) return { paused: null, lastError: null };
  return { paused: error.pausedAt && { code: error.code, at: error.pausedAt }, lastError: { code: error.code, at: error.at } };
}

/** New credentials: work that stood still goes on with them. */
export const forgetTrouble = ({ tx }: AdminStep, provider: string) => tx.delete(providerError).where(eq(providerError.provider, provider));

/** Lets work go on after the reason the person saw; one that came meanwhile stays. */
export async function resumeProvider(step: AdminStep, provider: string, seen: string): Promise<Result> {
  const gone = await step.tx.delete(providerError).where(and(eq(providerError.provider, provider), eq(providerError.code, seen), isNotNull(providerError.pausedAt))).returning();
  if (!gone.length) return { ok: false, error: "pause_changed" };
  await step.tx.insert(accountEvent).values({ type: "tool_resumed", actorId: step.id, detail: provider });
  return { ok: true };
}
