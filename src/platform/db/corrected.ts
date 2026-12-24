import { eq } from "drizzle-orm";
import { db } from "./client";
import { site } from "./schema";

/** A member corrected something a result rests on: the last run is scored again before it is shown next. */
export async function markCorrected(siteId: string) {
  await db.update(site).set({ correctedAt: new Date() }).where(eq(site.id, siteId));
}
