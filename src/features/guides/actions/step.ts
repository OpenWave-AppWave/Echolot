"use server";

import { z } from "zod";
import { isForeignKeyViolation, type Result } from "@/platform/auth/access";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { isInstance, saveStep } from "../state";
import { GUIDES, type GuideKey } from "../types";

const input = z.object({ siteId: z.uuid().nullable(), guide: z.enum(GUIDES), step: z.number().int().min(1).max(5) });

/** Remembers where a tutorial stands, for the website or, with no site, for the instance. */
export async function saveStepAction(siteId: string | null, guide: GuideKey, step: number): Promise<Result> {
  const session = await requireMember();
  const parsed = input.safeParse({ siteId, guide, step });
  if (!parsed.success || (parsed.data.siteId === null) !== isInstance(parsed.data.guide)) return { ok: false, error: "generic" };
  if (isInstance(parsed.data.guide) && session.user.role !== "admin") return { ok: false, error: "unauthorized" };
  const saved = saveStep(parsed.data.guide, parsed.data.siteId, parsed.data.step).then(() => true, (error) => {
    // The site was removed meanwhile.
    if (isForeignKeyViolation(error)) return false;
    throw error;
  });
  if (!(await withoutQueryValues(saved))) return { ok: false, error: "site_gone" };
  return { ok: true };
}
