import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { endedAmong, verdictsOf } from "@/platform/db/articles";
import { db } from "@/platform/db/client";
import { article, run, runStep, site, topic, UNDER_WAY, user } from "@/platform/db/schema";
import { articleNow } from "./load";
import type { MaterialOf } from "./material";
import type { Asked } from "./steps";

/** Every article of a website with its question. Null: there is no such site, or its profile is not confirmed. */
export async function articlesOf(siteId: string) {
  const [[about], rows] = await Promise.all([
    db.select({ zone: site.timeZone, language: site.language, confirmedAt: site.confirmedAt }).from(site).where(eq(site.id, siteId)),
    db.select({ id: article.id, topicId: article.topicId, state: article.state, seen: article.seen, facts: article.facts, verdicts: article.verdicts, publishedAt: article.publishedAt, changedAt: article.changedAt, closeReason: article.closeReason, question: topic.question })
      .from(article).innerJoin(topic, eq(topic.id, article.topicId)).where(eq(article.siteId, siteId)).orderBy(asc(article.createdAt)),
  ]);
  if (!about?.confirmedAt) return null;
  const ended = await endedAmong([...new Set(rows.flatMap(({ facts }) => facts))]);
  return { ...about, rows: rows.map(({ facts, verdicts, ...one }) => ({ ...one, verdict: verdictsOf({ verdicts, publishedAt: one.publishedAt }).at(-1) ?? null, isLapsed: facts.some((id) => ended.has(id)) })) };
}
export type Listed = NonNullable<Awaited<ReturnType<typeof articlesOf>>>["rows"][number];

/** One article with what stands in the way of its approval, and the last thing the worker did with it. */
export async function articleView(siteId: string, id: string, materialOf: MaterialOf) {
  const now = await articleNow(siteId, id, materialOf);
  if (!now) return null;
  const [[last], [approver]] = await Promise.all([
    db.select({ id: run.id, status: run.status, parameters: run.parameters }).from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "article"), sql`${run.parameters}->>'article' = ${id}`)).orderBy(desc(run.createdAt)).limit(1),
    now.own.approvedById ? db.select({ name: user.name }).from(user).where(eq(user.id, now.own.approvedById)) : [],
  ]);
  const steps = last ? await db.select().from(runStep).where(and(eq(runStep.runId, last.id), inArray(runStep.key, ["check_sources", "write_article", "read_article", "find_articles"]))).orderBy(asc(runStep.position)) : [];
  const works = !!last && (UNDER_WAY as readonly string[]).includes(last.status);
  return {
    ...now, approvedBy: approver?.name ?? null, works, does: last ? ((last.parameters as Asked).does ?? null) : null,
    steps: steps.filter(({ errorCode }) => errorCode !== "not_asked"),
    /** Why the last try gave nothing. */
    problem: works ? null : (steps.find(({ status }) => status === "failed")?.errorCode ?? null),
  };
}
export type View = NonNullable<Awaited<ReturnType<typeof articleView>>>;
