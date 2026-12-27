"use server";

import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { doNowIds } from "@/features/score-report/server";
import type { Result } from "@/platform/auth/access";
import { requireMember } from "@/platform/auth/session";
import { db, withoutQueryValues } from "@/platform/db/client";
import { round, site, task } from "@/platform/db/schema";
import { roundState } from "../round-state";

/** Closes round `after` and opens the next one with what is to be done now. */
export async function startRound(siteId: string, after: number): Promise<Result> {
  await requireMember();
  const input = z.tuple([z.uuid(), z.int().min(1).max(1_000_000)]).safeParse([siteId, after]);
  if (!input.success) return { ok: false, error: "site_gone" };
  const [id, number] = input.data;
  const result = await withoutQueryValues(open(id, number));
  if (result.ok) revalidatePath(`/sites/${id}`, "layout");
  return result;
}

async function open(siteId: string, after: number): Promise<Result> {
  const before = await roundState(siteId);
  if (before?.number !== after || before.state !== "judged") return { ok: false, error: "round_changed" };
  const wanted = await doNowIds(siteId);
  return db.transaction(async (tx): Promise<Result> => {
    // Two presses at once: the second finds the round that the first opened.
    await tx.select({ id: site.id }).from(site).where(eq(site.id, siteId)).for("no key update");
    const [newest] = await tx.select().from(round).where(eq(round.siteId, siteId)).orderBy(desc(round.number)).limit(1);
    if (newest?.number !== after || newest.closedAt) return { ok: false, error: "round_changed" };
    // One that somebody has closed meanwhile is none of the next round.
    const still = wanted.length ? await tx.select({ id: task.id }).from(task).where(and(inArray(task.id, wanted), inArray(task.state, ["open", "accepted"]), isNull(task.goneAt))).for("share") : [];
    const taskIds = wanted.filter((id) => still.some((one) => one.id === id));
    if (!taskIds.length) return { ok: false, error: "round_nothing_to_do" };
    const at = new Date();
    await tx.update(round).set({ closedAt: at }).where(eq(round.id, newest.id));
    await tx.insert(round).values({ siteId, number: after + 1, taskIds, openedAt: at });
    return { ok: true };
  });
}
