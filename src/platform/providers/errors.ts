import { desc, isNotNull, isNull, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { providerError } from "@/platform/db/schema";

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
