"use server";

import { eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Result } from "@/platform/auth/access";
import { requireAdmin } from "@/platform/auth/session";
import { db, withoutQueryValues } from "@/platform/db/client";
import { site } from "@/platform/db/schema";

/** Stops or starts the paid reading that runs by itself. The day it was stopped stays, however often it is stopped again. */
export async function autoReadingsAction(siteId: string, on: boolean): Promise<Result> {
  await requireAdmin();
  const input = z.tuple([z.uuid(), z.boolean()]).safeParse([siteId, on]);
  if (!input.success) return { ok: false, error: "site_gone" };
  const [id, value] = input.data;
  const changed = await withoutQueryValues(db.update(site).set({ autoPausedAt: value ? null : sql`coalesce(${site.autoPausedAt}, now())` }).where(eq(site.id, id)).returning({ id: site.id }));
  if (!changed.length) return { ok: false, error: "site_gone" };
  revalidatePath(`/sites/${id}`, "layout");
  return { ok: true };
}
