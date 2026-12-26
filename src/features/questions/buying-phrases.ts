import { and, desc, eq, isNotNull } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { question, questionSet, topic } from "@/platform/db/schema";
import { names, questionKey } from "@/lib/phrases";
import { demandOf, isSetAside, isWorking } from "@/platform/db/question-kinds";
import { basePhrases, current } from "./demand";
import { firmNow } from "./firm";
import { scopeByRules } from "./scope";
import { knownFirm, phrasesOf, sortByRules } from "./topics";

const MOST = 12;

/**
 * What people type when they want to buy: the phrases the approved buying questions were made of, then those about the same
 * questions, then the ones most in demand, and at last the services as the firm calls them. At most 12, the best first.
 */
export async function buyingPhrases(siteId: string): Promise<string[]> {
  const now = await firmNow(siteId);
  if (!now) return [];
  // The sorting step may not have run yet, and what is chosen here is kept for the whole run.
  await sortByRules(siteId);
  const [set] = await db.select({ id: questionSet.id }).from(questionSet).where(and(eq(questionSet.siteId, siteId), isNotNull(questionSet.approvedAt))).orderBy(desc(questionSet.version)).limit(1);
  const [asked, stored, sorted, known] = await Promise.all([
    set ? db.select().from(question).where(and(eq(question.questionSetId, set.id), eq(question.basket, "buying"))).orderBy(question.position) : [],
    phrasesOf(siteId, now),
    db.select({ id: topic.id, scope: topic.scope }).from(topic).where(eq(topic.siteId, siteId)),
    knownFirm(siteId, now.language),
  ]);
  const scopes = new Map(sorted.map(({ id, scope }) => [id, scope]));
  const topics = new Set(asked.map(({ topicId }) => topicId));
  const sources = asked.map(({ sourceText }) => sourceText.toLowerCase());
  // The approved questions are asked whatever is said of them since, so their searches stay too: two measurements compare.
  // Any other phrase whose question is not on the working list, or that the rules would set aside, starts no search.
  const isStarted = ({ text, topicId }: { text: string; topicId: string | null }) =>
    sources.includes(text) || (!!topicId && topics.has(topicId)) || ((!topicId || isWorking(scopes.get(topicId) ?? null)) && !isSetAside(scopeByRules(text, "phrase", known)));
  const wanted = current(stored, now).filter((one) => one.intent !== "informational" && one.intent !== "navigational" && !names(one.text, now.brands) && isStarted(one));
  const byDemand = wanted.map((one) => ({ ...one, median: demandOf(one.months)?.median ?? 0 })).sort((a, b) => b.median - a.median || a.text.localeCompare(b.text));
  const services = basePhrases(now.services, now.language, now.city).filter(({ phrase, service }) => [service, `${service} ${now.city}`].some((one) => one.toLowerCase() === phrase));
  const ranked = [
    ...sources.flatMap((source) => byDemand.find(({ text }) => text === source)?.text ?? []),
    ...byDemand.filter(({ topicId }) => topicId && topics.has(topicId)).map(({ text }) => text),
    ...byDemand.filter(({ intent, median }) => median > 0 && (intent === "commercial" || intent === "transactional")).map(({ text }) => text),
    ...services.map(({ phrase }) => phrase),
  ];
  // "Naprawa ekspresu" and "naprawy ekspresów" are one search.
  const searches = ranked.map(questionKey);
  return ranked.filter((_, i) => searches.indexOf(searches[i]) === i).slice(0, MOST);
}
