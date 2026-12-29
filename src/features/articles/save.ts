import { and, count, eq, inArray } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { isOwn, ownOf } from "@/lib/own-address";
import { siteAddress } from "@/lib/site-address";
import { evened } from "@/lib/text";
import { isUniqueViolation, type Result } from "@/platform/auth/access";
import { db, type Tx } from "@/platform/db/client";
import { article, CLOSE_REASONS, IN_WORK, site, topic } from "@/platform/db/schema";
import { endedZero } from "@/platform/runs/start-run";
import { EXPERIENCE, factsIn, sentencesIn } from "./check";
import { type Article, articleNow, textOf } from "./load";
import type { MaterialOf } from "./material";

const MOST_AT_ONCE = 3;
/** Questions to a person: more of them nobody answers. */
const MOST_ASKS = 7;
const MOST_SOURCES = 10;
const words = (most: number) => z.string().trim().max(most);
export const ANSWERS = z.array(z.object({ key: words(40), answer: words(2000), isUnknown: z.boolean() })).max(MOST_ASKS);
export const TEXT = z.object({ version: z.number().int(), title: words(200).min(1), description: words(400), author: words(120), body: words(60_000).min(1) });
export const SOURCE = z.object({ url: words(2048), quote: words(1000).min(10) });
export const CLOSING = z.object({ reason: z.enum(CLOSE_REASONS), note: words(500) });

const no = (error: string) => ({ ok: false, error }) as const;
/** What is known about the question, read before anything is locked: inside a change it would ask for a second connection. */
async function heldMaterial(siteId: string, id: string, materialOf: MaterialOf): Promise<MaterialOf> {
  const [own] = await db.select({ topicId: article.topicId }).from(article).where(and(eq(article.id, id), eq(article.siteId, siteId)));
  const material = own ? await materialOf(siteId, own.topicId) : null;
  return async () => material;
}
const inWork = async (tx: Tx, siteId: string) => (await tx.select({ open: count() }).from(article).where(and(eq(article.siteId, siteId), inArray(article.state, [...IN_WORK]))))[0].open;
/** Every change of an article is made while nobody else can make one. */
const change = (siteId: string, id: string, make: (now: Article, tx: Tx) => Promise<Result>) =>
  db.transaction(async (tx): Promise<Result> => {
    const [now] = await tx.select().from(article).where(and(eq(article.id, id), eq(article.siteId, siteId))).for("update");
    return now ? make(now, tx) : no("article_gone");
  });
const set = async (tx: Tx, id: string, by: string, values: Partial<typeof article.$inferInsert>): Promise<Result> => {
  await tx.update(article).set({ ...values, changedById: by, changedAt: new Date() }).where(eq(article.id, id));
  return { ok: true };
};
/** Any other text or material has to be approved again. */
const NOT_APPROVED = { state: "draft" as const, approvedAt: null, approvedById: null };
const isText = ({ state }: Article) => state === "draft" || state === "approved";

export async function startArticle(siteId: string, topicId: string, by: string, materialOf: MaterialOf): Promise<Result<{ id: string }> | { ok: false; error: string; page: string }> {
  const material = await materialOf(siteId, topicId);
  if (!material) return no("topic_gone");
  if (material.answeredOn) return { ok: false, error: "article_answered", page: material.answeredOn };
  try {
    return await db.transaction(async (tx): Promise<Result<{ id: string }>> => {
      // One at a time, so that two clicks cannot pass the limit together.
      const [about] = await tx.select({ at: site.confirmedAt }).from(site).where(eq(site.id, siteId)).for("no key update");
      const [asked] = await tx.select({ id: topic.id }).from(topic).where(and(eq(topic.id, topicId), eq(topic.siteId, siteId)));
      if (!about?.at || !asked) return no("topic_gone");
      if ((await inWork(tx, siteId)) >= MOST_AT_ONCE) return no("articles_in_work");
      const asks = [EXPERIENCE, ...material.asks.slice(0, MOST_ASKS - 1)].map((key) => ({ key, answer: null, isUnknown: false }));
      const [{ id }] = await tx.insert(article).values({ siteId, topicId, asks, changedById: by }).returning({ id: article.id });
      return { ok: true, id };
    });
  } catch (error) {
    if (isUniqueViolation(error)) return no("article_exists");
    throw error;
  }
}

export const saveAnswers = (siteId: string, id: string, by: string, answers: z.output<typeof ANSWERS>) =>
  change(siteId, id, async (now, tx) => {
    if (now.state !== "asking" && !isText(now)) return no("article_changed");
    const asks = now.asks.map((one) => {
      const said = answers.find(({ key }) => key === one.key);
      return said ? { key: one.key, answer: said.answer || null, isUnknown: !said.answer && said.isUnknown } : one;
    });
    return set(tx, id, by, { asks, ...(isText(now) && NOT_APPROVED) });
  });

