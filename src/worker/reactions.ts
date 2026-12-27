import { and, desc, gt, inArray, lte } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import { submitSoon } from "@/features/bing/server";
import { checkChanges } from "@/features/cycles/server";
import { db } from "@/platform/db/client";
import { runEvent, type RunEventType } from "@/platform/db/schema";

type Queue = Pick<PgBoss, "send">;
export const CHECK_CHANGES = "check-changes";
/** Who reacts to which stored event, all in this one file, so that the wiring of the app can be read in one place. */
export const REACTIONS: Partial<Record<RunEventType, (boss: Queue, siteId: string) => Promise<unknown>>> = { site_changed: (boss, siteId) => boss.send(CHECK_CHANGES, { siteId }) };

/** What was wrong once is read again so much later. */
const AGAIN_S = 5 * 60;
/** What follows a change, in this order: the page is read again, then search engines are told. Without a site: what no worker checked; the hourly planner tells about it. */
export async function afterChange(boss: Queue, siteId?: string) {
  for (const again of await checkChanges(siteId)) await boss.send(CHECK_CHANGES, { siteId: again }, { startAfter: AGAIN_S });
  if (siteId) await submitSoon(siteId);
}

/**
 * Reacts to what was stored after the event `last`, once for a site, and gives the newest event it has seen. Where to go on is not
 * stored: what happened while no worker ran is found when one starts and by the hourly planner of each reaction.
 */
export async function react(boss: Queue, last: number | null): Promise<number> {
  const [newest] = await db.select({ id: runEvent.id }).from(runEvent).orderBy(desc(runEvent.id)).limit(1);
  const until = newest?.id ?? 0;
  if (last === null || until <= last) return until;
  const found = await db.selectDistinct({ siteId: runEvent.siteId, type: runEvent.type }).from(runEvent).where(and(gt(runEvent.id, last), lte(runEvent.id, until), inArray(runEvent.type, Object.keys(REACTIONS) as RunEventType[])));
  for (const { siteId, type } of found) await REACTIONS[type]!(boss, siteId);
  return until;
}
