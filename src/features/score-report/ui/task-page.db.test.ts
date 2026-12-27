import { eq } from "drizzle-orm";
import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
import { db } from "@/platform/db/client";
import { page, phrase, question, questionSet, run, runScore, site, task, topic, topicAnswer } from "@/platform/db/schema";
import { asked, newMember, newSite } from "@/test/sites";
import type { BriefDeps, BriefFact } from "../brief/data";
import { briefData } from "../brief/read";
import { TaskPage } from "./task-page";

const about = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
vi.mock("next-intl/server", () => ({ getTranslations: async () => createTranslator(about), getFormatter: async () => createFormatter(about), getLocale: async () => "en" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("@/platform/auth/session", () => ({ requireMember: async () => ({ user: { id: "member" } }) }));
beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

const at = new Date("2026-12-01T10:00:00Z");
const price = (id: string, value: string, more: Partial<BriefFact> = {}): BriefFact => ({ id, type: "price", subject: "Repair", value, source: "owner", reference: "a call", sourceDate: "2026-12-01", confirmedAt: at, since: at, addresses: [], ...more });
const register = (facts: BriefFact[], clashing: string[] = []): BriefDeps => ({
  registerOf: async () => ({ facts, findings: [], questions: [] }),
  contradictions: () => (clashing.length ? [{ code: "price_differs", subject: "Repair", facts: clashing.map((id) => ({ id })) }] : []),
  openDisagreements: async () => clashing.length,
});

/** A scored point zero whose pages answer a question about the price of a service in part. */
async function measured() {
  const { id: siteId } = await newSite("example.com", { services: ["Repair"], language: "en" });
  const [set] = await db.insert(questionSet).values({ siteId, version: 1 }).returning();
  const [{ topicId }] = await db.insert(question).values(await asked(siteId, set.id, 1, "How much is a repair?")).returning();
  await db.update(topic).set({ subject: "price", service: "Repair" }).where(eq(topic.id, topicId));
  await db.update(questionSet).set({ approvedAt: at, approvedBy: await newMember() }).where(eq(questionSet.id, set.id));
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "point_zero", status: "done", questionSetId: set.id }).returning();
  const stages = [1, 2, 3, 4, 5].map((stage) => ({ stage, points: 2, verdict: "partial", decided: [], missing: [], unread: [] }));
  await db.insert(runScore).values({ siteId, runId, version: 1, rulesVersion: 3, score: 60, stages, gate: [], inputs: {} });
  const [offer] = await db.insert(page).values({ siteId, address: "/offer", kind: "offer" }).returning();
  await db.insert(topicAnswer).values({ runId, topicId, state: "partly", pageId: offer.id, quote: "We repair.", missing: "no_fact", model: "example/reader", promptVersion: 1 });
  await db.insert(phrase).values([{ text: "repair price", topicId }, { text: "repair shop", service: "Repair" }, { text: "other phrase" }].map((one) => ({ ...one, siteId, country: "PL", language: "en", origin: "idea" as const })));
  const [{ id: taskId }] = await db.insert(task).values({ siteId, matter: "answer_question", place: topicId, topicId, stage: 5, strength: "medium", impact: 2, effort: "m", owner: "us", area: "content", phase: "F4", isGuess: false, reasons: [{ code: "question_unanswered", stage: 5, details: { question: "How much is a repair?", state: "partly", missing: "no_fact", demand: 320, vacant: { hits: 4, of: 6 } }, evidence: "confirmed", tool: "read_website", measuredAt: at.toISOString(), rawResponseId: null }] }).returning();
  return { siteId, taskId, runId };
}
const shown = async (siteId: string, taskId: string, more: Partial<Parameters<typeof TaskPage>[0]> = {}) =>
  renderToStaticMarkup(createElement(NextIntlClientProvider, about as unknown as Parameters<typeof NextIntlClientProvider>[0], await TaskPage({ siteId, taskId, nextStep: null, ...more })));

it("[T.4] a task about a question holds its brief, folded, with a button to copy it and no second primary button", async () => {
  const { siteId, taskId } = await measured();
  const html = await shown(siteId, taskId, { register: register([price("a", "240 zł")]), moves: "what it should move" });
  expect(html).toMatch(new RegExp(`<details class="[^"]*"><summary[^>]*><h2[^>]*>${en.tasks.brief.title}</h2>`));
  const brief = html.slice(html.indexOf('data-testid="content-brief"'));
  for (const said of [en.tasks.brief.copy, "How much is a repair?", "Improve the section of /offer", "Searches a month: 320", "4 of 6", "240 zł", "repair price. Use: price list", "repair shop. Use: lead", "whether their answers cite the page"]) expect(brief).toContain(said);
  expect(brief).not.toContain("other phrase");
  expect(brief).not.toContain("`");
  expect(brief).not.toContain(en.tasks.brief.sections);
  expect(html).toContain("what it should move");
  expect(html.match(/ bg-primary text-primary-foreground/g)).toHaveLength(1);
});

it("[R.5] a price that is disputed or not confirmed stands in the brief as a question, without its value", async () => {
  const { siteId, taskId } = await measured();
  for (const deps of [register([price("a", "240 zł"), price("b", "260 zł")], ["a", "b"]), register([price("a", "240 zł", { confirmedAt: null })])]) {
    const html = await shown(siteId, taskId, { register: deps });
    expect(html).toContain("What does each service cost");
    expect(html).toContain(en.tasks.brief.noFacts);
    expect(html).not.toMatch(/2[46]0 zł/);
  }
  // Nobody could say which facts are disputed.
  expect(await shown(siteId, taskId)).not.toContain(en.tasks.brief.title);
});

it("[U.11] a share of something bad is drawn in red, what should move is one line with its day further down, and other tasks of the kind are one press away", async () => {
  const { siteId, taskId } = await measured();
  const alone = await shown(siteId, taskId, { moves: "in one line", movesAbout: "with its day", ofRound: [taskId] });
  expect(alone).toMatch(/data-testid="conclusion">[^<]*4 of 6 answers recommending nobody<\/h2>.*?bg-destructive/);
  expect(alone).toContain(`>${en.score.now}<`);
  expect(alone.indexOf("in one line")).toBeLessThan(alone.indexOf("<details"));
  expect(alone.indexOf("with its day")).toBeGreaterThan(alone.indexOf(en.tasks.folded.about));
  expect(alone).not.toContain("task-group");
  const [one] = await db.select().from(task).where(eq(task.id, taskId));
  await db.insert(task).values(["/a", "/b"].map((place) => ({ ...one, id: undefined, place, topicId: null, reasons: [{ ...one.reasons[0], code: "phrases_low", details: { ten: 1, read: 3 } }] })));
  const [{ id: other }] = await db.select({ id: task.id }).from(task).where(eq(task.place, "/a"));
  // The list shows the task of the round apart, so the line counts the other two.
  expect(await shown(siteId, taskId, { ofRound: [taskId] })).toMatch(new RegExp(`href="/sites/${siteId}/tasks\\?kind=answer_question#tasks-list"[^>]*>The same issue: 2 `));
  // A low share of something good is why the task is there, not a fault to paint red.
  const neutral = await shown(siteId, other, { ofRound: [taskId] });
  expect(neutral).toMatch(/1 of 3 phrases in the first ten<\/h2>.*?bg-chart-5/);
  expect(neutral).not.toContain("bg-destructive");
  expect(neutral).not.toContain(`>${en.score.now}<`);
});

it("shows no brief on a closed task or on one that is not about a question", async () => {
  const { siteId, taskId } = await measured();
  const deps = { register: register([]) };
  await db.update(task).set({ topicId: null }).where(eq(task.id, taskId));
  expect(await shown(siteId, taskId, deps)).not.toContain(en.tasks.brief.title);
  await db.update(task).set({ state: "dismissed" }).where(eq(task.id, taskId));
  expect(await shown(siteId, taskId, deps)).not.toContain(en.tasks.brief.title);
});

it("[T.4] the agent brief reads the same questions, without those of tasks that are done", async () => {
  const { siteId, taskId, runId } = await measured();
  const topics = async () => (await briefData(siteId, runId, register([])))!.topics;
  expect(await topics()).toMatchObject([{ taskId, question: "How much is a repair?", subject: "price", service: "Repair", page: "/offer", missing: "no_fact", demand: 320, vacant: { hits: 4, of: 6 }, isAsked: true, phrases: [{ text: "repair price" }, { text: "repair shop" }] }]);
  await db.update(task).set({ state: "done", doneHow: "person", doneAt: new Date() }).where(eq(task.id, taskId));
  expect(await topics()).toEqual([]);
});
