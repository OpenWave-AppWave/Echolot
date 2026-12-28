"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Result } from "@/platform/auth/access";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { allow } from "@/platform/net/rate-limit";
import { chooseGroup } from "./choose";

/** A member takes what the app proposes for a group of phrases, and it becomes a task. */
export async function chooseGroupAction(siteId: string, head: string): Promise<Result> {
  const { user } = await requireMember();
  if (!allow(`phrases:${user.id}`, 120, 3_600_000)) return { ok: false, error: "too_many_attempts" };
  const input = z.tuple([z.uuid(), z.string().min(1).max(200)]).safeParse([siteId, head]);
  if (!input.success) return { ok: false, error: "group_gone" };
  const result = await withoutQueryValues(chooseGroup(input.data[0], user.id, input.data[1]));
  revalidatePath(`/sites/${input.data[0]}`, "layout");
  return result.ok ? { ok: true } : result;
}
