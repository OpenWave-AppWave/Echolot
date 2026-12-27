import { eq } from "drizzle-orm";
import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
import type { Compared, FigureMoved } from "@/lib/comparison";
import { PLATFORMS } from "@/platform/db/answer-kinds";
import { db } from "@/platform/db/client";
import { answer, answerReading, question, questionSet, run, runPlatform, site, siteChange } from "@/platform/db/schema";
import { asked, newSite } from "@/test/sites";
import { AnswerFigures, AnswersMeasured, QuestionBars } from "./overview";

const about = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
vi.mock("next-intl/server", () => ({ getTranslations: async () => createTranslator(about), getFormatter: async () => createFormatter(about) }));
// What it counts is tested beside it; here only its words are shown. By the run that is compared with.
const against = vi.hoisted(() => ({ byBase: {} as Record<string, unknown> }));
vi.mock("../analysis/compare", () => ({ compare: async (_: string, base: string) => against.byBase[base] ?? { state: "unread" } }));
beforeEach(async () => {
  against.byBase = {};
  await db.delete(site);
});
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

const fraction = (hits: number, of = 6) => ({ hits, of });
const moved = (then: number, now: number, side: FigureMoved["side"], noise: number | null = 0.06): FigureMoved => ({ metric: "answers_recommended", basis: "searched", then: fraction(then), now: fraction(now), noise, side });
const ok = (figure: FigureMoved, more: Partial<Extract<Compared, { state: "ok" }>> = {}): Compared => ({ state: "ok", pairs: { shared: 2, of: 2 }, gone: [], figures: [figure], levels: { found: figure, mentioned: figure, recommended: figure, first: figure }, questions: [], cited: [], wrong: [], domains: [], mentions: [], models: [], ...more });
/** A measurement that repeats point zero, with the same answers. */
async function repeated(given: Awaited<ReturnType<typeof zero>>, day: string) {
  const [first] = await db.select().from(run).where(eq(run.id, given.runId));
  const [{ id: runId }] = await db.insert(run).values({ siteId: given.siteId, kind: "cycle", status: "done", questionSetId: first.questionSetId, createdAt: new Date(`${day}T10:00:00Z`) }).returning();
  for (const { id, ...one } of await db.select().from(answer).where(eq(answer.runId, given.runId))) {
    const [{ id: answerId }] = await db.insert(answer).values({ ...one, runId }).returning();
    for (const { id: old, ...reading } of await db.select().from(answerReading).where(eq(answerReading.answerId, id))) if (old) await db.insert(answerReading).values({ ...reading, runId, answerId });
  }
  return runId;
}
const chips = (page: string) => page.match(/data-side="(?:better|worse)"/g)?.length ?? 0;

it("[E.8] a difference within the noise has both numbers and no chip, and point zero alone is held against nothing", async () => {
  const given = await zero([2, 1]);
  expect(html(await AnswerFigures(given))).not.toContain('data-testid="against"');
  await repeated(given, "2026-09-03");
  against.byBase[given.runId] = ok(moved(2, 3, "same"));
  const page = html(await AnswerFigures(given));
  expect(chips(page)).toBe(0);
  expect(words(await AnswerFigures(given))).toContain("No change, within the noise: it was 2 of 6, now 3 of 6 against point zero");
  // The usual spread is not known: the numbers stand without any word.
  against.byBase[given.runId] = ok(moved(2, 3, null, null));
  expect(words(await AnswerFigures(given))).toContain("2 of 6 → 3 of 6 against point zero");
  expect(words(await AnswerFigures(given))).not.toMatch(/No change|Better|Worse/);
  expect(words(await AnswersMeasured(given))).toContain(en.compared.noNoise);
});

it("[E.8] worse is said the same way as better, with its reason or that nobody knows it, and leads to the task", async () => {
  const given = await zero([2, 1]);
  await repeated(given, "2026-09-03");
  const said = async (figure: FigureMoved, more = {}) => {
    against.byBase[given.runId] = ok(figure, more);
    return html(await AnswerFigures({ ...given, taskOf: (metric) => (metric === "answers_recommended" ? "/the-task" : undefined) }));
  };
  const [better, worse] = [await said(moved(1, 5, "better")), await said(moved(5, 1, "worse"))];
  expect([chips(better), chips(worse)]).toEqual([1, 1]);
  const size = (page: string) => page.match(/data-side="(?:better|worse)"[^>]*>.*?<span[^>]*class="([^"]*)"/)![1].match(/(?:text|h|px|py)-(?:xs|sm|base|[\d.]+)(?= |$)/g);
  expect(size(worse)).toEqual(size(better));
  expect(better).not.toContain(en.compared.reasonUnknown);
  expect(better).not.toContain("/the-task");
  expect(worse).toContain(en.compared.reasonUnknown);
  expect(worse).toContain('href="/the-task"');
  // A change of the website after point zero may be the reason, and another model comes before it.
  await db.insert(siteChange).values({ siteId: given.siteId, planned: false, field: "title", before: "a", after: "b", at: new Date("2026-08-20T10:00:00Z") });
  expect(await said(moved(5, 1, "worse"))).toContain("changes on the website in that time (1)");
  expect(await said(moved(5, 1, "worse"), { models: [{ platform: "chatgpt", then: "a", now: "b" }] })).toContain("another model answers (ChatGPT)");
});

it("[E.8] says what is compared, why nothing is, and the number of the measurement before", async () => {
  const given = await zero([2, 1]);
  const previous = await repeated(given, "2026-09-03");
  const newest = await repeated(given, "2026-10-03");
  Object.assign(against.byBase, { [given.runId]: ok(moved(2, 3, "same"), { pairs: { shared: 1, of: 2 } }), [previous]: ok(moved(1, 3, "same")) });
  expect(words(await AnswerFigures(given))).toContain("The previous measurement: 1 of 6.");
  const measured = await AnswersMeasured(given);
  expect(words(measured)).toContain("1 of 2 pairs");
  expect(words(measured)).toContain("it was 6 pp");
  expect(html(measured)).toContain(`href="/sites/${given.siteId}/runs/${newest}"`);
  for (const state of ["reading_differs", "unread", "nothing_shared"] as const) {
    against.byBase[given.runId] = { state };
    expect(words(await AnswersMeasured(given))).toContain(en.compared.not[state]);
    expect(chips(html(await AnswerFigures(given)))).toBe(0);
  }
});

it("[E.8] of the questions only one that moved beyond chance has a mark", async () => {
  const given = await zero([2, 1]);
  await repeated(given, "2026-09-03");
  const of = (question: string, figure: FigureMoved) => ({ key: question, question, topicId: null, figures: [figure] });
  against.byBase[given.runId] = ok(moved(2, 3, "same"), { questions: [of("Question 1?", moved(3, 1, "worse")), of("Question 2?", moved(1, 2, "same"))] });
  const rows = [...html(await QuestionBars(given)).matchAll(/<li.*?<\/li>/g)].map(([row]) => row);
  expect(rows.find((row) => row.includes("Question 1?"))).toContain("Worse: it was 3 of 6, now 1 of 6");
  expect(rows.find((row) => row.includes("Question 2?"))).not.toMatch(/Worse|Better|No change/);
});
