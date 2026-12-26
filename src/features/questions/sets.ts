import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { evened } from "@/lib/text";
import type { Result } from "@/platform/auth/access";
import { db, type Tx } from "@/platform/db/client";
import { markCorrected } from "@/platform/db/corrected";
import { BASKETS, isSetAside, SUBJECTS, WORKING_SCOPES } from "@/platform/db/question-kinds";
import { question, questionSet, site, topic } from "@/platform/db/schema";
import { isPersonal, pastedQuestions, stillAsks } from "./bank";
import { firmNow } from "./firm";
import { lockSets, nextVersion } from "./locks";
import { brokenRules, SIZE } from "./rules";
import { demandFor } from "./demand";
import { addTopics, backAt, phrasesOf } from "./topics";

/** A row of the draft as a person leaves it. `questionId`: one that is there; `topicId`: one taken from the bank; neither: typed in now. */
export const DRAFT_INPUT = z.object({
  setId: z.uuid(),
  /** When the draft was changed last, as the person saw it: somebody else's work is not written over. */
  seen: z.iso.datetime().nullable(),
  questions: z.array(z.object({ questionId: z.uuid().nullable(), topicId: z.uuid().nullable(), text: z.string().transform(evened).pipe(z.string().min(1).max(500)), basket: z.enum(BASKETS), service: z.string().max(200).nullable() })).max(SIZE.most * 2),
});
export type DraftInput = z.input<typeof DRAFT_INPUT>;

/** Every change of a site's sets: one at a time, with the site locked first, as everywhere. */
function change<T extends object>(siteId: string, work: (tx: Tx) => Promise<Result<T>>): Promise<Result<T>> {
  return db.transaction(async (tx) => {
    const [found] = await tx.select({ id: site.id }).from(site).where(eq(site.id, siteId)).for("key share");
    if (!found) return { ok: false, error: "site_gone" };
    await lockSets(tx, siteId);
    return work(tx);
  });
}
const draftOf = async (tx: Tx, siteId: string, setId: string, seen: string | null) => {
  const [draft] = await tx.select().from(questionSet).where(and(eq(questionSet.id, setId), eq(questionSet.siteId, siteId), isNull(questionSet.approvedAt)));
  return draft && (draft.editedAt?.toISOString() ?? null) === seen ? draft : null;
};
const inSet = (tx: Pick<Tx, "select">, setId: string) => tx.select().from(question).where(eq(question.questionSetId, setId)).orderBy(asc(question.position));

/** Saves the draft as a person left it. The source of a question stays that of the row or the topic it comes from. */
export const saveDraft = (siteId: string, memberId: string, { setId, seen, questions }: z.output<typeof DRAFT_INPUT>) =>
  change<{ seen: string }>(siteId, async (tx) => {
    const draft = await draftOf(tx, siteId, setId, seen);
    if (!draft) return { ok: false, error: "set_changed" };
    if (questions.some(({ text }) => isPersonal(text))) return { ok: false, error: "set_breaks_rules" };
    const now = await firmNow(siteId, tx);
    if (!now) return { ok: false, error: "profile_not_confirmed" };
    const before = new Map((await inSet(tx, setId)).map((one) => [one.id, one]));
    const wanted = questions.flatMap(({ topicId }) => topicId ?? []);
    const topics = new Map(wanted.length ? (await tx.select().from(topic).where(and(eq(topic.siteId, siteId), inArray(topic.id, wanted), inArray(topic.scope, [...WORKING_SCOPES])))).map((one) => [one.id, one] as const) : []);
    const phrases = topics.size ? await phrasesOf(siteId, now, tx) : [];
    // Reworded into another question, it is no longer what the source asked.
    const oldOf = (one: (typeof questions)[number]) => { const old = one.questionId ? before.get(one.questionId) : undefined; return old && (stillAsks(old.text, one.text) || stillAsks(old.sourceText, one.text)) ? old : undefined; };
    const fromBank = (one: (typeof questions)[number]) => { const from = !one.questionId && one.topicId ? topics.get(one.topicId) : undefined; return from && stillAsks(from.question, one.text) ? from : undefined; };
    if (questions.some(({ questionId, topicId }) => (questionId ? !before.has(questionId) : topicId && !topics.has(topicId)))) return { ok: false, error: "set_changed" };
    const typed = questions.filter((one) => !oldOf(one) && !fromBank(one));
    const added = await addTopics(tx, siteId, now.language, typed.map(({ text, service }) => ({ question: text, source: "team", sourceText: text, service, addedBy: memberId })));
    if (added.some(({ id }) => !id)) return { ok: false, error: "question_empty" };
    const typedTopics = new Map(typed.map((one, i) => [one, added[i].id!]));
    const rows = questions.map((one, i) => {
      const own = { questionSetId: setId, position: i + 1, text: one.text, basket: one.basket, service: one.service && now.services.includes(one.service) ? one.service : null };
      const old = oldOf(one);
      if (old) return { ...own, topicId: old.topicId, source: old.source, sourceText: old.sourceText, demand: old.demand };
      const from = fromBank(one);
      if (from) return { ...own, topicId: from.id, source: from.source, sourceText: from.source === "customer" ? from.question : from.sourceText, demand: demandFor(from, phrases) };
      return { ...own, topicId: typedTopics.get(one)!, source: "team" as const, sourceText: one.text };
    });
    await tx.delete(question).where(eq(question.questionSetId, setId));
    if (rows.length) await tx.insert(question).values(rows);
    // To the millisecond, as a browser gives it back; never the same twice.
    const editedAt = new Date(Math.max(Date.now(), (draft.editedAt?.getTime() ?? 0) + 1));
    await tx.update(questionSet).set({ editedAt }).where(eq(questionSet.id, setId));
    return { ok: true, seen: editedAt.toISOString() };
  });

