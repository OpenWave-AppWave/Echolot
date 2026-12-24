import { eq, sql } from "drizzle-orm";
import type { Tx } from "@/platform/db/client";
import { questionSet } from "@/platform/db/schema";

/** The sets of a site change one at a time. Take it after the lock on the site. */
export const lockSets = (tx: Tx, siteId: string) => tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`question_set ${siteId}`}, 0))`);
export async function nextVersion(tx: Tx, siteId: string) {
  const [{ last }] = await tx.select({ last: sql<number>`coalesce(max(${questionSet.version}), 0)::int` }).from(questionSet).where(eq(questionSet.siteId, siteId));
  return last + 1;
}
