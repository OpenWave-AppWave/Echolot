"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Result } from "@/platform/auth/access";
import { finishLink } from "@/platform/auth/connect-link";
import { requireAdmin, signedIn } from "@/platform/auth/session";
import { withLink } from "@/platform/auth/with-link";
import { withoutQueryValues } from "@/platform/db/client";
import { allow } from "@/platform/net/rate-limit";
import { type Connecting, connectBing, disconnectBing, type Variant } from "../access";

const id = z.uuid();
const input = z.object({ key: z.string().trim().max(254).regex(/^[\x21-\x7e]+$/), chosen: z.string().max(2048).optional() });
const may = (userId: string) => allow(`bing-change:${userId}`, 20, 15 * 60_000);
const gone = { ok: false, error: "site_gone" } as const;
const tooMany = { ok: false, error: "rate_limited" } as const;
const noKey = { ok: false, error: "bing_key_refused" } as const;
const refresh = (siteId: string) => revalidatePath(`/sites/${siteId}`, "layout");

/** `chosen`: the address of the website a person picked after the key was checked once; the key comes again, as it is not stored before. */
export async function connectBingAction(siteId: string, values: { key: string; chosen?: string }): Promise<Connecting> {
  const session = await requireAdmin();
  if (!may(session.user.id)) return tooMany;
  if (!id.safeParse(siteId).success) return gone;
  const parsed = input.safeParse(values);
  if (!parsed.success) return noKey;
  const result = await withoutQueryValues(connectBing(siteId, parsed.data.key, parsed.data.chosen, signedIn(session)));
  if (result.ok && !result.variants) refresh(siteId);
  return result;
}

export async function disconnectBingAction(siteId: string): Promise<Result> {
  const session = await requireAdmin();
  if (!may(session.user.id)) return tooMany;
  if (!id.safeParse(siteId).success) return gone;
  const result = await withoutQueryValues(disconnectBing(siteId, signedIn(session)));
  refresh(siteId);
  return result;
}

/** Public: connects Bing for whoever holds the site's open link. */
export async function connectBingByLinkAction(token: string, values: { key: string; chosen?: string }): Promise<Connecting> {
  const parsed = input.safeParse(values);
  if (!parsed.success) return noKey;
  return withLink<{ variants?: Variant[] }>(token, async (link) => {
    const result = await connectBing(link.siteId, parsed.data.key, parsed.data.chosen, { link: link.id });
    if (result.ok && !result.variants) await finishLink(link);
    return result;
  });
}
