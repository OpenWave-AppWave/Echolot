import { createHash } from "node:crypto";
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db, type Tx } from "@/platform/db/client";
import { phrase, topic } from "@/platform/db/schema";
import type { QuestionSource } from "@/platform/db/question-kinds";
import { LONGEST_IN_BANK, questionKey } from "./bank";
import type { KnownPhrase } from "./demand-reads";
import { isQuestion, subjectOf } from "./words";

/** Of one length, however long the question. */
const keyOf = (question: string) => createHash("sha256").update(questionKey(question)).digest("base64url");

export type NewTopic = { question: string; source: QuestionSource; sourceText: string; service?: string | null; callId?: string | null; addedBy?: string | null };
/** Adds the questions the bank does not have. Gives the topic of each, in the order given; one without a letter has none. */
export async function addTopics(tx: Tx, siteId: string, language: string, found: NewTopic[]): Promise<{ id: string | null; added: boolean }[]> {
  const rows = found.map((one) => ({ ...one, siteId, question: one.question.slice(0, LONGEST_IN_BANK), key: keyOf(one.question), subject: subjectOf(one.question, language), usable: questionKey(one.question) !== "" }));
  const fresh = [...new Map(rows.filter(({ usable }) => usable).map((row) => [row.key, row])).values()].sort((a, b) => a.key.localeCompare(b.key));
  if (!fresh.length) return rows.map(() => ({ id: null, added: false }));
  // The words people used stand before those of a search phrase or a pattern.
  const stored = await tx.insert(topic).values(fresh).onConflictDoUpdate({
    target: [topic.siteId, topic.key],
    set: { question: sql`excluded.question`, source: sql`excluded.source`, sourceText: sql`excluded.source_text`, addedBy: sql`excluded.added_by`, callId: sql`excluded.call_id` },
    setWhere: sql`(excluded.source = 'customer' and ${topic.source} <> 'customer') or (excluded.source = 'people_also_ask' and ${topic.source} in ('phrase', 'autocomplete', 'profile'))`,
  }).returning({ key: topic.key, isNew: sql<boolean>`xmax = 0` });
  const added = new Set(stored.flatMap(({ key, isNew }) => (isNew ? [key] : [])));
  const ids = new Map((await tx.select({ id: topic.id, key: topic.key }).from(topic).where(and(eq(topic.siteId, siteId), inArray(topic.key, fresh.map(({ key }) => key))))).map(({ id, key }) => [key, id]));
  return rows.map(({ key, usable }) => ({ id: usable ? ids.get(key)! : null, added: usable && added.has(key) }));
}

export type Place = { country: string; language: string };
export const phrasesOf = (siteId: string, { country, language }: Place, on: Pick<Tx, "select"> = db) =>
  on.select().from(phrase).where(and(eq(phrase.siteId, siteId), eq(phrase.country, country), eq(phrase.language, language))).orderBy(asc(phrase.text));

/** The service a phrase is about: the one with all of its words in the phrase, the longest first. */
export function serviceOf(text: string, services: string[]): string | null {
  const words = new Set(questionKey(text).split(" "));
  return services.toSorted((a, b) => b.length - a.length).find((one) => questionKey(one) && questionKey(one).split(" ").every((word) => words.has(word))) ?? null;
}

type NewPhrase = Partial<KnownPhrase> & { text: string; service: string | null; origin: (typeof phrase.$inferSelect)["origin"] };
/** Keeps phrases with what is known about them; one that is a question already goes to the bank in the words people used. */
export async function keepPhrases(tx: Tx, siteId: string, { country, language }: Place, found: NewPhrase[], callId: string | null) {
  const rows = [...new Map(found.map((one) => [one.text, one])).values()].sort((a, b) => a.text.localeCompare(b.text));
  // A phrase this app made up is no question of anybody until somebody has searched for it.
  const asked = rows.filter(({ text, origin, months }) => isQuestion(text, language) && (origin === "suggested" || months?.some(({ volume }) => volume > 0)));
  const topics = await addTopics(tx, siteId, language, asked.map(({ text, service, origin }) => ({ question: text, source: origin === "suggested" ? "autocomplete" : "phrase", sourceText: text, service, callId })));
  const topicAt = new Map(asked.map(({ text }, i) => [text, topics[i].id]));
  for (const { text, service, origin, ...known } of rows) {
    const topicId = topicAt.get(text);
    const values = { ...known, ...(known.months && { readAt: new Date() }), callId, service, ...(topicId && { topicId }) };
    // A suggestion says only that people type it: what is known about its demand stays.
    await tx.insert(phrase).values({ siteId, country, language, text, origin, ...values })
      .onConflictDoUpdate({ target: [phrase.siteId, phrase.country, phrase.language, phrase.text], set: origin === "suggested" ? { origin, service, ...(topicId && { topicId }) } : { ...values, ...(origin === "idea" && { origin: sql`case ${phrase.origin} when 'suggested' then 'suggested' else 'idea' end` }) } });
  }
}

/** A phrase and those counted together with it belong to the question that was made of it. */
export async function linkPhrase(tx: Tx, siteId: string, text: string, topicId: string) {
  const [own] = await tx.select({ core: phrase.coreKeyword }).from(phrase).where(and(eq(phrase.siteId, siteId), eq(phrase.text, text)));
  const together = [text, ...(own?.core ? [own.core] : [])];
  await tx.update(phrase).set({ topicId }).where(and(eq(phrase.siteId, siteId), or(inArray(phrase.text, together), inArray(phrase.coreKeyword, together)), isNull(phrase.topicId)));
}
