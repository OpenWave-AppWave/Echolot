import { addDays, dayIn } from "@/lib/days";
import { localInstant } from "@/lib/local-time";
import type { Tx } from "@/platform/db/client";
import { planRun } from "@/platform/runs/start-run";

/** A reading of the site's Google data is planned; of two times the earlier stays. */
export const planRead = (tx: Pick<Tx, "insert">, siteId: string, startsAt: Date) => planRun(tx, siteId, "google", startsAt);

/** 07:00 of the next day, where the site is. */
export const nextMorning = (zone: string, now = new Date()) => localInstant(addDays(dayIn(now, zone), 1), "07:00", zone);
