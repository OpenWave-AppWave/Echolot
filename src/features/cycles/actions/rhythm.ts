"use server";

import { and, eq, inArray, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Result } from "@/platform/auth/access";
import { requireAdmin } from "@/platform/auth/session";
import { db, withoutQueryValues } from "@/platform/db/client";
import { REPEATED, runPlan, site } from "@/platform/db/schema";

/** Has the whole measurement repeated by itself, which costs money, or no longer. The text of the switch names the paid readings of competitors too, so the same yes is to them. Switched off, what is planned goes at once. */
export async function rhythmAction(siteId: string, on: boolean): Promise<Result> {
  await requireAdmin();
  const input = z.tuple([z.uuid(), z.boolean()]).safeParse([siteId, on]);
  if (!input.success) return { ok: false, error: "site_gone" };
  const [id, value] = input.data;
  const changed = await withoutQueryValues(db.transaction(async (tx) => {
    const found = await tx.update(site).set({ measureSince: value ? sql`coalesce(${site.measureSince}, now())` : null, rivalsSince: value ? sql`coalesce(${site.rivalsSince}, now())` : null }).where(eq(site.id, id)).returning({ id: site.id });
    if (!value) await tx.delete(runPlan).where(and(eq(runPlan.siteId, id), inArray(runPlan.kind, [...REPEATED])));
    return found;
  }));
  if (!changed.length) return { ok: false, error: "site_gone" };
  revalidatePath(`/sites/${id}`, "layout");
  return { ok: true };
}
