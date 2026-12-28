import { eq } from "drizzle-orm";
import { addTopics } from "@/features/questions/server";
import { handTask } from "@/features/score-report/server";
import { groupNow, moveGroup } from "@/features/search/server";
import type { Result } from "@/platform/auth/access";
import { db } from "@/platform/db/client";
import { site } from "@/platform/db/schema";

/** Makes a task of what the app proposes for a group. The decision, the page and the figures are computed again here: the browser names the group only. */
export async function chooseGroup(siteId: string, by: string, head: string): Promise<Result<{ taskId: string }>> {
  const group = await groupNow(siteId, head);
  if (!group || group.state === "skipped") return { ok: false, error: "group_gone" };
  const { kind, url } = group.decision;
  if (!group.source) return { ok: false, error: "group_changed" };
  const about = { phrase: head, phrases: group.phrases.map(({ text }) => text), demand: group.median, source: group.source };
  if (kind === "improve" && url) return handTask(siteId, by, { ...about, code: "phrase_group_improve", url, topicId: group.topic?.id ?? null });
  if (kind !== "article" && kind !== "offer_page") return { ok: false, error: "group_changed" };
  let topicId = group.topic?.id ?? null;
  if (!topicId) {
    // The need has no question yet: a member has just said that it is one of the firm's customers.
    const [found] = await db.select({ language: site.language }).from(site).where(eq(site.id, siteId));
    const [added] = await db.transaction((tx) => addTopics(tx, siteId, found?.language ?? "", [{ question: head, source: "team", sourceText: head, scope: "kept", addedBy: by }]));
    const moved = added.id ? await moveGroup(siteId, head, added.id) : ({ ok: false, error: "group_gone" } as const);
    if (!moved.ok) return moved;
    topicId = added.id!;
  }
  return handTask(siteId, by, { ...about, code: kind === "article" ? "phrase_group_article" : "phrase_group_offer", topicId });
}
