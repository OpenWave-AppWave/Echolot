"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Result } from "@/platform/auth/access";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { allow } from "@/platform/net/rate-limit";
import { startTest } from "../test-visit";

/** Begins to wait for a visit of ChatGPT. Any member may; it changes nothing that is measured. */
export async function startTestAction(siteId: string): Promise<Result> {
  const { user } = await requireMember();
  if (!allow(`logs-token:${user.id}`, 20, 15 * 60_000)) return { ok: false, error: "rate_limited" };
  if (!z.uuid().safeParse(siteId).success || !(await withoutQueryValues(startTest(siteId)))) return { ok: false, error: "site_gone" };
  revalidatePath(`/sites/${siteId}`, "layout");
  return { ok: true };
}
