"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Result } from "@/platform/auth/access";
import { requireMember } from "@/platform/auth/session";
import { db, withoutQueryValues } from "@/platform/db/client";
import { place } from "@/platform/db/schema";
import { allow } from "@/platform/net/rate-limit";
import { queue } from "@/platform/runs/queue";
import { startRun } from "@/platform/runs/start-run";
import { SAID, type Said, savePlace } from "../save";

const IDS = z.tuple([z.uuid(), z.uuid()]);
const HOUR = 3_600_000;
/** Looks that a person may ask for in an hour: each opens pages of a stranger. */
const LOOKS = 30;

export async function savePlaceAction(siteId: string, placeId: string, said: Said): Promise<Result> {
  const { user } = await requireMember();
  const ids = IDS.safeParse([siteId, placeId]);
  if (!ids.success) return { ok: false, error: "link_place_gone" };
  const input = SAID.safeParse(said);
  if (!input.success) return { ok: false, error: input.error.issues[0].path[0] === "pageUrl" ? "link_page_elsewhere" : "generic" };
  const result = await withoutQueryValues(savePlace(...ids.data, user.id, input.data));
  // A refusal changed nothing: without a refresh the form takes the corrected address at once.
  if (result.ok) revalidatePath(`/sites/${ids.data[0]}`, "layout");
  return result;
}

/** Looks at the pages of one place now, for free. */
export async function lookAtPlaceAction(siteId: string, placeId: string): Promise<Result> {
  const { user } = await requireMember();
  const ids = IDS.safeParse([siteId, placeId]);
  if (!ids.success) return { ok: false, error: "link_place_gone" };
  const [site, id] = ids.data;
  if (!allow(`place-look:${user.id}`, LOOKS, HOUR)) return { ok: false, error: "too_many_attempts" };
  const boss = await queue().catch(() => null);
  if (!boss) return { ok: false, error: "queue_unavailable" };
  const result = await withoutQueryValues((async () => {
    const [found] = await db.select({ id: place.id }).from(place).where(and(eq(place.id, id), eq(place.siteId, site)));
    return found ? startRun(boss, { siteId: site, kind: "links", parameters: { place: found.id } }) : ({ ok: false, error: "link_place_gone" } as const);
  })());
  revalidatePath(`/sites/${site}`, "layout");
  return result.ok ? { ok: true } : result;
}
