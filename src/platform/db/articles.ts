import { and, eq, inArray, isNotNull } from "drizzle-orm";
import type { ArticleVerdict } from "./article-schema";
import { db } from "./client";
import { article, fact } from "./schema";

// What a stored article says to others. The feature of articles writes it; the queue of tasks reads it.

export type ToImprove = { url: string; title: string; why: "fact_ended" | NonNullable<ArticleVerdict["why"]> | "join"; at: Date };

/** The verdicts about the text that is on the website now, and not about one that was corrected since. */
export const verdictsOf = ({ verdicts, publishedAt }: { verdicts: ArticleVerdict[]; publishedAt: Date | null }) => (publishedAt ? verdicts.filter(({ at }) => at >= publishedAt.toISOString()) : []);

/** Of these facts, the ones that hold no more. */
export async function endedAmong(ids: string[], conn: Pick<typeof db, "select"> = db): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await conn.select({ id: fact.id, until: fact.until }).from(fact).where(inArray(fact.id, ids));
  // A fact that was deleted holds no more either.
  return new Set(ids.filter((id) => { const found = rows.find((one) => one.id === id); return !found || found.until !== null; }));
}

/** Published articles that a person should correct: a fact in them ended, or their last verdict says so. */
export async function articlesToImprove(siteId: string): Promise<ToImprove[]> {
  const rows = await db.select().from(article).where(and(eq(article.siteId, siteId), eq(article.state, "published"), isNotNull(article.seen)));
  const ended = await endedAmong([...new Set(rows.flatMap(({ facts }) => facts))]);
  return rows.flatMap(({ title, seen, facts, verdicts, publishedAt }) => {
    const last = verdictsOf({ verdicts, publishedAt }).at(-1);
    const why = facts.some((id) => ended.has(id)) ? "fact_ended" as const : last?.word === "join" ? "join" as const : last?.word === "improve" ? last.why ?? "not_seen" : null;
    return why ? [{ url: seen!.url, title: title!, why, at: why === "fact_ended" || !last ? publishedAt! : new Date(last.at) }] : [];
  });
}
