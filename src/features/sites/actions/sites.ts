"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { adminChange, type Result } from "@/platform/auth/access";
import { requireAdmin, requireMember, signedIn } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { markCorrected } from "@/platform/db/corrected";
import { queue } from "@/platform/runs/queue";
import { allow } from "@/platform/net/rate-limit";
import { runAgain, startRun } from "@/platform/runs/start-run";
import { addSite } from "../recognition/add-site";
import { addFact, closeFact, confirmFact, FACT_INPUT, pickFact } from "../recognition/facts";
import { confirmProfile, PROFILE_INPUT } from "../recognition/profile";
import { removeSite } from "../remove";

const id = z.uuid();
/** Runs that cost money, for one member in an hour. */
const PAID_RUNS = 20;
const HOUR = 3_600_000;

export async function removeSiteAction(siteId: string, typed: string): Promise<Result> {
  const session = await requireAdmin();
  const [site, address] = [id.safeParse(siteId), z.string().max(2048).safeParse(typed)];
  if (!site.success) return { ok: false, error: "site_gone" };
  if (!address.success) return { ok: false, error: "address_differs" };
  const result = await withoutQueryValues(adminChange(signedIn(session), { password: null, shared: true }, (step) => removeSite(step, site.data, address.data)));
  if (!result.ok) return result;
  revalidatePath("/", "layout");
  redirect("/sites");
}

export async function runAgainAction(siteId: string, runId: string): Promise<Result> {
  const { user } = await requireMember();
  const [site, run] = [id.safeParse(siteId), id.safeParse(runId)];
  if (!site.success || !run.success) return { ok: false, error: "run_changed" };
  if (!allow(`site-read:${user.id}`, PAID_RUNS, HOUR)) return { ok: false, error: "too_many_attempts" };
  const boss = await queue().catch(() => null);
  if (!boss) return { ok: false, error: "queue_unavailable" };
  const result = await withoutQueryValues(runAgain(boss, site.data, run.data));
  revalidatePath(`/sites/${site.data}`, "layout");
  return result.ok ? { ok: true } : result;
}

export async function addSiteAction(typed: string): Promise<Result> {
  const { user } = await requireMember();
  const address = z.string().trim().min(1).max(2048).safeParse(typed);
  if (!address.success) return { ok: false, error: "address_invalid" };
  const result = await withoutQueryValues(addSite(await queue().catch(() => null), user.id, address.data));
  if (!result.ok) return result;
  revalidatePath("/", "layout");
  redirect(result.known ? `/sites/${result.siteId}` : `/sites/${result.siteId}/profile`);
}

export async function confirmProfileAction(siteId: string, values: unknown) {
  const { user } = await requireMember();
  const site = id.safeParse(siteId);
  if (!site.success) return { ok: false as const, error: "site_gone" };
  const input = PROFILE_INPUT.safeParse(values);
  if (!input.success) return { ok: false as const, error: "profile_incomplete" };
  const result = await withoutQueryValues(confirmProfile(site.data, user.id, input.data));
  if (result.ok) revalidatePath("/", "layout");
  return result;
}

/** Reads the website and its market once more. A paid run, so a person starts it only so often. */
export async function recogniseAction(siteId: string): Promise<Result> {
  const { user } = await requireMember();
  const site = id.safeParse(siteId);
  if (!site.success) return { ok: false, error: "site_gone" };
  if (!allow(`site-read:${user.id}`, PAID_RUNS, HOUR)) return { ok: false, error: "too_many_attempts" };
  const boss = await queue().catch(() => null);
  if (!boss) return { ok: false, error: "queue_unavailable" };
  const result = await withoutQueryValues(startRun(boss, { siteId: site.data, kind: "recognition" }));
  revalidatePath("/", "layout");
  return result.ok ? { ok: true } : result;
}

export async function addFactAction(siteId: string, values: unknown): Promise<Result> {
  const { user } = await requireMember();
  const [site, input] = [id.safeParse(siteId), FACT_INPUT.safeParse(values)];
  if (!site.success) return { ok: false, error: "site_gone" };
  if (!input.success) return { ok: false, error: "fact_incomplete" };
  const result = await withoutQueryValues(addFact(site.data, user.id, input.data));
  if (result.ok) await markCorrected(site.data);
  revalidatePath(`/sites/${site.data}`, "layout");
  return result;
}

export async function changeFactAction(siteId: string, factId: string, change: "confirm" | "close"): Promise<Result> {
  const { user } = await requireMember();
  const [site, fact, what] = [id.safeParse(siteId), id.safeParse(factId), z.enum(["confirm", "close"]).safeParse(change)];
  if (!site.success || !fact.success || !what.success) return { ok: false, error: "fact_changed" };
  const result = await withoutQueryValues(what.data === "confirm" ? confirmFact(site.data, user.id, fact.data) : closeFact(site.data, fact.data));
  if (result.ok) await markCorrected(site.data);
  revalidatePath(`/sites/${site.data}`, "layout");
  return result;
}

/** `keep`: the facts that say the picked version; `close`: those that say another. */
export async function pickFactAction(siteId: string, keep: string[], close: string[]): Promise<Result> {
  await requireMember();
  const ids = z.array(z.uuid()).min(1).max(1000);
  const [site, kept, closed] = [id.safeParse(siteId), ids.safeParse(keep), ids.safeParse(close)];
  if (!site.success || !kept.success || !closed.success) return { ok: false, error: "fact_changed" };
  const result = await withoutQueryValues(pickFact(site.data, kept.data, closed.data));
  if (result.ok) await markCorrected(site.data);
  revalidatePath(`/sites/${site.data}`, "layout");
  return result;
}
