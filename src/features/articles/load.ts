import { and, eq } from "drizzle-orm";
import { ownOf } from "@/lib/own-address";
import { endedAmong } from "@/platform/db/articles";
import { db, type Tx } from "@/platform/db/client";
import { article, page, site } from "@/platform/db/schema";
import { type Finding, findingsOf, isRead, type Known, type Text } from "./check";
import type { MaterialOf } from "./material";

export type Article = typeof article.$inferSelect;
type Conn = Pick<Tx, "select">;

export const textOf = ({ title, description, body }: Article): Text | null => (title && body ? { title, description: description ?? "", body } : null);
/** Counted anew each time: `findings` is what stands in the way of an approval. An approved text that lost a fact has to be approved again. */
export async function articleNow(siteId: string, id: string, materialOf: MaterialOf, conn: Conn = db) {
  const [[own], [about]] = await Promise.all([conn.select().from(article).where(and(eq(article.id, id), eq(article.siteId, siteId))), conn.select().from(site).where(eq(site.id, siteId))]);
  if (!own || !about?.confirmedAt) return null;
  const [material, pages, ended] = await Promise.all([materialOf(siteId, own.topicId), conn.select({ address: page.address }).from(page).where(eq(page.siteId, siteId)), endedAmong(own.facts, conn as typeof db)]);
  if (!material) return null;
  const known: Known = {
    question: material.question, facts: material.facts, asks: own.asks, sources: own.sources, pages: pages.map(({ address }) => address), own: ownOf(about),
    vouched: own.vouched, reading: own.reading, isLapsed: ended.size > 0,
  };
  const text = textOf(own);
  const findings: Finding[] = text ? findingsOf(text, known) : [];
  return { own, about, material, known, text, findings, isRead: !!text && isRead(text, known), isLapsed: known.isLapsed };
}
export type Now = NonNullable<Awaited<ReturnType<typeof articleNow>>>;
/** Only such a text may leave the app. */
export const mayLeave = ({ own, isLapsed }: Pick<Now, "own" | "isLapsed">) => own.state === "published" || (own.state === "approved" && !isLapsed);
