"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { adminChange, type Result } from "@/platform/auth/access";
import { requireAdmin, signedIn } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { raiseReadingLimit, READING_LIMIT } from "@/platform/runs/reading-limit";

/** Lets a run that stopped at its limit spend more. The worker goes on by itself. */
export async function raiseLimitAction(siteId: string, runId: string, limit: number): Promise<Result> {
  const session = await requireAdmin();
  const of = z.object({ siteId: z.uuid(), runId: z.uuid() }).safeParse({ siteId, runId });
  if (!of.success) return { ok: false, error: "run_changed" };
  const amount = READING_LIMIT.safeParse(limit);
  if (!amount.success) return { ok: false, error: "limit_out_of_range" };
  const result = await withoutQueryValues(adminChange(signedIn(session), { password: null }, (step) => raiseReadingLimit(step, { ...of.data, limit: amount.data })));
  if (result.ok) revalidatePath(`/sites/${of.data.siteId}`, "layout");
  return result;
}
