import { and, desc, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { isEnded } from "@/platform/db/ended-run";
import { page, phrase, question, questionSet, run, site, topic, topicAnswer } from "@/platform/db/schema";
import { registerFor } from "../disputes";
import { isOfGroup, TOPIC_CODE } from "../matters";
import type { TaskRow } from "../read";
import { contentOf, type TopicKnown } from "./content";
import type { BriefDeps } from "./data";
import { sorted } from "./stated";

// Apart from the text of the brief, which needs the screens: the worker asks for this too.

/** What is stored about the questions behind these tasks. The page is the one the last measurement found a part of the answer on; the rest of its verdict stands with the task. */
export async function topicsOf(siteId: string, tasks: (Pick<TaskRow, "id" | "topicId" | "reasons"> & { state?: TaskRow["state"] })[]): Promise<TopicKnown[]> {
  const ids = tasks.flatMap(({ topicId, state }) => (topicId && state !== "done" ? [topicId] : []));
  if (!ids.length) return [];
  const topics = await db.select({ topic, country: site.country, language: site.language }).from(topic).innerJoin(site, eq(site.id, topic.siteId)).where(and(eq(topic.siteId, siteId), inArray(topic.id, ids)));
  const [{ country, language } = { country: null, language: null }] = topics;
  const services = [...new Set(topics.flatMap(({ topic: { service } }) => service ?? []))];
  const [answers, [set], phrases] = await Promise.all([
    db.selectDistinctOn([topicAnswer.topicId], { topicId: topicAnswer.topicId, state: topicAnswer.state, page: page.address }).from(topicAnswer).innerJoin(run, eq(run.id, topicAnswer.runId)).leftJoin(page, eq(page.id, topicAnswer.pageId)).where(and(eq(run.siteId, siteId), isEnded(), inArray(topicAnswer.topicId, ids))).orderBy(topicAnswer.topicId, desc(run.createdAt)),
    db.select({ id: questionSet.id }).from(questionSet).where(and(eq(questionSet.siteId, siteId), isNotNull(questionSet.approvedAt))).orderBy(desc(questionSet.version)).limit(1),
    // A phrase that belongs to another question stands in the brief of that one.
    country && language ? db.select({ topicId: phrase.topicId, service: phrase.service, text: phrase.text, months: phrase.months, origin: phrase.origin }).from(phrase).where(and(eq(phrase.siteId, siteId), eq(phrase.country, country), eq(phrase.language, language), or(inArray(phrase.topicId, ids), and(isNull(phrase.topicId), inArray(phrase.service, services))))) : [],
  ]);
  const asked = new Set(set ? (await db.select({ topicId: question.topicId }).from(question).where(eq(question.questionSetId, set.id))).map(({ topicId }) => topicId) : []);
  return tasks.flatMap(({ id, topicId, reasons }) => {
    const own = topics.find((one) => one.topic.id === topicId)?.topic;
    if (!own) return [];
    const { missing = null, demand = null, vacant = null } = ((reasons.find(({ code }) => code === TOPIC_CODE) ?? reasons.find(({ code }) => isOfGroup(code)))?.details ?? {}) as Partial<Pick<TopicKnown, "missing" | "demand" | "vacant">>;
    const { question: words, subject, source, sourceText, service } = own;
    return [{
      taskId: id, question: words, subject, source, sourceText, service, missing, demand, vacant,
      page: answers.find((one) => one.topicId === own.id && one.state === "partly")?.page ?? null,
      isAsked: asked.has(own.id),
      phrases: phrases.filter((one) => one.topicId === own.id || (!one.topicId && !!service && one.service === service)),
    }];
  });
}

/** What an article about one question of customers rests on; null when the question is not there. The same facts and questions as in the brief of its task. */
export async function articleMaterial(siteId: string, topicId: string, deps: Pick<BriefDeps, "registerOf" | "contradictions">) {
  const [[known], [about], [last]] = await Promise.all([
    topicsOf(siteId, [{ id: topicId, topicId, reasons: [] }]),
    db.select({ services: site.services, city: site.city, language: site.language }).from(site).where(eq(site.id, siteId)),
    db.select({ state: topicAnswer.state, page: page.address }).from(topicAnswer).innerJoin(run, eq(run.id, topicAnswer.runId)).leftJoin(page, eq(page.id, topicAnswer.pageId)).where(and(eq(run.siteId, siteId), eq(topicAnswer.topicId, topicId))).orderBy(desc(run.createdAt)).limit(1),
  ]);
  if (!known || !about) return null;
  const register = await registerFor(siteId, deps);
  const { topic: { question: words, subject }, service, facts, ask, phrases } = contentOf(known, { stated: sorted(register).stated, register: register.facts, site: about });
  return { question: words, subject, service, answeredOn: last?.state === "yes" ? last.page : null, asks: ask, phrases: phrases.filter(({ use }) => use !== "unused").map(({ text }) => text), facts: facts.map(({ id, type, subject: of, value }) => ({ id, type, subject: of, value })) };
}
