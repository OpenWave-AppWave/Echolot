import { eq } from "drizzle-orm";
import { createFormatter, createTranslator } from "next-intl";
import { afterAll, beforeEach, expect, it } from "vitest";
import { db } from "@/platform/db/client";
import { page, question, questionSet, run, site, siteProbe, task, taskDecision, topic, topicAnswer } from "@/platform/db/schema";
import { asked, newMember, newSite } from "@/test/sites";
import pl from "../../../messages/pl.json";
import { type Handed, handTask } from "./hand-task";
import { rescore } from "./steps";
import { type Format, guideOf, type T } from "./ui/guide-text";

beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});
const deps = { registerOf: async () => ({ isBuilt: false, findings: [] }) };
const t = createTranslator({ locale: "pl", messages: pl }) as unknown as T;
const words = { t, format: createFormatter({ locale: "pl", timeZone: "Europe/Warsaw" }) as unknown as Format, timeZone: "Europe/Warsaw", language: "pl" };

/** A firm after point zero, which read its pages for one question. */
async function firm(state: "no" | "yes" = "no") {
  const by = await newMember();
  const { id: siteId } = await newSite("example.com", { brand: "Serwis Kowalski", confirmedAt: new Date(), confirmedBy: by, businessType: "local_service", services: ["Naprawa"] });
  const [{ id: pageId }] = await db.insert(page).values({ siteId, address: "/oferta", kind: "offer" }).returning();
  const [set] = await db.insert(questionSet).values({ siteId, version: 1 }).returning();
  const [{ topicId }] = await db.insert(question).values(await asked(siteId, set.id, 1, "Jak odkamienić ekspres?")).returning();
  await db.update(questionSet).set({ approvedAt: new Date(), approvedBy: by }).where(eq(questionSet.id, set.id));
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "point_zero", status: "done", questionSetId: set.id }).returning();
  await db.insert(siteProbe).values({ siteId, runId, kind: "content", address: "files", at: new Date(), facts: { files: [], documents: [] } });
  await db.insert(topicAnswer).values({ runId, topicId: topicId!, state, ...(state === "yes" ? { pageId, quote: "Raz na miesiąc" } : { missing: "no_fact" }), model: "example/reader", promptVersion: 1 });
  return { by, siteId, runId, topicId: topicId! };
}
const about = { phrases: ["odkamienianie ekspresu", "jak odkamienić ekspres"], phrase: "odkamienianie ekspresu", demand: 390, source: { tool: "google_results", at: new Date(), rawResponseId: null } };
const tasksOf = (siteId: string) => db.select().from(task).where(eq(task.siteId, siteId)).orderBy(task.createdAt);
const codesOf = async (siteId: string) => (await tasksOf(siteId)).filter(({ goneAt }) => !goneAt).map(({ matter, reasons }) => [matter, reasons.map(({ code }) => code).sort()]);

it("[H.3] two groups of one page are one task with two reasons; the same choice twice is still one", async () => {
  const { siteId, by } = await firm();
  const improve = (phrase: string, url: string): Handed => ({ ...about, phrase, code: "phrase_group_improve", url, topicId: null });
  const first = await handTask(siteId, by, improve("naprawa ekspresu", "https://example.com/oferta"));
  expect(await handTask(siteId, by, improve("serwis ekspresu", "https://example.com/oferta"))).toEqual(first);
  expect(await handTask(siteId, by, improve("serwis ekspresu", "https://example.com/oferta"))).toEqual(first);
  const [own, ...others] = await tasksOf(siteId);
  expect(others).toEqual([]);
  expect(own).toMatchObject({ matter: "page_for_phrases", place: "/oferta", state: "open", topicId: null });
  expect(own.pageId).not.toBeNull();
  expect(own.reasons.map(({ details }) => details.phrase)).toEqual(["naprawa ekspresu", "serwis ekspresu"]);
});

it("[H.3] a scoring adds its own reason to the question that a member chose, and both stay", async () => {
  const { siteId, by, topicId } = await firm();
  const chosen: Handed = { ...about, code: "phrase_group_article", topicId };
  await handTask(siteId, by, chosen);
  const alone = guideOf({ task: (await tasksOf(siteId))[0], site: { platform: null }, facts: [] } as unknown as Parameters<typeof guideOf>[0], words);
  // Nobody read the website for a topic that comes from the phrases.
  expect(alone.why).toBe(pl.tasks.matter.answer_question.whySearched);
  expect(alone.found).toEqual(["Frazy: odkamienianie ekspresu; jak odkamienić ekspres", "Wyszukiwania w miesiącu: 390"]);
  await rescore(siteId, deps);
  const answer = async () => (await codesOf(siteId)).filter(([matter]) => matter === "answer_question");
  expect(await answer()).toEqual([["answer_question", ["phrase_group_article", "question_unanswered"]]]);
  await rescore(siteId, deps);
  expect(await answer()).toEqual([["answer_question", ["phrase_group_article", "question_unanswered"]]]);
  // Set aside as no question of a customer: every reason leaves.
  await db.update(topic).set({ scope: "off_topic" }).where(eq(topic.id, topicId));
  await rescore(siteId, deps);
  expect(await answer()).toEqual([]);
});

it("a page that answers by now ends the task; a choice opens again what was closed, with who did it", async () => {
  const { siteId, by, topicId } = await firm("yes");
  const offer: Handed = { ...about, code: "phrase_group_offer", topicId };
  await handTask(siteId, by, offer);
  const [{ id }] = await tasksOf(siteId);
  expect(await codesOf(siteId)).toEqual([["offer_page", ["phrase_group_offer"]]]);
  await rescore(siteId, deps);
  expect((await tasksOf(siteId)).find((one) => one.id === id)!.goneAt).not.toBeNull();
  await handTask(siteId, by, offer);
  expect((await tasksOf(siteId)).find((one) => one.id === id)).toMatchObject({ goneAt: null, state: "open" });
  await db.update(task).set({ state: "dismissed" }).where(eq(task.id, id));
  await handTask(siteId, by, offer);
  expect((await db.select().from(taskDecision).where(eq(taskDecision.taskId, id))).map((one) => [one.kind, one.by])).toEqual([["reopened", by], ["reopened", by]]);
});
