import { sql } from "drizzle-orm";
import type { Tx } from "@/platform/db/client";
import { runEvent, siteChange } from "@/platform/db/schema";

type NewEvent = Omit<typeof runEvent.$inferInsert, "id" | "at">;

/**
 * The only way to store an event. Ids are given out before a commit, so without the lock a reader who goes on after id N
 * could miss a slower transaction with a lower one. The lock is one for the whole instance and lasts until the commit: call
 * this last in a transaction, after the locks on the site and the run.
 */
export async function appendEvent(tx: Tx, event: NewEvent) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('run_event'))`);
  await tx.insert(runEvent).values(event);
}

/** Stores that the measured website changed, and says so. Whoever reacts to it is listed in src/worker/reactions.ts. */
export async function recordSiteChange(tx: Tx, change: typeof siteChange.$inferInsert, runId?: string) {
  const [{ id }] = await tx.insert(siteChange).values(change).returning({ id: siteChange.id });
  await appendEvent(tx, { siteId: change.siteId, runId, type: "site_changed" });
  return id;
}
