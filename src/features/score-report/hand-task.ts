import { and, eq } from "drizzle-orm";
import type { Result } from "@/platform/auth/access";
import { db } from "@/platform/db/client";
import { page, site, task, taskDecision, type TaskReason } from "@/platform/db/schema";
import { type GroupCode, isOfGroup, MATTERS } from "./matters";
import { placeOf } from "./proposals";

/** What a member chose for a group of phrases. `phrase`: its main one. `demand`: searches a month, null when nobody knows. */
export type Handed = { phrase: string; phrases: string[]; demand: number | null; /** The reading that the choice rests on. */ source: { tool: string; at: Date; rawResponseId: string | null } } & (
  | { code: "phrase_group_improve"; /** The page to work on. */ url: string; topicId: string | null }
  | { code: Exclude<GroupCode, "phrase_group_improve">; topicId: string }
);
/** Enough to know the group by. */
const NAMED = 10;

/** Puts a member's choice into the one queue. The same page or question has one task, and each group is a reason of it. One that was closed is opened again. */
export async function handTask(siteId: string, by: string, handed: Handed): Promise<Result<{ taskId: string }>> {
  const { matter, impact, effort, owner, area, phase } = MATTERS[handed.code];
  const reason: TaskReason = {
    code: handed.code, stage: null, evidence: "confirmed", tool: handed.source.tool, measuredAt: handed.source.at.toISOString(), rawResponseId: handed.source.rawResponseId,
    details: { phrase: handed.phrase, phrases: handed.phrases.slice(0, NAMED), demand: handed.demand, topicId: handed.topicId },
  };
  return db.transaction(async (tx): Promise<Result<{ taskId: string }>> => {
    // The same lock as a scoring takes: neither writes over the reasons of the other.
    const [about] = await tx.select({ host: site.host }).from(site).where(eq(site.id, siteId)).for("no key update");
    if (!about) return { ok: false, error: "task_gone" };
    const place = handed.code === "phrase_group_improve" ? placeOf(handed.url, about.host) : handed.topicId;
    const [[known], [own]] = await Promise.all([
      tx.select().from(task).where(and(eq(task.siteId, siteId), eq(task.matter, matter), eq(task.place, place))),
      tx.select({ id: page.id }).from(page).where(and(eq(page.siteId, siteId), eq(page.address, place))),
    ]);
    if (!known) {
      const topicId = handed.code === "phrase_group_improve" ? null : handed.topicId;
      const [{ id }] = await tx.insert(task).values({ siteId, matter, place, pageId: own?.id ?? null, topicId, stage: null, strength: "medium", impact, effort, owner, area, phase, isGuess: false, reasons: [reason] }).returning({ id: task.id });
      return { ok: true, taskId: id };
    }
    const isClosed = known.goneAt !== null || known.state === "done" || known.state === "dismissed";
    const others = known.reasons.filter(({ code, details }) => !(isOfGroup(code) && details.phrase === handed.phrase));
    await tx.update(task).set({ reasons: [...others, reason], isGuess: false, goneAt: null, ...(isClosed && { state: "open" as const, doneHow: null, doneAt: null }) }).where(eq(task.id, known.id));
    if (isClosed) await tx.insert(taskDecision).values({ taskId: known.id, kind: "reopened", by });
    return { ok: true, taskId: known.id };
  });
}
