import { sql } from "drizzle-orm";
import { localInstant } from "@/lib/local-time";
import type { Tx } from "@/platform/db/client";
import { runPlan } from "@/platform/db/schema";
import { addDays, dayIn } from "./days";

/** A reading of the site's Google data is planned; of two times the earlier stays. */
export async function planRead(tx: Tx | typeof import("@/platform/db/client").db, siteId: string, startsAt: Date) {
  await tx.insert(runPlan).values({ siteId, kind: "google", startsAt }).onConflictDoUpdate({ target: [runPlan.siteId, runPlan.kind], set: { startsAt: sql`least(${runPlan.startsAt}, ${startsAt.toISOString()}::timestamptz)` } });
}

/** 07:00 of the next day, where the site is. */
export const nextMorning = (zone: string, now = new Date()) => localInstant(addDays(dayIn(now, zone), 1), "07:00", zone);
