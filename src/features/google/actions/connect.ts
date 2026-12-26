"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { Result } from "@/platform/auth/access";
import { requireMember } from "@/platform/auth/session";
import { db, withoutQueryValues } from "@/platform/db/client";
import { GOOGLE_KINDS, site } from "@/platform/db/schema";
import { allow } from "@/platform/net/rate-limit";
import { siteFlows } from "@/platform/runs/flow-data";
import { nextStep } from "@/platform/runs/path";
import { checkSite, chooseProperty, disconnect, skip, unskip } from "../access";
import { CONSENT_COOKIE, CONSENT_SECONDS, startConsent } from "../oauth";

const id = z.uuid();
const kind = z.enum(GOOGLE_KINDS);
const choices = z.array(z.object({ kind, property: z.string().max(2048).optional(), number: z.string().max(40).optional() })).min(1).max(2);
const refresh = (siteId: string) => revalidatePath(`/sites/${siteId}`, "layout");
const may = (userId: string) => allow(`google-change:${userId}`, 60, 10 * 60_000);
const gone = { ok: false, error: "site_gone" } as const;
const tooMany = { ok: false, error: "rate_limited" } as const;

const exists = async (siteId: string) => id.safeParse(siteId).success && (await db.select({ id: site.id }).from(site).where(eq(site.id, siteId))).length === 1;

export async function checkGoogleAction(siteId: string): Promise<Result> {
  const { user } = await requireMember();
  if (!allow(`google-check:${user.id}`, 60, 10 * 60_000)) return tooMany;
  if (!(await withoutQueryValues(exists(siteId)))) return gone;
  await withoutQueryValues(checkSite(siteId, { opened: true }));
  refresh(siteId);
  return { ok: true };
}

/** What was chosen, one source after another; the first that is refused is said. */
export async function chooseGoogleAction(siteId: string, values: unknown) {
  const { user } = await requireMember();
  if (!may(user.id)) return tooMany;
  const input = choices.safeParse(values);
  if (!input.success) return { ok: false as const, error: "google_property_unseen" };
  if (!(await withoutQueryValues(exists(siteId)))) return gone;
  let refused = null;
  for (const one of input.data) {
    const choice = one.number ? { number: one.number } : one.property ? { property: one.property } : null;
    if (!choice) continue;
    const result = await withoutQueryValues(chooseProperty(siteId, one.kind, choice, user.id));
    if (!result.ok) refused ??= { ...result, kind: one.kind };
  }
  refresh(siteId);
  return refused ?? ({ ok: true } as const);
}

export async function changeGoogleAction(siteId: string, source: string, change: "skip" | "unskip" | "disconnect"): Promise<Result> {
  const { user } = await requireMember();
  if (!may(user.id)) return tooMany;
  const [which, what] = [kind.safeParse(source), z.enum(["skip", "unskip", "disconnect"]).safeParse(change)];
  if (!which.success || !what.success || !(await withoutQueryValues(exists(siteId)))) return gone;
  const changes = { skip: () => skip(siteId, [which.data], true), unskip: async () => void (await unskip(siteId, which.data)), disconnect: () => disconnect(siteId, which.data) };
  await withoutQueryValues(changes[what.data]());
  // What can be chosen is shown at once; a look connects nothing.
  if (what.data !== "skip") await withoutQueryValues(checkSite(siteId, { opened: true }));
  refresh(siteId);
  return { ok: true };
}

/** Skips what is not connected and leads to the site's next step. */
export async function skipGoogleAction(siteId: string) {
  await requireMember();
  if (!(await withoutQueryValues(exists(siteId)))) redirect("/sites");
  await withoutQueryValues(skip(siteId));
  const [found] = await withoutQueryValues(siteFlows([siteId]));
  revalidatePath("/", "layout");
  redirect(found && nextStep({ ...found.site, dataSettled: true }).key === "audit" ? `/sites/${siteId}` : `/sites/${siteId}/questions`);
}

/** The address of Google's consent screen; the browser goes there itself. */
export async function signInGoogleAction(siteId: string): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const { user, session } = await requireMember();
  if (!may(user.id)) return tooMany;
  if (!(await withoutQueryValues(exists(siteId)))) return gone;
  const started = await withoutQueryValues(startConsent(siteId, session.id));
  if (!started) return { ok: false, error: "google_no_client" };
  (await cookies()).set(CONSENT_COOKIE, started.cookie, { httpOnly: true, sameSite: "lax", secure: process.env.BETTER_AUTH_URL?.startsWith("https:"), path: "/api/google", maxAge: CONSENT_SECONDS });
  return { ok: true, url: started.url };
}
