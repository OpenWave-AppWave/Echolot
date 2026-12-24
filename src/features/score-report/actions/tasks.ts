"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Result } from "@/platform/auth/access";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { allow } from "@/platform/net/rate-limit";
import { check, CHECK, type Checked } from "../check";
import { decide, DECIDE } from "../decide";

export async function decideTaskAction(siteId: string, input: z.input<typeof DECIDE>): Promise<Result> {
  const { user } = await requireMember();
  const site = z.uuid().safeParse(siteId);
  const asked = DECIDE.safeParse(input);
  if (!site.success || !asked.success) return { ok: false, error: "task_gone" };
  if (!allow(`task-decide:${user.id}`, 600, 3_600_000)) return { ok: false, error: "too_many_attempts" };
  const result = await withoutQueryValues(decide(site.data, user.id, asked.data));
  revalidatePath(`/sites/${site.data}`, "layout");
  return result;
}

/** One look at a site at a time: each reads and parses pages in the one web process. */
const looking = new Set<string>();

/** "Done, check it": reads one thing of the website again, which takes up to a minute. */
export async function checkTaskAction(siteId: string, input: z.input<typeof CHECK>): Promise<Result<{ checked: Checked }>> {
  const { user } = await requireMember();
  const site = z.uuid().safeParse(siteId);
  const asked = CHECK.safeParse(input);
  if (!site.success || !asked.success) return { ok: false, error: "task_gone" };
  if (!allow(`task-check:${user.id}`, 60, 3_600_000)) return { ok: false, error: "too_many_attempts" };
  if (looking.has(site.data)) return { ok: false, error: "check_running" };
  looking.add(site.data);
  try {
    const result = await withoutQueryValues(check(site.data, user.id, asked.data));
    revalidatePath(`/sites/${site.data}`, "layout");
    return result;
  } finally {
    looking.delete(site.data);
  }
}
