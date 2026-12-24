"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Result } from "@/platform/auth/access";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { markCorrected } from "@/platform/db/corrected";
import { allow } from "@/platform/net/rate-limit";
import { correctCard, CORRECTION } from "../content/correct";

/** Points of a person in place of those the model proposed; null takes them back. */
export async function correctCardAction(siteId: string, input: z.input<typeof CORRECTION>): Promise<Result> {
  const { user } = await requireMember();
  const site = z.uuid().safeParse(siteId);
  const said = CORRECTION.safeParse(input);
  if (!site.success || !said.success) return { ok: false, error: "card_gone" };
  if (!allow(`audit-judge:${user.id}`, 600, 3_600_000)) return { ok: false, error: "too_many_attempts" };
  const isThere = await withoutQueryValues(correctCard(site.data, user.id, said.data));
  if (!isThere) return { ok: false, error: "card_gone" };
  await markCorrected(site.data);
  revalidatePath(`/sites/${site.data}`, "layout");
  return { ok: true };
}
