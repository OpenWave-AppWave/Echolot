"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Result } from "@/platform/auth/access";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { markCorrected } from "@/platform/db/corrected";
import { allow } from "@/platform/net/rate-limit";
import { judgeAgain } from "../outside/judge";

/** After a correction of what a website is, the findings that rest on it are written anew. It reads only what is stored. */
export async function judgeAgainAction(siteId: string): Promise<Result> {
  const { user } = await requireMember();
  const site = z.uuid().safeParse(siteId);
  if (!site.success) return { ok: false, error: "site_gone" };
  if (!allow(`audit-judge:${user.id}`, 600, 3_600_000)) return { ok: false, error: "too_many_attempts" };
  await withoutQueryValues(judgeAgain(site.data));
  await markCorrected(site.data);
  revalidatePath(`/sites/${site.data}`, "layout");
  return { ok: true };
}
