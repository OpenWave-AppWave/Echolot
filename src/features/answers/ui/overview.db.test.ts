import { eq } from "drizzle-orm";
import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
import { PLATFORMS } from "@/platform/db/answer-kinds";
import { db } from "@/platform/db/client";
import { answer, answerReading, question, questionSet, run, runPlatform, site } from "@/platform/db/schema";
import { asked, newSite } from "@/test/sites";
import { AnswerFigures, AnswersMeasured, QuestionBars } from "./overview";

const about = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
vi.mock("next-intl/server", () => ({ getTranslations: async () => createTranslator(about), getFormatter: async () => createFormatter(about) }));
beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

const html = (page: ReactNode) => renderToStaticMarkup(createElement(NextIntlClientProvider, about as unknown as Parameters<typeof NextIntlClientProvider>[0], page));
const words = (page: ReactNode) => html(page).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const figures = async (siteId: string) => words(await AnswerFigures({ siteId }));
const bars = async (siteId: string) => [...html(await QuestionBars({ siteId })).matchAll(/<li.*?<\/li>/g)].map(([row]) => ({ name: row.match(/Question \d+\?/)![0], said: row.match(/\d+ of \d+/)![0], width: row.match(/width:([\d.]+%)/)![1], href: row.match(/href="([^"]+)"/)![1] }));

/** Point zero of a site: for each buying question, how many of its three answers recommend the firm. `unread`: how many of the last answers nobody read. */
async function zero(hits: number[], { isRead = true, repetitions = 3, unread = 0, problem = null as string | null } = {}) {
  const { id: siteId } = await newSite("kowalski.example", { brand: "Serwis Kowalski", city: "Kraków", confirmedAt: new Date() });
  const [set] = await db.insert(questionSet).values({ siteId, version: 1 }).returning();
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "point_zero", status: "done", questionSetId: set.id, createdAt: new Date("2026-08-03T10:00:00Z") }).returning();
  const questions: string[] = [];
  for (const [i, count] of hits.entries()) {
    const [{ id: questionId }] = await db.insert(question).values({ ...(await asked(siteId, set.id, i + 1, `Question ${i + 1}?`)), basket: "buying" }).returning();
    questions.push(questionId);
    for (let repetition = 1; repetition <= repetitions; repetition++) {
      const name = repetition <= count ? "Serwis Kowalski" : "Serwis Nowak";
      const [{ id: answerId }] = await db.insert(answer).values({ siteId, runId, questionId, platform: "chatgpt", origin: "app", repetition, attempt: 1, state: "valid", basis: "searched", text: `W Krakowie polecam ${name}.`, language: "pl", answeredAt: new Date() }).returning();
      if (isRead && i * repetitions + repetition <= hits.length * repetitions - unread) await db.insert(answerReading).values({ siteId, answerId, runId, model: "example/reader", promptVersion: 1, madeWith: "one", refused: false, treatment: problem ? null : "described", quote: null, problem, recommended: problem ? [] : [{ name, quote: name }] });
    }
  }
  return { siteId, runId, questions };
}

it("[U.11] the bars of the questions add up to the figure of recommendations, and each leads to its question", async () => {
  const { siteId, questions } = await zero([1, 3, 0]);
  const text = await figures(siteId);
  expect(text).toContain("Recommendations 4 of 9 answers to buying questions How it is counted");
  // A place needs more answers than these, and is no zero.
  expect(text).toMatch(/First place — \d+ of \d+, too few answers to give a place/);
  // The day is said once for all of them, with what is missing.
  const measured = words(await AnswersMeasured({ siteId }));
  expect(measured).toContain("Answers of the assistants: point zero, Aug 3, 2026.");
  expect(text).toContain("Your website as a source 0 of 9 answers with a web search");
  expect(html(await AnswerFigures({ siteId }))).toContain(`href="/sites/${siteId}/ai?figure=answers_recommended"`);
  const row = (i: number, said: string, width: string) => ({ name: `Question ${i}?`, said, width: expect.stringContaining(width), href: `/sites/${siteId}/ai#read-${questions[i - 1]}-chatgpt` });
  expect(await bars(siteId)).toEqual([row(2, "3 of 3", "100%"), row(1, "1 of 3", "33.3"), row(3, "0 of 3", "0%")]);
});

it("shows the 12 weakest questions of more, and leads to all of them", async () => {
  const { siteId } = await zero([3, ...Array<number>(12).fill(1)]);
  const rows = await bars(siteId);
  expect(rows).toHaveLength(12);
  expect(rows.map(({ name }) => name)).not.toContain("Question 1?");
  expect(words(await QuestionBars({ siteId }))).toContain("All questions: 13");
  expect(words(await QuestionBars({ siteId }))).toContain("Answers that recommend the firm, the weakest: 12");
});

