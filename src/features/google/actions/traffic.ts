"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Result } from "@/platform/auth/access";
import { requireMember } from "@/platform/auth/session";
import { db, withoutQueryValues } from "@/platform/db/client";
import { PANEL_SETTINGS, site } from "@/platform/db/schema";
import { allow } from "@/platform/net/rate-limit";
import { saveEnquiries } from "../enquiries";
import { confirmPanel, unconfirmPanel } from "../panels";
import { checkVisits, skipVisitTest, startVisitTest } from "../visit-test";

const id = z.uuid();
const exists = async (siteId: string) => id.safeParse(siteId).success && (await db.select({ id: site.id }).from(site).where(eq(site.id, siteId))).length === 1;
const gone = { ok: false, error: "site_gone" } as const;
const tooMany = { ok: false, error: "rate_limited" } as const;

export async function visitTestAction(siteId: string, what: "start" | "skip" | "check"): Promise<Result> {
  const { user } = await requireMember();
  if (!allow(`google-check:${user.id}`, 60, 10 * 60_000)) return tooMany;
  const input = z.enum(["start", "skip", "check"]).safeParse(what);
  if (!input.success || !(await withoutQueryValues(exists(siteId)))) return gone;
  if (input.data === "start" && !(await withoutQueryValues(startVisitTest(siteId, user.id)))) return { ok: false, error: "google_test_unconnected" };
  if (input.data === "skip") await withoutQueryValues(skipVisitTest(siteId, user.id));
  if (input.data === "check") await withoutQueryValues(checkVisits(siteId));
  revalidatePath(`/sites/${siteId}/traffic`);
  return { ok: true };
}

/** `typed`: digits, or nothing, which takes the month's number away. */
export async function saveEnquiriesAction(siteId: string, month: string, typed: string): Promise<Result> {
  const { user } = await requireMember();
  if (!allow(`google-change:${user.id}`, 60, 10 * 60_000)) return tooMany;
  const input = z.object({ month: z.iso.date(), typed: z.string().trim().regex(/^\d{0,7}$/) }).safeParse({ month, typed });
  if (!input.success) return { ok: false, error: "google_enquiry_number" };
  if (!(await withoutQueryValues(exists(siteId)))) return gone;
  const count = input.data.typed === "" ? null : Number(input.data.typed);
  if (!(await withoutQueryValues(saveEnquiries(siteId, input.data.month, count, user.id)))) return { ok: false, error: "google_enquiry_number" };
  revalidatePath(`/sites/${siteId}/traffic`);
  return { ok: true };
}

export async function confirmPanelAction(siteId: string, setting: string, isConfirmed: boolean): Promise<Result> {
  const { user } = await requireMember();
  if (!allow(`google-change:${user.id}`, 60, 10 * 60_000)) return tooMany;
  const input = z.object({ setting: z.enum(PANEL_SETTINGS), isConfirmed: z.boolean() }).safeParse({ setting, isConfirmed });
  if (!input.success || !(await withoutQueryValues(exists(siteId)))) return gone;
  await withoutQueryValues(input.data.isConfirmed ? confirmPanel(siteId, input.data.setting, user.id) : unconfirmPanel(siteId, input.data.setting));
  revalidatePath(`/sites/${siteId}`, "layout");
  return { ok: true };
}
