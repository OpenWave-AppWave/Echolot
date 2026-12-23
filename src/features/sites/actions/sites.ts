"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { adminChange, type Result } from "@/platform/auth/access";
import { requireAdmin, requireMember, signedIn } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { queue } from "@/platform/runs/queue";
import { runAgain } from "@/platform/runs/start-run";
import { removeSite } from "../remove";

const id = z.uuid();

export async function removeSiteAction(siteId: string, typed: string): Promise<Result> {
  const session = await requireAdmin();
  const [site, address] = [id.safeParse(siteId), z.string().max(2048).safeParse(typed)];
  if (!site.success) return { ok: false, error: "site_gone" };
  if (!address.success) return { ok: false, error: "address_differs" };
  const result = await withoutQueryValues(adminChange(signedIn(session), { password: null, shared: true }, (step) => removeSite(step, site.data, address.data)));
  if (!result.ok) return result;
  revalidatePath("/");
  redirect("/");
}

export async function runAgainAction(siteId: string, runId: string): Promise<Result> {
  await requireMember();
  const [site, run] = [id.safeParse(siteId), id.safeParse(runId)];
  if (!site.success || !run.success) return { ok: false, error: "run_changed" };
  const boss = await queue().catch(() => null);
  if (!boss) return { ok: false, error: "queue_unavailable" };
  const result = await withoutQueryValues(runAgain(boss, site.data, run.data));
  revalidatePath(`/sites/${site.data}`, "layout");
  return result.ok ? { ok: true } : result;
}
