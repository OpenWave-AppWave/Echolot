"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Result } from "@/platform/auth/access";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { allow } from "@/platform/net/rate-limit";
import { importCopilot, type Imported, MOST_BYTES } from "../copilot";
import { keepTitle } from "../titles";

// What a member copies from the panel of Bing, because no API gives it.

const id = z.uuid();
const may = (userId: string) => allow(`bing-by-hand:${userId}`, 60, 15 * 60_000);
const tooMany = { ok: false, error: "rate_limited" } as const;
const gone = { ok: false, error: "site_gone" } as const;

export async function keepTitleAction(siteId: string, pageId: string, said: string): Promise<Result> {
  const { user } = await requireMember();
  if (!may(user.id)) return tooMany;
  if (!id.safeParse(siteId).success || !id.safeParse(pageId).success) return gone;
  const title = z.string().trim().min(1).max(1000).refine((text) => !text.includes("\0") && text.isWellFormed()).safeParse(said);
  if (!title.success) return { ok: false, error: "bing_title_empty" };
  const result = await withoutQueryValues(keepTitle(siteId, pageId, title.data, user.id));
  if (result.ok) revalidatePath(`/sites/${siteId}`, "layout");
  return result;
}

const form = z.object({ file: z.instanceof(File), own: z.literal("on"), from: z.iso.date().optional().catch(undefined), to: z.iso.date().optional().catch(undefined) });

export async function importCopilotAction(siteId: string, data: FormData): Promise<Imported> {
  const { user } = await requireMember();
  if (!may(user.id) || !allow(`bing-import:${user.id}`, 20, 15 * 60_000)) return tooMany;
  if (!id.safeParse(siteId).success) return gone;
  if (data.get("own") !== "on") return { ok: false, error: "copilot_own" };
  const parsed = form.safeParse(Object.fromEntries(data));
  if (!parsed.success || !parsed.data.file.size) return { ok: false, error: "copilot_no_file" };
  const { file, from, to } = parsed.data;
  if (file.size > MOST_BYTES) return { ok: false, error: "copilot_too_large" };
  const result = await withoutQueryValues(importCopilot(siteId, new Uint8Array(await file.arrayBuffer()), from && to ? { from, to } : null, user.id));
  if (result.ok) revalidatePath(`/sites/${siteId}`, "layout");
  return result;
}
