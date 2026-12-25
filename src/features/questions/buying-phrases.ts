import { and, desc, eq, isNotNull } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { question, questionSet } from "@/platform/db/schema";
import { names, questionKey } from "@/lib/phrases";
import { demandOf } from "@/platform/db/question-kinds";
import { basePhrases, current } from "./demand";
import { firmNow } from "./firm";
import { phrasesOf } from "./topics";

const MOST = 12;

/**
 * What people type when they want to buy: the phrases the approved buying questions were made of, then those about the same
 * questions, then the ones most in demand, and at last the services as the firm calls them. At most 12, the best first.
 */
export async function buyingPhrases(siteId: string): Promise<string[]> {
  const now = await firmNow(siteId);
  if (!now) return [];
  const [set] = await db.select({ id: questionSet.id }).from(questionSet).where(and(eq(questionSet.siteId, siteId), isNotNull(questionSet.approvedAt))).orderBy(desc(questionSet.version)).limit(1);
  const [asked, stored] = await Promise.all([
    set ? db.select().from(question).where(and(eq(question.questionSetId, set.id), eq(question.basket, "buying"))).orderBy(question.position) : [],
    phrasesOf(siteId, now),
  ]);
  const topics = new Set(asked.map(({ topicId }) => topicId));
  const wanted = current(stored, now).filter(({ text, intent }) => intent !== "informational" && intent !== "navigational" && !names(text, now.brands));
  const byDemand = wanted.map((one) => ({ ...one, median: demandOf(one.months)?.median ?? 0 })).sort((a, b) => b.median - a.median || a.text.localeCompare(b.text));
  const sources = asked.map(({ sourceText }) => sourceText.toLowerCase());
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