it("leads to the page of the table that has the question", async () => {
  // 26 questions, the last one the weakest: the table gives it a second page.
  const { siteId, questions } = await zero([...Array<number>(25).fill(1), 0]);
  const hrefs = (await bars(siteId)).map(({ href }) => href);
  expect(hrefs.at(-1)).toBe(`/sites/${siteId}/ai?page=2#read-${questions[25]}-chatgpt`);
  expect(hrefs.at(-2)).toBe(`/sites/${siteId}/ai#read-${questions[24]}-chatgpt`);
});

it("no recommendation at all is zero of what was asked, with bars that are not filled", async () => {
  const { siteId } = await zero([0, 0]);
  expect(await figures(siteId)).toContain("Recommendations 0 of 6");
  expect((await bars(siteId)).map(({ said, width }) => [said, width])).toEqual([["0 of 3", "0%"], ["0 of 3", "0%"]]);
});

it("only one platform answered: a figure is out of what answered, and the rest is said to be missing", async () => {
  const { siteId, runId, questions } = await zero([2, 1]);
  await db.insert(runPlatform).values(PLATFORMS.map((platform) => ({ runId, platform, language: "pl", state: platform === "chatgpt" || platform === "gemini" ? ("ready" as const) : ("not_asked" as const), reason: platform === "chatgpt" || platform === "gemini" ? null : "no_model" })));
  await db.insert(answer).values(questions.flatMap((questionId) => [1, 2, 3].map((repetition) => ({ siteId, runId, questionId, platform: "gemini" as const, origin: "app" as const, repetition, attempt: 1, state: "error" as const, reason: "timeout", language: "pl", answeredAt: new Date() }))));
  expect(await figures(siteId)).toContain("Recommendations 3 of 6 answers to buying questions How");
  expect(words(await AnswersMeasured({ siteId }))).toContain("Missing: 6.");
});

it("answers that nobody read, or too few of them, are no figure and say why", async () => {
  const unread = await zero([1], { isRead: false });
  const text = await figures(unread.siteId);
  expect(text.match(/— answers not read yet/g)).toHaveLength(3);
  expect(text).not.toMatch(/\d of \d/);
  // The page of the answers has no sheet to open yet.
  expect(html(await AnswerFigures({ siteId: unread.siteId }))).not.toContain("href");
  expect(await bars(unread.siteId)).toEqual([]);
  await db.delete(site);
  const few = await zero([1], { repetitions: 2 });
  expect(await figures(few.siteId)).toContain("Recommendations — too few answers");
  expect(await bars(few.siteId)).toEqual([]);
});

it("says nothing before the first measurement and while one still works", async () => {
  const { id } = await newSite("example.com", { confirmedAt: new Date() });
  expect(await figures(id)).toBe("");
  const { siteId, runId } = await zero([1]);
  for (const status of ["queued", "running", "waiting"] as const) {
    await db.update(run).set({ status }).where(eq(run.id, runId));
    expect(await figures(siteId)).toBe("");
    expect(await bars(siteId)).toEqual([]);
  }
});

it("nothing is shown while a model still reads, and a part that was read says how much it is", async () => {
  const { siteId } = await zero([2, 1, 3], { unread: 3 });
  const text = await figures(siteId);
  expect(text).toContain("Recommendations 3 of 6 answers to buying questions, 6 of 9 read");
  // Whether the website is cited shows without a reading.
  expect(text).toContain("0 of 9 answers with a web search How");
  expect(words(await QuestionBars({ siteId }))).toContain("Answers that recommend the firm, 6 of 9 read");
  const [{ id: reader }] = await db.insert(run).values({ siteId, kind: "analysis", status: "running" }).returning();
  expect(await figures(siteId)).toBe("");
  expect(words(await AnswersMeasured({ siteId }))).toBe("");
  expect(await bars(siteId)).toEqual([]);
  await db.update(run).set({ status: "done" }).where(eq(run.id, reader));
  expect(await figures(siteId)).toContain("3 of 6");
});

it("answers that a model could not read say so, and not that they wait to be read", async () => {
  const { siteId } = await zero([1], { problem: "invalid_answer" });
  const text = await figures(siteId);
  expect(text.match(/— the answers could not be read/g)).toHaveLength(3);
  expect(text).not.toContain("not read yet");
});
