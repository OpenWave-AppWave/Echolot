"use server";

import { and, eq, isNotNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Result } from "@/platform/auth/access";
import { requireMember } from "@/platform/auth/session";
import { db, withoutQueryValues } from "@/platform/db/client";
import { SERVES_PLACE } from "@/platform/db/listing";
import { site } from "@/platform/db/schema";
import { allow } from "@/platform/net/rate-limit";
import { queue } from "@/platform/runs/queue";
import { startRun } from "@/platform/runs/start-run";

const PAID_RUNS = 20;
const HOUR = 3_600_000;

/** Reads the listing and its reviews now, and every week from then on. A paid run, so a person starts it only so often. */
export async function readListingAction(siteId: string): Promise<Result> {
  const { user } = await requireMember();
  const id = z.uuid().safeParse(siteId);
  if (!id.success) return { ok: false, error: "site_gone" };
  if (!allow(`site-read:${user.id}`, PAID_RUNS, HOUR)) return { ok: false, error: "too_many_attempts" };
  const boss = await queue().catch(() => null);
  if (!boss) return { ok: false, error: "queue_unavailable" };
  const result = await withoutQueryValues((async () => {
    const [found] = await db.select({ id: site.id }).from(site).where(and(eq(site.id, id.data), isNotNull(site.confirmedAt), SERVES_PLACE));
    return found ? startRun(boss, { siteId: found.id, kind: "listing" }) : ({ ok: false, error: "site_gone" } as const);
  })());
  revalidatePath(`/sites/${id.data}`, "layout");
  return result.ok ? { ok: true } : result;
}
