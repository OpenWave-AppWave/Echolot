"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { recommendedRuns } from "@/features/answers/server";
import { swapProposal } from "@/features/competitors/server";
import { addFirm, refuseFirm } from "@/features/sites/server";
import type { Result } from "@/platform/auth/access";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";

const INPUT = z.tuple([z.uuid(), z.string().min(1).max(300)]);

/** The proposal as the server finds it now. The page may be older than the list. */
async function proposed(siteId: string, key: string) {
  const input = INPUT.safeParse([siteId, key]);
  if (!input.success) return null;
  const found = await withoutQueryValues(recommendedRuns(input.data[0]).then((runs) => swapProposal(input.data[0], runs)));
  return found?.key === input.data[1] ? found : null;
}

export async function swapAction(siteId: string, key: string): Promise<Result> {
  await requireMember();
  const found = await proposed(siteId, key);
  if (!found?.host) return { ok: false, error: "proposal_gone" };
  const result = await withoutQueryValues(addFirm(siteId, found.host, { name: found.name, instead: found.instead?.id }));
  revalidatePath(`/sites/${siteId}`, "layout");
  return result;
}

export async function refuseAction(siteId: string, key: string): Promise<Result> {
  await requireMember();
  const found = await proposed(siteId, key);
  if (!found) return { ok: false, error: "proposal_gone" };
  const result = await withoutQueryValues(refuseFirm(siteId, found.key));
  revalidatePath(`/sites/${siteId}`, "layout");
  return result;
}
