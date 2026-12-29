"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { addSource, ANSWERS, approve, closeArticle, CLOSING, dropSource, reviseArticle, saveAddress, saveAnswers, saveText, SOURCE, startArticle, TEXT, vouch } from "@/features/articles";
import type { Result } from "@/platform/auth/access";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { allow } from "@/platform/net/rate-limit";
import { queue } from "@/platform/runs/queue";
import { startRun } from "@/platform/runs/start-run";
import { materialOf } from "./material";

const IDS = z.tuple([z.uuid(), z.uuid()]);
const HOUR = 3_600_000;
/** Texts that one person may have written or read in an hour: each asks a language model. */
const ASKS = 40;

type By = { id: string; name: string };
/** Every action on an article: two ids and an input of the right shape. Whoever calls it asked who the member is. */
async function change<Of extends z.ZodType>(user: By, ids: unknown[], shape: Of, input: unknown, make: (siteId: string, id: string, by: By, input: z.output<Of>) => Promise<Result>): Promise<Result> {
  const known = IDS.safeParse(ids);
  if (!known.success) return { ok: false, error: "article_gone" };
  const read = shape.safeParse(input);
  if (!read.success) return { ok: false, error: `article_${read.error.issues[0].path.findLast((one) => typeof one === "string") === "title" ? "no_title" : "too_long"}` };
  const result = await withoutQueryValues(make(...known.data, user, read.data));
  // A refusal changed nothing, so the form stays ready for the next try.
  if (result.ok) revalidatePath(`/sites/${known.data[0]}`, "layout");
  return result;
}

export async function startArticleAction(siteId: string, topicId: string) {
  const { user } = await requireMember();
  const ids = IDS.safeParse([siteId, topicId]);
  if (!ids.success) return { ok: false, error: "topic_gone" } as const;
  const result = await withoutQueryValues(startArticle(...ids.data, user.id, materialOf));
  if (result.ok) revalidatePath(`/sites/${ids.data[0]}`, "layout");
  return result;
}
export async function saveAnswersAction(siteId: string, id: string, answers: unknown) {
  const { user } = await requireMember();
  return change(user, [siteId, id], ANSWERS, answers, (site, one, by, said) => saveAnswers(site, one, by.id, said));
}
export async function saveTextAction(siteId: string, id: string, text: unknown) {
  const { user } = await requireMember();
  return change(user, [siteId, id], TEXT, text, (site, one, by, said) => saveText(site, one, by.id, said));
}
export async function addSourceAction(siteId: string, id: string, source: unknown) {
  const { user } = await requireMember();
  return change(user, [siteId, id], SOURCE, source, (site, one, by, said) => addSource(site, one, by.id, said));
}
export async function dropSourceAction(siteId: string, id: string, sourceId: unknown) {
  const { user } = await requireMember();
  return change(user, [siteId, id], z.uuid(), sourceId, (site, one, by, said) => dropSource(site, one, by.id, said));
}
export async function vouchAction(siteId: string, id: string, sentence: unknown) {
  const { user } = await requireMember();
  return change(user, [siteId, id], z.string().max(10_000), sentence, (site, one, by, said) => vouch(site, one, by, said, materialOf));
}
export async function approveAction(siteId: string, id: string, version: unknown) {
  const { user } = await requireMember();
  return change(user, [siteId, id], z.number().int(), version, (site, one, by, said) => approve(site, one, by.id, said, materialOf));
}
export async function reviseAction(siteId: string, id: string) {
  const { user } = await requireMember();
  return change(user, [siteId, id], z.undefined(), undefined, (site, one, by) => reviseArticle(site, one, by.id));
}
export async function closeAction(siteId: string, id: string, closing: unknown) {
  const { user } = await requireMember();
  return change(user, [siteId, id], CLOSING, closing, (site, one, by, said) => closeArticle(site, one, by.id, said));
}

const WORK = z.object({ does: z.enum(["write", "read", "find"]), url: z.string().trim().max(2048).optional() });
export async function workAction(siteId: string, id: string, does: unknown, url?: unknown) {
  const { user } = await requireMember();
  return change(user, [siteId, id], WORK, { does, url }, async (site, one, by, said) => {
    if (!allow(`article-write:${by.id}`, ASKS, HOUR)) return { ok: false, error: "too_many_attempts" };
    const boss = await queue().catch(() => null);
    if (!boss) return { ok: false, error: "queue_unavailable" };
    if (said.does === "find") {
      const saved = await saveAddress(site, one, by.id, said.url ?? "");
      if (!saved.ok) return saved;
    }
    const result = await startRun(boss, { siteId: site, kind: "article", parameters: { article: one, does: said.does } });
    return result.ok ? { ok: true } : result;
  });
}
