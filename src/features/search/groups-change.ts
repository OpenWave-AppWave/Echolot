import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { phraseOf } from "@/lib/phrases";
import type { Result } from "@/platform/auth/access";
import { db } from "@/platform/db/client";
import { SKIP_REASONS, type SkipReason, WORKING_SCOPES } from "@/platform/db/question-kinds";
import { phrase, topic } from "@/platform/db/schema";
import { fits } from "./keyword-steps";
import { holdsPerson } from "./queries";

/** A group as the browser names it: by its main phrase. What else is known of it is read again here. */
export const HEAD = z.string().min(1).max(200);
export const SKIP = z.enum(SKIP_REASONS);
/** A topic that a member looks for: what the provider takes, and nothing of a person. Gives it as it is stored. */
export const TOPIC = z.string().max(200).refine((text) => !holdsPerson(text)).transform(phraseOf).refine(fits);

const ofGroup = (siteId: string, head: string) => and(eq(phrase.siteId, siteId), eq(phrase.groupHead, head));
const changed = (rows: unknown[]): Result => (rows.length ? { ok: true } : { ok: false, error: "group_gone" });

export const skipGroup = async (siteId: string, by: string, head: string, reason: SkipReason) =>
  changed(await db.update(phrase).set({ skipReason: reason, skippedBy: by, skippedAt: new Date() }).where(ofGroup(siteId, head)).returning({ id: phrase.id }));
export const restoreGroup = async (siteId: string, head: string) =>
  changed(await db.update(phrase).set({ skipReason: null, skippedBy: null, skippedAt: null }).where(ofGroup(siteId, head)).returning({ id: phrase.id }));

/** A person says which question a group belongs to: all its phrases go there, and no later list changes it. */
export async function moveGroup(siteId: string, head: string, topicId: string): Promise<Result> {
  return db.transaction(async (tx) => {
    // Held, so that the question is not removed between the look and the change.
    const [found] = await tx.select({ id: topic.id }).from(topic).where(and(eq(topic.id, topicId), eq(topic.siteId, siteId), inArray(topic.scope, [...WORKING_SCOPES]))).for("key share");
    return found ? changed(await tx.update(phrase).set({ topicId }).where(ofGroup(siteId, head)).returning({ id: phrase.id })) : { ok: false, error: "topic_gone" };
  });
}
