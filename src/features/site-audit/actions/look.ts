"use server";

import { z } from "zod";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { queue } from "@/platform/runs/queue";
import { startLook } from "../look";

/** Nobody asked for it by hand, so nothing is said when it does not start: the page shows what is stored. */
export async function lookAction(siteId: string): Promise<void> {
  await requireMember();
  const site = z.uuid().safeParse(siteId);
  if (!site.success) return;
  const boss = await queue().catch(() => null);
  if (boss) await withoutQueryValues(startLook(boss, site.data));
}
