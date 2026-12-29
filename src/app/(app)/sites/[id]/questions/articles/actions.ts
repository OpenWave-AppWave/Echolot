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

/** Every action on an article: a member, two ids and an input of the right shape. */
async function change<Of extends z.ZodType>(ids: unknown[], shape: Of, input: unknown, make: (siteId: string, id: string, by: { id: string; name: string }, input: z.output<Of>) => Promise<Result>): Promise<Result> {
  const { user } = await requireMember();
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
export const saveAnswersAction = async (siteId: string, id: string, answers: unknown) => change([siteId, id], ANSWERS, answers, (site, one, by, said) => saveAnswers(site, one, by.id, said));
export const saveTextAction = async (siteId: string, id: string, text: unknown) => change([siteId, id], TEXT, text, (site, one, by, said) => saveText(site, one, by.id, said));
export const addSourceAction = async (siteId: string, id: string, source: unknown) => change([siteId, id], SOURCE, source, (site, one, by, said) => addSource(site, one, by.id, said));
export const dropSourceAction = async (siteId: string, id: string, sourceId: unknown) => change([siteId, id], z.uuid(), sourceId, (site, one, by, said) => dropSource(site, one, by.id, said));
export const vouchAction = async (siteId: string, id: string, sentence: unknown) => change([siteId, id], z.string().max(10_000), sentence, (site, one, by, said) => vouch(site, one, by, said, materialOf));
export const approveAction = async (siteId: string, id: string, version: unknown) => change([siteId, id], z.number().int(), version, (site, one, by, said) => approve(site, one, by.id, said, materialOf));
export const reviseAction = async (siteId: string, id: string) => change([siteId, id], z.undefined(), undefined, (site, one, by) => reviseArticle(site, one, by.id));
export const closeAction = async (siteId: string, id: string, closing: unknown) => change([siteId, id], CLOSING, closing, (site, one, by, said) => closeArticle(site, one, by.id, said));

const WORK = z.object({ does: z.enum(["write", "read", "find"]), url: z.string().trim().max(2048).optional() });
export const workAction = async (siteId: string, id: string, does: unknown, url?: unknown) =>
  change([siteId, id], WORK, { does, url }, async (site, one, by, said) => {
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
