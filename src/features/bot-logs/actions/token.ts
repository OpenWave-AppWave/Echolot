"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { LIVE_SOURCES, type LiveSource } from "@/platform/db/schema";
import type { Result } from "@/platform/auth/access";
import { requireAdmin, signedIn } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { allow } from "@/platform/net/rate-limit";
import { makeToken, revokeToken } from "../ingest";
import { makePlugin } from "../plugin";

const may = (userId: string) => allow(`logs-token:${userId}`, 20, 15 * 60_000);
const gone = { ok: false, error: "site_gone" } as const;
const tooMany = { ok: false, error: "rate_limited" } as const;

/** The token is shown once. The one before stops working. */
export async function makeTokenAction(siteId: string, kind: LiveSource): Promise<Result<{ token: string }>> {
  const session = await requireAdmin();
  if (!may(session.user.id)) return tooMany;
  if (!z.uuid().safeParse(siteId).success || !z.enum(LIVE_SOURCES).safeParse(kind).success) return gone;
  const made = await withoutQueryValues(makeToken(siteId, kind, signedIn(session)));
  if (made.ok) revalidatePath(`/sites/${siteId}`, "layout");
  return made;
}

/** The plugin for WordPress with a new token inside, given once. The one before stops working. */
export async function makePluginAction(siteId: string): Promise<Result<{ name: string; zip: string }>> {
  const session = await requireAdmin();
  if (!may(session.user.id)) return tooMany;
  if (!z.uuid().safeParse(siteId).success) return gone;
  const made = await withoutQueryValues(makePlugin(siteId, signedIn(session)));
  if (made.ok) revalidatePath(`/sites/${siteId}`, "layout");
  return made;
}

export async function revokeTokenAction(siteId: string): Promise<Result> {
  const session = await requireAdmin();
  if (!may(session.user.id)) return tooMany;
  if (!z.uuid().safeParse(siteId).success) return gone;
  const result = await withoutQueryValues(revokeToken(siteId, signedIn(session)));
  if (result.ok) revalidatePath(`/sites/${siteId}`, "layout");
  return result;
}
