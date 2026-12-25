import { and, desc, gt, inArray, lte } from "drizzle-orm";
import { submitSoon } from "@/features/bing/server";
import { db } from "@/platform/db/client";
import { runEvent, type RunEventType } from "@/platform/db/schema";

/** Who reacts to which stored event, all in this one file, so that the wiring of the app can be read in one place. */
export const REACTIONS: Partial<Record<RunEventType, (siteId: string) => Promise<void>>> = { site_changed: submitSoon };

/**
 * Reacts to what was stored after the event `last`, once for a site, and gives the newest event it has seen. Where to go on is not
 * stored: what happened while no worker ran is found by the hourly planner of each reaction.
 */
export async function react(last: number | null): Promise<number> {
  const [newest] = await db.select({ id: runEvent.id }).from(runEvent).orderBy(desc(runEvent.id)).limit(1);
  const until = newest?.id ?? 0;
  if (last === null || until <= last) return until;
  const found = await db.selectDistinct({ siteId: runEvent.siteId, type: runEvent.type }).from(runEvent).where(and(gt(runEvent.id, last), lte(runEvent.id, until), inArray(runEvent.type, Object.keys(REACTIONS) as RunEventType[])));
  for (const { siteId, type } of found) await REACTIONS[type]!(siteId);
  return until;
}
