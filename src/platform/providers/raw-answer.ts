import { setTimeout as pause } from "node:timers/promises";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { eq } from "drizzle-orm";
import { db, type Tx, withoutQueryValues } from "@/platform/db/client";
import { rawResponse } from "@/platform/db/schema";

const unpack = promisify(gunzip);

/** What a provider answered, as it was, or null when it was already removed. */
export async function readRaw(id: string | null, maxOutputLength: number): Promise<unknown> {
  const [raw] = id ? await db.select({ body: rawResponse.body }).from(rawResponse).where(eq(rawResponse.id, id)) : [];
  return raw ? JSON.parse((await unpack(raw.body, { maxOutputLength })).toString("utf8")) : null;
}

/**
 * Stores how a paid call ended. What was paid for is in memory only until then, so a database that is away for a moment is
 * waited for.
 */
export async function untilStored<T>(store: (tx: Tx) => Promise<T>): Promise<T> {
  for (let tried = 1; ; tried++) {
    try {
      return await withoutQueryValues(db.transaction(store));
    } catch (error) {
      if (tried >= 6) throw error;
      await pause(500 * 2 ** tried);
    }
  }
}