export const saveText = (siteId: string, id: string, by: string, { version, author, ...text }: z.output<typeof TEXT>) =>
  change(siteId, id, async (now, tx) => {
    // Somebody else saved in the meantime: nothing of theirs is written over.
    if (now.version !== version || !isText(now)) return no("article_changed");
    const isSame = now.title === text.title && now.description === text.description && now.body === text.body;
    const kept = new Set(sentencesIn(text));
    return set(tx, id, by, { ...text, author: author || null, version: version + 1, vouched: now.vouched.filter(({ sentence }) => kept.has(sentence)), ...((!isSame || now.author !== (author || null)) && NOT_APPROVED) });
  });

export const addSource = (siteId: string, id: string, by: string, { url, quote }: z.output<typeof SOURCE>) =>
  change(siteId, id, async (now, tx) => {
    if (now.state !== "asking" && !isText(now)) return no("article_changed");
    if (!/^https?:\/\//i.test(url) || !siteAddress(url)) return no("article_source_address");
    if (now.sources.length >= MOST_SOURCES) return no("article_sources_full");
    return set(tx, id, by, { sources: [...now.sources, { id: randomUUID(), url: new URL(url).href, quote: evened(quote), state: "waiting", at: null }], ...(isText(now) && NOT_APPROVED) });
  });
export const dropSource = (siteId: string, id: string, by: string, sourceId: string) =>
  change(siteId, id, async (now, tx) => (now.state !== "asking" && !isText(now) ? no("article_changed") : set(tx, id, by, { sources: now.sources.filter((one) => one.id !== sourceId), ...(isText(now) && NOT_APPROVED) })));

/** A person says that a sentence is true. A number needs more than that: a fact, an answer or a source. */
export async function vouch(siteId: string, id: string, by: { id: string; name: string }, sentence: string, materialOf: MaterialOf) {
  const held = await heldMaterial(siteId, id, materialOf);
  return change(siteId, id, async (now, tx) => {
    const about = await articleNow(siteId, id, held, tx);
    if (!isText(now) || !about?.findings.some((one) => one.about === sentence && ["no_source", "says_more", "about_other", "puts_us_first"].includes(one.code))) return no("article_changed");
    return set(tx, id, by.id, { vouched: [...now.vouched, { sentence, by: by.name, at: new Date().toISOString() }] });
  });
}

export async function approve(siteId: string, id: string, by: string, version: number, materialOf: MaterialOf) {
  const held = await heldMaterial(siteId, id, materialOf);
  return change(siteId, id, async (now, tx) => {
    const about = await articleNow(siteId, id, held, tx);
    const text = textOf(now);
    if (!about || !text || now.version !== version || !isText(now)) return no("article_changed");
    if (!now.author) return no("article_no_author");
    if (!(await endedZero(siteId, tx))) return no("article_before_zero");
    // That a fact ended is answered by this approval, when all the rest still holds without it.
    if (!about.isRead || about.findings.some(({ code }) => code !== "fact_ended")) return no("article_not_ready");
    return set(tx, id, by, { state: "approved", approvedAt: new Date(), approvedById: by, facts: factsIn(text, about.material.facts) });
  });
}

/** Where it was published, as a person says it. Only our own visit makes it published. */
export const saveAddress = (siteId: string, id: string, by: string, url: string) =>
  change(siteId, id, async (now, tx) => {
    if (now.state !== "approved") return no("article_changed");
    const [about] = await tx.select().from(site).where(eq(site.id, siteId));
    if (!/^https?:\/\//i.test(url) || !isOwn(url, ownOf(about))) return no("article_address_elsewhere");
    return set(tx, id, by, { typedUrl: new URL(url).href, seen: null });
  });

/** A published text that has to be corrected: the page keeps its address, and its new words are looked for there. */
export const reviseArticle = (siteId: string, id: string, by: string) =>
  change(siteId, id, async (now, tx) => {
    if (now.state !== "published") return no("article_changed");
    // The task about it is over once somebody works on it. The site is locked with it, so that the limit holds.
    await tx.update(site).set({ correctedAt: new Date() }).where(eq(site.id, siteId));
    if ((await inWork(tx, siteId)) >= MOST_AT_ONCE) return no("articles_in_work");
    return set(tx, id, by, { ...NOT_APPROVED, typedUrl: now.seen!.url, seen: null, publishedAt: null, reading: null });
  });

/** One that was published stays, also while it is corrected: its page is on the website. */
export const closeArticle = (siteId: string, id: string, by: string, { reason, note }: z.output<typeof CLOSING>) =>
  change(siteId, id, async (now, tx) => (now.onSite || now.state === "closed" ? no("article_changed") : set(tx, id, by, { state: "closed", closeReason: reason, closeNote: note || null })));
