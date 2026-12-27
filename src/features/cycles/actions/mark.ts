"use server";

import { and, eq, inArray, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Result } from "@/platform/auth/access";
import { requireMember } from "@/platform/auth/session";
import { db, withoutQueryValues } from "@/platform/db/client";
import { siteChange } from "@/platform/db/schema";

const MARK = z.object({ siteId: z.uuid(), ids: z.array(z.uuid()).min(1).max(1000), planned: z.boolean(), note: z.string().trim().max(500) });

/** A member says whether changes of the website were planned; that closes their alerts. `ids`: those the page showed, so that a newer one stays open. */
export async function markChangesAction(siteId: string, ids: string[], planned: boolean, note: string): Promise<Result> {
  const { user } = await requireMember();
  const input = MARK.safeParse({ siteId, ids, planned, note });
  if (!input.success) return { ok: false, error: "input_invalid" };
  const { data } = input;
  // A date that moved alone asks for no decision.
  const marked = await withoutQueryValues(db.update(siteChange).set({ planned: data.planned, note: data.note || null, markedAt: new Date(), markedBy: user.id }).where(and(eq(siteChange.siteId, data.siteId), inArray(siteChange.id, data.ids), ne(siteChange.field, "date"))).returning({ id: siteChange.id }));
  if (!marked.length) return { ok: false, error: "not_found" };
  revalidatePath(`/sites/${data.siteId}`, "layout");
  return { ok: true };
}
