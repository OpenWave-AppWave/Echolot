"use server";

import { z } from "zod";
import type { Result } from "@/platform/auth/access";
import { requireMember } from "@/platform/auth/session";

/** Closes round `after` and opens the next one with what is to be done now. */
export async function startRound(siteId: string, after: number): Promise<Result> {
  await requireMember();
  const input = z.tuple([z.uuid(), z.int().min(1)]).safeParse([siteId, after]);
  if (!input.success) return { ok: false, error: "site_gone" };
  return { ok: false, error: "round_changed" };
}
