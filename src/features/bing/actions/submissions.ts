"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Result } from "@/platform/auth/access";
import { requireAdmin, requireMember, signedIn } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { allow } from "@/platform/net/rate-limit";
import { makeKey, submitAll, switchBing, switchOff, switchOn } from "../indexnow";

const id = z.uuid();
const may = (userId: string) => allow(`bing-change:${userId}`, 20, 15 * 60_000);
const tooMany = { ok: false, error: "rate_limited" } as const;
const gone = { ok: false, error: "site_gone" } as const;
/** The website is asked once a second, by everybody. */
const LONGEST_MS = 30_000;

async function change<T extends { ok: boolean }>(userId: string, siteId: string, work: () => Promise<T>) {
  if (!may(userId)) return tooMany;
  if (!id.safeParse(siteId).success) return gone;
  const result = await withoutQueryValues(work());
  revalidatePath(`/sites/${siteId}`, "layout");
  return result;
}

export async function switchBingAction(siteId: string, on: boolean): Promise<Result> {
  const session = await requireAdmin();
  return change(session.user.id, siteId, () => switchBing(siteId, on === true, signedIn(session)));
}

export async function makeKeyAction(siteId: string): Promise<Result> {
  const { user } = await requireMember();
  return change(user.id, siteId, () => makeKey(siteId));
}

/** `alone`: the member's word that nothing else sends these addresses to IndexNow. */
export async function switchOnAction(siteId: string, alone: boolean): Promise<Awaited<ReturnType<typeof switchOn>>> {
  const { user } = await requireMember();
  if (alone !== true) return { ok: false, error: "indexnow_alone" };
  return change(user.id, siteId, () => switchOn(siteId, AbortSignal.timeout(LONGEST_MS)));
}

export async function switchOffAction(siteId: string): Promise<Result> {
  const { user } = await requireMember();
  return change(user.id, siteId, () => switchOff(siteId));
}

export async function submitAllAction(siteId: string): Promise<Result> {
  const { user } = await requireMember();
  return change(user.id, siteId, () => submitAll(siteId));
}
