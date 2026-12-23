import { desc } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { providerError } from "@/platform/db/schema";

/** Keeps the last error of a provider for the instance card: its code only, never what the provider answered. Best effort. */
export async function noteProviderError(provider: string, code: string) {
  const row = { code: /^\w{1,40}$/.test(code) ? code : "unknown", at: new Date() };
  await db
    .insert(providerError)
    .values({ provider, ...row })
    .onConflictDoUpdate({ target: providerError.provider, set: row })
    .catch(() => console.error(`error of ${provider} not stored`));
}

export const providerErrors = () => db.select().from(providerError).orderBy(desc(providerError.at));