/** Freezes the draft as the next version. The rules are checked again here: the screen may be old. */
export const approveSet = (siteId: string, memberId: string, setId: string, seen: string | null) =>
  change(siteId, async (tx) => {
    const draft = await draftOf(tx, siteId, setId, seen);
    if (!draft) return { ok: false, error: "set_changed" };
    const now = await firmNow(siteId, tx);
    if (!now) return { ok: false, error: "profile_not_confirmed" };
    if (brokenRules(await inSet(tx, setId), now).some(({ stops }) => stops)) return { ok: false, error: "set_breaks_rules" };
    await tx.update(questionSet).set({ approvedAt: new Date(), approvedBy: memberId }).where(eq(questionSet.id, setId));
    return { ok: true };
  });

/** Starts the next version from the approved one. No run replaces it: a person has asked for it. */
export const startVersion = (siteId: string) =>
  change(siteId, async (tx) => {
    const [last] = await tx.select().from(questionSet).where(eq(questionSet.siteId, siteId)).orderBy(desc(questionSet.version)).limit(1);
    if (!last?.approvedAt) return { ok: false, error: "set_changed" };
    const [made] = await tx.insert(questionSet).values({ siteId, version: await nextVersion(tx, siteId), wordedBy: last.wordedBy, editedAt: new Date() }).returning();
    await tx.insert(question).values((await inSet(tx, last.id)).map((one) => ({ ...one, id: undefined, questionSetId: made.id })));
    return { ok: true };
  });

/** Leaves a version that was started and not approved. The approved one before it stays. */
export const dropDraft = (siteId: string, setId: string, seen: string | null) =>
  change(siteId, async (tx) => {
    const draft = await draftOf(tx, siteId, setId, seen);
    if (!draft || !(await tx.$count(questionSet, and(eq(questionSet.siteId, siteId), isNotNull(questionSet.approvedAt))))) return { ok: false, error: "set_changed" };
    await tx.delete(questionSet).where(eq(questionSet.id, setId));
    return { ok: true };
  });

export type Pasted = { added: number; known: number; refused: ReturnType<typeof pastedQuestions>["refused"] };
const MOST_PASTED = 500;
/** The page and the runs read the whole bank. */
const MOST_IN_BANK = 3000;
/** Puts questions customers asked into the bank. */
export const addCustomerQuestions = (siteId: string, memberId: string, text: string) =>
  change<Pasted>(siteId, async (tx) => {
    const [{ language }] = await tx.select({ language: site.language }).from(site).where(eq(site.id, siteId));
    const { questions, refused } = pastedQuestions(text);
    if (questions.length > MOST_PASTED) return { ok: false, error: "paste_too_long" };
    if ((await tx.$count(topic, eq(topic.siteId, siteId))) + questions.length > MOST_IN_BANK) return { ok: false, error: "bank_full" };
    const topics = await addTopics(tx, siteId, language ?? "", questions.map((one) => ({ question: one, source: "customer", sourceText: one, addedBy: memberId })));
    const added = topics.filter((one) => one.added).length;
    return { ok: true, added, known: topics.length - added, refused };
  });

export async function setSubject(siteId: string, memberId: string, topicId: string, subject: (typeof SUBJECTS)[number]): Promise<Result> {
  const [changed] = await db.update(topic).set({ subject, subjectBy: memberId }).where(and(eq(topic.id, topicId), eq(topic.siteId, siteId))).returning({ id: topic.id });
  return changed ? { ok: true } : { ok: false, error: "topic_gone" };
}

/** A member's word: the question is worked on, and no rule and no model sets it aside again. */
export async function keepQuestion(siteId: string, memberId: string, topicId: string): Promise<Result> {
  const [changed] = await db.update(topic).set({ scope: "kept", scopeBy: memberId, backAt }).where(and(eq(topic.id, topicId), eq(topic.siteId, siteId))).returning({ id: topic.id });
  if (!changed) return { ok: false, error: "topic_gone" };
  await markCorrected(siteId);
  return { ok: true };
}

/** The draft, the last approved set, and what the bank holds. */
export async function setsOf(siteId: string) {
  const sets = await db.select().from(questionSet).where(eq(questionSet.siteId, siteId)).orderBy(desc(questionSet.version));
  const withQuestions = async (one: typeof questionSet.$inferSelect | undefined) => (one ? { ...one, questions: await inSet(db, one.id) } : null);
  const [draft, approved] = await Promise.all([withQuestions(sets.find((one) => !one.approvedAt)), withQuestions(sets.find((one) => one.approvedAt))]);
  return { draft, approved };
}
export type SetWithQuestions = NonNullable<Awaited<ReturnType<typeof setsOf>>["draft"]>;
/**
 * The questions of customers a result is shown with, each with the demand of the phrase it was made of. `aside`: a result
 * shows it only where the assistants were asked it.
 */
export async function bankOf(siteId: string) {
  const now = await firmNow(siteId);
  if (!now) return [];
  const [topics, phrases] = await Promise.all([topicsOf(siteId), phrasesOf(siteId, now)]);
  return topics.map((one) => ({ id: one.id, question: one.question, subject: one.subject, demand: demandFor(one, phrases), aside: isSetAside(one.scope) }));
}
/** Every question, also those set aside and not sorted yet. */
export const topicsOf = (siteId: string) => db.select().from(topic).where(eq(topic.siteId, siteId)).orderBy(sql`array_position(array['customer','team','people_also_ask','autocomplete','phrase','profile'], ${topic.source})`, desc(topic.createdAt), asc(topic.id));
