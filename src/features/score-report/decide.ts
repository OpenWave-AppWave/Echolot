import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Result } from "@/platform/auth/access";
import { db } from "@/platform/db/client";
import { task, taskDecision, type TaskState } from "@/platform/db/schema";
import { canLook } from "./matters";

export const DECIDE = z.discriminatedUnion("what", [
  z.object({ what: z.literal("accepted") }),
  z.object({ what: z.literal("done") }),
  z.object({ what: z.literal("dismissed"), reason: z.string().trim().min(1).max(500) }),
  z.object({ what: z.literal("reopened") }),
]).and(z.object({ taskId: z.uuid(), /** The newest decision the member saw; null when there was none. */ seen: z.uuid().nullable() }));

const FROM: Record<z.infer<typeof DECIDE>["what"], TaskState[]> = { accepted: ["open"], done: ["open", "accepted"], dismissed: ["open", "accepted"], reopened: ["accepted", "done", "dismissed"] };
const TO = { accepted: "accepted", done: "done", dismissed: "dismissed", reopened: "open" } as const;

/** What a member has to have seen before the next choice. */
export const lastDecision = async (taskId: string, conn: Pick<typeof db, "select"> = db) => (await conn.select().from(taskDecision).where(eq(taskDecision.taskId, taskId)).orderBy(desc(taskDecision.at), desc(taskDecision.id)).limit(1))[0];

/** A choice of a member about a task, kept with who and when. Two choices at once: the second is told that it changed. */
export async function decide(siteId: string, by: string, asked: z.infer<typeof DECIDE>): Promise<Result> {
  return db.transaction(async (tx): Promise<Result> => {
    const [found] = await tx.select().from(task).where(and(eq(task.id, asked.taskId), eq(task.siteId, siteId))).for("update");
    if (!found) return { ok: false, error: "task_gone" };
    const last = await lastDecision(found.id, tx);
    if ((last?.id ?? null) !== asked.seen || !FROM[asked.what].includes(found.state)) return { ok: false, error: "task_changed" };
    // What the app can look at itself is closed by looking, not by a person's word.
    if (asked.what === "done" && found.reasons.some(canLook)) return { ok: false, error: "task_needs_check" };
    const done = asked.what === "done" ? { doneHow: "person" as const, doneAt: new Date() } : { doneHow: null, doneAt: null };
    await tx.update(task).set({ state: TO[asked.what], ...done }).where(eq(task.id, found.id));
    await tx.insert(taskDecision).values({ taskId: found.id, kind: asked.what, reason: asked.what === "dismissed" ? asked.reason : null, by });
    return { ok: true };
  });
}
