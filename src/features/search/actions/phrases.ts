"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Result } from "@/platform/auth/access";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { allow } from "@/platform/net/rate-limit";
import { CHOICE, follow, stopFollowing } from "../follow";
import { collect } from "../propose";
import { attach } from "../topics";

const id = z.uuid();
const HOUR = 3_600_000;
const refresh = (siteId: string) => revalidatePath(`/sites/${siteId}`, "layout");
const tooMany = { ok: false, error: "too_many_attempts" } as const;

/** Looks for phrases. It may ask the provider, so a person starts it only so often. */
export async function proposeAction(siteId: string) {
  const { user } = await requireMember();
  if (!allow(`site-read:${user.id}`, 20, HOUR)) return tooMany;
  const site = id.safeParse(siteId);
  if (!site.success) return { ok: false as const, error: "site_gone" };
  return withoutQueryValues(collect(site.data));
}

export async function followAction(siteId: string, values: unknown): Promise<Result> {
  const { user } = await requireMember();
  if (!allow(`phrases:${user.id}`, 120, HOUR)) return tooMany;
  const [site, chosen] = [id.safeParse(siteId), CHOICE.safeParse(values)];
  if (!site.success) return { ok: false, error: "site_gone" };
  if (!chosen.success) return { ok: false, error: Array.isArray(values) && values.length ? "too_many_phrases" : "no_phrases_chosen" };
  const result = await withoutQueryValues(follow(site.data, user.id, chosen.data));
  refresh(site.data);
  return result;
}

export async function stopAction(siteId: string, followedId: string): Promise<Result> {
  const { user } = await requireMember();
  if (!allow(`phrases:${user.id}`, 120, HOUR)) return tooMany;
  const [site, followed] = [id.safeParse(siteId), id.safeParse(followedId)];
  if (!site.success || !followed.success) return { ok: false, error: "site_gone" };
  const result = await withoutQueryValues(stopFollowing(site.data, followed.data));
  refresh(site.data);
  return result;
}

export async function attachAction(siteId: string, followedId: string, topicId: string): Promise<Result> {
  const { user } = await requireMember();
  if (!allow(`phrases:${user.id}`, 120, HOUR)) return tooMany;
  const [site, followed, topic] = [id.safeParse(siteId), id.safeParse(followedId), id.safeParse(topicId)];
  if (!site.success || !followed.success || !topic.success) return { ok: false, error: "phrases_changed" };
  const result = await withoutQueryValues(attach(site.data, followed.data, topic.data));
  refresh(site.data);
  return result;
}
