"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Result } from "@/platform/auth/access";
import { requireAdmin } from "@/platform/auth/session";
import { db, withoutQueryValues } from "@/platform/db/client";
import { site } from "@/platform/db/schema";

/** From how many points under point zero the presence in the answers is an alert. */
export async function thresholdAction(siteId: string, points: number): Promise<Result> {
  await requireAdmin();
  const id = z.uuid().safeParse(siteId);
  if (!id.success) return { ok: false, error: "site_gone" };
  const value = z.int().min(1).max(100).safeParse(points);
  if (!value.success) return { ok: false, error: "threshold_out_of_range" };
  const changed = await withoutQueryValues(db.update(site).set({ alertDropPoints: value.data }).where(eq(site.id, id.data)).returning({ id: site.id }));
  if (!changed.length) return { ok: false, error: "site_gone" };
  revalidatePath(`/sites/${id.data}`, "layout");
  return { ok: true };
}
