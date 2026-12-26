"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Result } from "@/platform/auth/access";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { SUBJECTS } from "@/platform/db/question-kinds";
import { allow } from "@/platform/net/rate-limit";
import { queue } from "@/platform/runs/queue";
import { startRun } from "@/platform/runs/start-run";
import { addCustomerQuestions, approveSet, DRAFT_INPUT, type DraftInput, dropDraft, keepQuestion, saveDraft, setSubject, startVersion } from "../sets";

const id = z.uuid();
const seenAt = z.iso.datetime().nullable();
/** Runs that cost money, for one member in an hour. */
const PAID_RUNS = 20;
const HOUR = 3_600_000;
const LONGEST_PASTE = 50_000;
const PASTES = 60;

/** The site an action is about, and its pages drawn anew afterwards. */
async function forSite<T extends object>(siteId: string, work: (site: string) => Promise<Result<T>>): Promise<Result<T>> {
  const site = id.safeParse(siteId);
  if (!site.success) return { ok: false, error: "site_gone" };
  const result = await withoutQueryValues(work(site.data));
  revalidatePath(`/sites/${site.data}`, "layout");
  return result;
}

/** Reads demand and questions and proposes a set. A paid run, so a person starts it only so often. */
export async function collectAction(siteId: string): Promise<Result> {
  const { user } = await requireMember();
  return forSite(siteId, async (site) => {
    if (!allow(`site-read:${user.id}`, PAID_RUNS, HOUR)) return { ok: false, error: "too_many_attempts" };
    const boss = await queue().catch(() => null);
    if (!boss) return { ok: false, error: "queue_unavailable" };
    const result = await startRun(boss, { siteId: site, kind: "questions" });
    return result.ok ? { ok: true } : result;
  });
}

export async function saveDraftAction(siteId: string, values: DraftInput) {
  const { user } = await requireMember();
  return forSite(siteId, async (site) => {
    const input = DRAFT_INPUT.safeParse(values);
    if (!input.success) return { ok: false, error: "set_breaks_rules" };
    return saveDraft(site, user.id, input.data);
  });
}

export async function approveAction(siteId: string, setId: string, seen: string | null): Promise<Result> {
  const { user } = await requireMember();
  return forSite(siteId, async (site) => {
    const [set, at] = [id.safeParse(setId), seenAt.safeParse(seen)];
    return set.success && at.success ? approveSet(site, user.id, set.data, at.data) : { ok: false, error: "set_changed" };
  });
}

export async function newVersionAction(siteId: string): Promise<Result> {
  await requireMember();
  return forSite(siteId, (site) => startVersion(site));
}

export async function dropDraftAction(siteId: string, setId: string, seen: string | null): Promise<Result> {
  await requireMember();
  return forSite(siteId, async (site) => {
    const [set, at] = [id.safeParse(setId), seenAt.safeParse(seen)];
    return set.success && at.success ? dropDraft(site, set.data, at.data) : { ok: false, error: "set_changed" };
  });
}

export async function pasteAction(siteId: string, text: string) {
  const { user } = await requireMember();
  return forSite(siteId, async (site) => {
    if (!allow(`questions-paste:${user.id}`, PASTES, HOUR)) return { ok: false, error: "too_many_attempts" };
    const pasted = z.string().max(LONGEST_PASTE).safeParse(text);
    return pasted.success ? addCustomerQuestions(site, user.id, pasted.data) : { ok: false, error: "paste_too_long" };
  });
}

export async function subjectAction(siteId: string, topicId: string, subject: string): Promise<Result> {
  const { user } = await requireMember();
  return forSite(siteId, async (site) => {
    const [topic, chosen] = [id.safeParse(topicId), z.enum(SUBJECTS).safeParse(subject)];
    return topic.success && chosen.success ? setSubject(site, user.id, topic.data, chosen.data) : { ok: false, error: "topic_gone" };
  });
}

/** Brings a question back to the working list. */
export async function keepAction(siteId: string, topicId: string): Promise<Result> {
  const { user } = await requireMember();
  return forSite(siteId, async (site) => {
    const topic = id.safeParse(topicId);
    return topic.success ? keepQuestion(site, user.id, topic.data) : { ok: false, error: "topic_gone" };
  });
}
