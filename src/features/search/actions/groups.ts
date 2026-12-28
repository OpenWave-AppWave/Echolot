"use server";

import { and, eq, isNotNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Result } from "@/platform/auth/access";
import { requireMember } from "@/platform/auth/session";
import { db, withoutQueryValues } from "@/platform/db/client";
import { site } from "@/platform/db/schema";
import { allow } from "@/platform/net/rate-limit";
import { queue } from "@/platform/runs/queue";
import { endedZero, startRun } from "@/platform/runs/start-run";
import { HEAD, moveGroup, restoreGroup, SKIP, skipGroup, TOPIC } from "../groups-change";

const HOUR = 3_600_000;
const PAID_RUNS = 20;
const CHANGES = 120;

/** Makes the list of new topics now, or looks for one topic alone. A paid run, so a person starts it only so often. */
export async function findTopicsAction(siteId: string, typed?: string): Promise<Result> {
  const { user } = await requireMember();
  const id = z.uuid().safeParse(siteId);
  if (!id.success) return { ok: false, error: "site_gone" };
  const topic = TOPIC.optional().safeParse(typed);
  if (!topic.success) return { ok: false, error: "topic_invalid" };
  if (!allow(`site-read:${user.id}`, PAID_RUNS, HOUR)) return { ok: false, error: "too_many_attempts" };
  const boss = await queue().catch(() => null);
  if (!boss) return { ok: false, error: "queue_unavailable" };
  const result = await withoutQueryValues((async () => {
    const [found] = await db.select({ id: site.id }).from(site).where(and(eq(site.id, id.data), isNotNull(site.confirmedAt)));
    if (!found || !(await endedZero(found.id))) return { ok: false, error: "site_gone" } as const;
    return startRun(boss, { siteId: found.id, kind: "keywords", ...(topic.data && { parameters: { topic: topic.data } }) });
  })());
  revalidatePath(`/sites/${id.data}`, "layout");
  return result.ok ? { ok: true } : result;
}

/** One change of a group by a member: how often, and what was sent, are looked at first. */
async function change(by: string, siteId: string, head: string, work: (siteId: string, head: string) => Promise<Result>): Promise<Result> {
  if (!allow(`phrases:${by}`, CHANGES, HOUR)) return { ok: false, error: "too_many_attempts" };
  const [id, group] = [z.uuid().safeParse(siteId), HEAD.safeParse(head)];
  if (!id.success) return { ok: false, error: "site_gone" };
  if (!group.success) return { ok: false, error: "group_gone" };
  const result = await withoutQueryValues(work(id.data, group.data));
  revalidatePath(`/sites/${id.data}`, "layout");
  return result;
}

export async function skipGroupAction(siteId: string, head: string, reason: string): Promise<Result> {
  const { user } = await requireMember();
  const why = SKIP.safeParse(reason);
  return change(user.id, siteId, head, async (id, group) => (why.success ? skipGroup(id, user.id, group, why.data) : { ok: false, error: "input_invalid" }));
}
export async function restoreGroupAction(siteId: string, head: string): Promise<Result> {
  const { user } = await requireMember();
  return change(user.id, siteId, head, restoreGroup);
}
export async function moveGroupAction(siteId: string, head: string, topicId: string): Promise<Result> {
  const { user } = await requireMember();
  const topic = z.uuid().safeParse(topicId);
  return change(user.id, siteId, head, async (id, group) => (topic.success ? moveGroup(id, group, topic.data) : { ok: false, error: "no_topic_chosen" }));
}
