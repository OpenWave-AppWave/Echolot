import { createHash } from "node:crypto";
import { and, asc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { isQuestion, names, questionKey } from "@/lib/phrases";
import { PORTALS } from "@/lib/portals";
import { markCorrected } from "@/platform/db/corrected";
import { db, type Tx } from "@/platform/db/client";
import { answerReading, firm, phrase, site, topic } from "@/platform/db/schema";
import { isSetAside, type QuestionSource, type Scope, SET_ASIDE_SCOPES } from "@/platform/db/question-kinds";
import { LONGEST_IN_BANK } from "./bank";
import type { KnownPhrase } from "./demand-reads";
import { firmNow } from "./firm";
import { type KnownFirm, scopeByRules } from "./scope";
import { subjectOf } from "./words";

/** Of one length, however long the question. */
const keyOf = (question: string) => createHash("sha256").update(questionKey(question)).digest("base64url");

/** More names than any market has. Past them the rules hear only the most often said ones; the model sorts the rest. */
const MOST_HEARD = 200;
const isPortalName = (name: string) => name.toLowerCase().split(/[^\p{L}\p{N}-]+/u).some((word) => PORTALS.has(word));
/** What the rules of the bank are asked with. A place where firms are listed is no firm. */
export async function knownFirm(siteId: string, language: string, on: Pick<Tx, "select"> = db): Promise<KnownFirm> {
  const now = await firmNow(siteId, on);
  const former = await on.select({ name: firm.name }).from(firm).where(and(eq(firm.siteId, siteId), isNotNull(firm.until)));
  const said = sql<string>`jsonb_array_elements(${answerReading.recommended}) ->> 'name'`;
  const recommended = await on.select({ name: said }).from(answerReading).where(eq(answerReading.siteId, siteId)).groupBy(said).orderBy(sql`count(*) desc`, said).limit(MOST_HEARD);
  const brands = now?.brands ?? [];
  const others = [...new Set(now?.competitors)].sort();
  const heard = [...former, ...recommended.filter(({ name }) => !isPortalName(name))].map(({ name }) => name).filter((name) => !names(name, brands) && !others.includes(name));
  return { brands, services: now?.services ?? [], others, heard: [...new Set(heard)].sort(), city: now?.city ?? null, language };
}

/** For an update of topics: notes when one left those set aside. A run that began before did not work on it. */
export const backAt = sql`case when ${inArray(topic.scope, [...SET_ASIDE_SCOPES])} then now() else ${topic.backAt} end`;

/** `scope`: what a worded question takes from its material when the rules cannot tell. */
export type NewTopic = { question: string; source: QuestionSource; sourceText: string; service?: string | null; callId?: string | null; addedBy?: string | null; scope?: Scope | null };
/** Adds the questions the bank does not have. Gives the topic of each, in the order given; one without a letter has none. */
export async function addTopics(tx: Tx, siteId: string, language: string, found: NewTopic[]): Promise<{ id: string | null; added: boolean }[]> {
  const rows = found.map((one) => ({ ...one, siteId, question: one.question.slice(0, LONGEST_IN_BANK), key: keyOf(one.question), subject: subjectOf(one.question, language), usable: questionKey(one.question) !== "" }));
  const fresh = [...new Map(rows.filter(({ usable }) => usable).map((row) => [row.key, row])).values()].sort((a, b) => a.key.localeCompare(b.key));
  if (!fresh.length) return rows.map(() => ({ id: null, added: false }));
  const known = await knownFirm(siteId, language, tx);
  const same = and(eq(topic.siteId, siteId), inArray(topic.key, fresh.map(({ key }) => key)));
  const before = new Map((await tx.select({ key: topic.key, scope: topic.scope }).from(topic).where(same)).map(({ key, scope }) => [key, scope]));
  // A person's word stays; so does an earlier verdict when the rules cannot tell about the new words.
  const isNewScope = sql`${topic.scopeBy} is null and excluded.scope is not null`;
  // The words people used stand before those of a search phrase or a pattern.
  const stored = await tx.insert(topic).values(fresh.map((row) => ({ ...row, scope: scopeByRules(row.question, row.source, known) ?? row.scope ?? null }))).onConflictDoUpdate({
    target: [topic.siteId, topic.key],
    set: {
      question: sql`excluded.question`, source: sql`excluded.source`, sourceText: sql`excluded.source_text`, addedBy: sql`excluded.added_by`, callId: sql`excluded.call_id`,
      scope: sql`case when ${isNewScope} then excluded.scope else ${topic.scope} end`, scopeCallId: sql`case when ${isNewScope} then null else ${topic.scopeCallId} end`,
      backAt,
    },
    setWhere: sql`(excluded.source = 'customer' and ${topic.source} <> 'customer') or (excluded.source = 'people_also_ask' and ${topic.source} in ('phrase', 'autocomplete', 'profile'))
      or (excluded.source = 'team' and excluded.scope = 'kept' and (${topic.scope} is null or ${inArray(topic.scope, [...SET_ASIDE_SCOPES])}))`,
  }).returning({ key: topic.key, isNew: sql<boolean>`xmax = 0` });
  const added = new Set(stored.flatMap(({ key, isNew }) => (isNew ? [key] : [])));
  const after = await tx.select({ id: topic.id, key: topic.key, scope: topic.scope }).from(topic).where(same);
  // One that came back to the list, or left it, changes what the last result is counted from.
  if (after.some(({ key, scope }) => before.has(key) && isSetAside(before.get(key)!) !== isSetAside(scope))) await markCorrected(siteId, tx);
  const ids = new Map(after.map(({ id, key }) => [key, id]));
  return rows.map(({ key, usable }) => ({ id: usable ? ids.get(key)! : null, added: usable && added.has(key) }));
}

/**
 * Asks the rules again about every question no person has decided: a fact learned or gone since can change the verdict.
 * The model's word stands unless code can set the question aside. Free, and safe to run twice.
 */
export async function sortByRules(siteId?: string) {
  const rows = await db.select({ id: topic.id, siteId: topic.siteId, question: topic.question, source: topic.source, was: topic.scope, callId: topic.scopeCallId, language: site.language })
    .from(topic).innerJoin(site, eq(site.id, topic.siteId))
    .where(and(siteId ? eq(topic.siteId, siteId) : undefined, isNull(topic.scopeBy)));
  for (const [id, own] of Map.groupBy(rows, (row) => row.siteId)) {
    await db.transaction(async (tx) => {
      const known = await knownFirm(id, own[0].language ?? "", tx);
      const changed: ((typeof own)[number] & { scope: Scope | null })[] = [];
      for (const [i, row] of own.entries()) {
        // Every question is held against every name: between two portions the worker answers its heartbeats.
        if (i % 50 === 49) await new Promise(setImmediate);
        const rules = scopeByRules(row.question, row.source, known);
        // What the rules set aside rests on a fact: without it the model is asked. A working scope stays.
        const scope = row.callId ? (isSetAside(rules) ? rules : row.was) : (rules ?? (isSetAside(row.was) ? null : row.was));
        if (scope !== row.was) changed.push({ ...row, scope });
      }
      for (const [scope, of] of Map.groupBy(changed, (row) => row.scope)) await tx.update(topic).set({ scope, scopeCallId: null, backAt }).where(and(inArray(topic.id, of.map((row) => row.id)), isNull(topic.scopeBy)));
      if (changed.some(({ scope, was }) => isSetAside(scope) !== isSetAside(was))) await markCorrected(id, tx);
    });
  }
}

export type Place = { country: string; language: string };
export const phrasesOf = (siteId: string, { country, language }: Place, on: Pick<Tx, "select"> = db) =>
  on.select().from(phrase).where(and(eq(phrase.siteId, siteId), eq(phrase.country, country), eq(phrase.language, language))).orderBy(asc(phrase.text));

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
    // A suggestion says only that people type it: what is known about its demand stays. A topic it has already stays too: a person may have chosen it.
    await tx.insert(phrase).values({ siteId, country, language, text, origin, ...values })
      .onConflictDoUpdate({ target: [phrase.siteId, phrase.country, phrase.language, phrase.text], set: { ...(origin === "suggested" ? { origin, service } : { ...values, ...(origin === "idea" && { origin: sql`case ${phrase.origin} when 'made' then 'idea' else ${phrase.origin} end` }) }), topicId: sql`coalesce(${phrase.topicId}, excluded.topic_id)` } });
  }
}

/** A phrase and those counted together with it belong to the question that was made of it. */
export async function linkPhrase(tx: Tx, siteId: string, text: string, topicId: string) {
  const [own] = await tx.select({ core: phrase.coreKeyword }).from(phrase).where(and(eq(phrase.siteId, siteId), eq(phrase.text, text)));
  const together = [text, ...(own?.core ? [own.core] : [])];
  await tx.update(phrase).set({ topicId }).where(and(eq(phrase.siteId, siteId), or(inArray(phrase.text, together), inArray(phrase.coreKeyword, together)), isNull(phrase.topicId)));
}
