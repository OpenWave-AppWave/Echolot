import { eq } from "drizzle-orm";
import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
import type { Compared, FigureMoved } from "@/lib/comparison";
import { PLATFORMS } from "@/platform/db/answer-kinds";
import { db } from "@/platform/db/client";
import { answer, answerReading, question, questionSet, run, site, siteChange } from "@/platform/db/schema";
import { asked, newSite } from "@/test/sites";
import { AnswerFigure, AnswerNotes, AnswerRows, answersAbout, AnswerWay, WeakestQuestions } from "./overview";
import { analysisNow } from "./now";

const intl = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
vi.mock("next-intl/server", () => ({ getTranslations: async () => createTranslator(intl), getFormatter: async () => createFormatter(intl) }));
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

const html = (page: ReactNode) => renderToStaticMarkup(createElement(NextIntlClientProvider, intl as unknown as Parameters<typeof NextIntlClientProvider>[0], page));
const words = (page: ReactNode) => html(page).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
type Metric = "answers_recommended" | "answers_first" | "own_cited";
const large = async (siteId: string, name: Metric = "answers_recommended") => words(await AnswerFigure({ siteId, name }));
const table = async (siteId: string, taskOf?: (metric: string) => string | undefined) => html(await AnswerRows({ siteId, large: ["answers_recommended"], taskOf, hasPrevious: true }));
const row = async (siteId: string, name: Metric = "answers_recommended", taskOf?: (metric: string) => string | undefined) => (await table(siteId, taskOf)).match(new RegExp(`<tr[^>]*data-testid="row-${name}".*?</tr>`))?.[0] ?? "";
/** As on a wide screen, where the columns have their names above. */
const inRow = async (...of: Parameters<typeof row>) => (await row(...of)).replace(/<span class="[^"]*@xl:hidden">.*?<\/span>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const notes = async (siteId: string) => words(await AnswerNotes({ siteId }));
const bars = async (siteId: string) => [...html(await WeakestQuestions({ siteId })).matchAll(/<li.*?<\/li>/g)].map(([one]) => ({ name: one.match(/>(Question \d+\?)</)![1], said: one.match(/\d+ of \d+/)![0], width: one.match(/width:([^"]+)"/)![1], tone: one.match(/h-full (bg-[a-z0-9-]+)/)![1], href: one.match(/href="([^"]+)"/)![1] }));

/** Point zero of a site: for each buying question, how many of its three answers recommend the firm. `unread`: how many of the last answers nobody read. */
async function zero(hits: number[], { isRead = true, repetitions = 3, unread = 0, problem = null as string | null, platforms = ["chatgpt"] as (typeof PLATFORMS)[number][] } = {}) {
  const { id: siteId } = await newSite("kowalski.example", { brand: "Serwis Kowalski", city: "Kraków", confirmedAt: new Date() });
  const [set] = await db.insert(questionSet).values({ siteId, version: 1 }).returning();
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "point_zero", status: "done", questionSetId: set.id, createdAt: new Date("2026-08-03T10:00:00Z") }).returning();
  const questions: string[] = [];
  for (const [i, count] of hits.entries()) {
    const [{ id: questionId }] = await db.insert(question).values({ ...(await asked(siteId, set.id, i + 1, `Question ${i + 1}?`)), basket: "buying" }).returning();
    questions.push(questionId);
    for (const platform of platforms) for (let repetition = 1; repetition <= repetitions; repetition++) {
      const name = repetition <= count ? "Serwis Kowalski" : "Serwis Nowak";
      const [{ id: answerId }] = await db.insert(answer).values({ siteId, runId, questionId, platform, origin: "app", repetition, attempt: 1, state: "valid", basis: "searched", text: `W Krakowie polecam ${name}.`, language: "pl", answeredAt: new Date() }).returning();
      if (isRead && i * repetitions + repetition <= hits.length * repetitions - unread) await db.insert(answerReading).values({ siteId, answerId, runId, model: "example/reader", promptVersion: 1, madeWith: "one", refused: false, treatment: problem ? null : "described", quote: null, problem, recommended: problem ? [] : [{ name, quote: name }] });
    }
  }
  return { siteId, runId, questions };
}

it("[U.11] the large figure, the way and the questions are counted from the same answers as the analysis, and each leads to them", async () => {
  const { siteId, questions } = await zero([1, 3, 0]);
  const value = (await analysisNow(siteId))!.figures.find(({ name }) => name === "answers_recommended")!.searched;
  expect(value).toMatchObject({ state: "known", fraction: { hits: 4, of: 9 } });
  expect(await large(siteId)).toContain("Recommendations 4 of 9");
  const figure = html(await AnswerFigure({ siteId, name: "answers_recommended" }));
  expect(figure).toContain(`href="/sites/${siteId}/ai?figure=answers_recommended"`);
  // The sheet gives the focus back to this one.
  expect(figure).toContain('id="read-figure-answers_recommended"');
  expect(await row(siteId)).not.toContain("read-figure");
  const line = (i: number, said: string, width: string, tone: string) => ({ name: `Question ${i}?`, said, width: expect.stringContaining(width), tone, href: `/sites/${siteId}/ai#read-${questions[i - 1]}-chatgpt` });
  // From the weakest. One assistant alone denies nothing, so none is not painted as bad.
  // The third question is recommended every time, so it is none of the weak ones.
  expect(await bars(siteId)).toEqual([line(3, "0 of 3", "0", "bg-chart-5"), line(1, "1 of 3", "33.3", "bg-destructive")]);
});

it("[U.11] what left the first view stands in the table: every figure with its basis, its sheet and why it has no value", async () => {
  const { siteId } = await zero([1, 3, 0]);
  expect(await inRow(siteId)).toContain("Recommendations answers to buying questions 4 of 9 4 of 9");
  // A place needs more answers than these, and is no zero.
  const first = await inRow(siteId, "answers_first");
  expect(first).toContain("First place So far first in 4 of 9 answers.");
  expect(first).toContain("It takes 30 answers");
  expect(first).toContain("no data");
  expect(await inRow(siteId, "own_cited")).toContain("Your website as a source answers with a web search 0 of 9");
  for (const name of ["answers_first", "own_cited"] as const) expect(await row(siteId, name)).toMatch(new RegExp(`id="read-figure-${name}".*href="/sites/${siteId}/ai\\?figure=${name}"`));
  const said = await notes(siteId);
  expect(said).toContain("Answers of the assistants: point zero, Aug 3, 2026.");
  expect(said).toContain(en.overview.funnel.colour);
  expect(said).toContain(en.overview.barColour);
});

it("none of several questions and assistants is bad, and the way says that nobody names the firm", async () => {
  const { siteId } = await zero([0, 0], { platforms: ["chatgpt", "gemini"] });
  expect((await bars(siteId)).map(({ said, tone }) => [said, tone])).toEqual([["0 of 6", "bg-destructive"], ["0 of 6", "bg-destructive"]]);
  // A bar of none has a mark in the colour, so that it does not look like no data.
  expect((await bars(siteId)).map(({ width }) => width)).toEqual(["4px", "4px"]);
  expect(await large(siteId)).toContain("0 of 12");
  expect(words(await AnswerWay({ siteId }))).toContain("None of the 12 buying answers read names the firm.");
  await db.delete(site);
  // Of a measurement that was read in part, and named by an answer to a question about the firm itself, it counts only what it has read.
  const part = await zero([0, 0], { platforms: ["chatgpt", "gemini"], unread: 1 });
  const [set] = await db.select().from(questionSet).where(eq(questionSet.siteId, part.siteId));
  const [{ id: questionId }] = await db.insert(question).values({ ...(await asked(part.siteId, set.id, 3, "What is Serwis Kowalski?")), basket: "brand" }).returning();
  const [{ id: answerId }] = await db.insert(answer).values({ siteId: part.siteId, runId: part.runId, questionId, platform: "chatgpt", origin: "app", repetition: 1, attempt: 1, state: "valid", basis: "searched", text: "Serwis Kowalski naprawia ekspresy.", language: "pl", answeredAt: new Date() }).returning();
  await db.insert(answerReading).values({ siteId: part.siteId, answerId, runId: part.runId, model: "example/reader", promptVersion: 1, madeWith: "one", refused: false, treatment: "described", quote: null, problem: null, recommended: [] });
  expect(words(await AnswerWay({ siteId: part.siteId }))).toContain("None of the 10 buying answers read names the firm.");
  await db.delete(site);
  // One assistant: no way is drawn with a step of none.
  const { siteId: narrow } = await zero([0, 0]);
  expect(words(await AnswerWay({ siteId: narrow }))).toContain(en.overview.funnel.few);
  // Nor is it said in the largest type; the table still counts it.
  expect(await large(narrow)).toContain("— too few answers");
  expect(await inRow(narrow)).toContain("0 of 6");
  expect(await bars(narrow)).toEqual([]);
});

it("shows the 5 weakest questions, and leads to all of them", async () => {
  const { siteId } = await zero([3, ...Array<number>(12).fill(1)]);
  const rows = await bars(siteId);
  expect(rows.map(({ name }) => name)).toEqual([2, 3, 4, 5, 6].map((i) => `Question ${i}?`));
  const page = html(await WeakestQuestions({ siteId }));
  expect(page).toContain("All (13)");
  expect(page).toContain(`href="/sites/${siteId}/ai#questions-table"`);
});

it("says so when no question is weak", async () => {
  const { siteId } = await zero([2, 3]);
  expect(words(await WeakestQuestions({ siteId }))).toContain(en.overview.noWeak);
  expect(await bars(siteId)).toEqual([]);
});

it("leads to the page of the table that has the question", async () => {
  // 26 questions, the last one the weakest: the table gives it a second page.
  const { siteId, questions } = await zero([...Array<number>(25).fill(1), 0]);
  const hrefs = (await bars(siteId)).map(({ href }) => href);
  expect(hrefs[0]).toBe(`/sites/${siteId}/ai?page=2#read-${questions[25]}-chatgpt`);
  expect(hrefs[1]).toBe(`/sites/${siteId}/ai#read-${questions[0]}-chatgpt`);
});

it("answers that nobody read, or too few of them, are no figure and say why", async () => {
  const { siteId } = await zero([1], { isRead: false });
  expect(await large(siteId)).toMatch(/— answers not read yet/);
  expect((await table(siteId)).match(/answers not read yet/g)).toHaveLength(3);
  expect(await table(siteId)).not.toMatch(/\d of \d/);
  // The page of the answers has no sheet to open yet.
  expect(await table(siteId) + html(await AnswerFigure({ siteId, name: "answers_recommended" }))).not.toContain("href");
  expect(await bars(siteId)).toEqual([]);
  // Its place says what it waits for.
  expect(words(await AnswerWay({ siteId }))).toContain(en.overview.funnel.unread);
  await db.delete(site);
  const few = await zero([1], { repetitions: 2 });
  expect(await large(few.siteId)).toContain("— too few answers");
  expect(await bars(few.siteId)).toEqual([]);
  expect(words(await AnswerWay({ siteId: few.siteId }))).toContain(en.overview.funnel.few);
});

const nothing = async (siteId: string) => {
  expect(await large(siteId)).toBe("");
  expect(await table(siteId)).toBe("");
  expect(await notes(siteId)).toBe("");
  expect(html(await AnswerWay({ siteId }))).toBe("");
  expect(await bars(siteId)).toEqual([]);
  expect((await answersAbout(siteId, "answers_recommended")).at).toBeNull();
};
it("says nothing before the first measurement and while one still works", async () => {
  await nothing((await newSite("example.com", { confirmedAt: new Date() })).id);
  const { siteId, runId } = await zero([1]);
  for (const status of ["queued", "running", "waiting"] as const) {
    await db.update(run).set({ status }).where(eq(run.id, runId));
    await nothing(siteId);
  }
});

it("nothing is shown while a model still reads, and a part that was read says how much it is", async () => {
  const { siteId } = await zero([2, 1, 3], { unread: 3 });
  expect(await large(siteId)).toContain("3 of 6");
  expect(await inRow(siteId)).toContain("answers to buying questions, 6 of 9 read");
  // Whether the website is cited shows without a reading.
  expect(await inRow(siteId, "own_cited")).toContain("answers with a web search 0 of 9");
  const [{ id: reader }] = await db.insert(run).values({ siteId, kind: "analysis", status: "running" }).returning();
  await nothing(siteId);
  await db.update(run).set({ status: "done" }).where(eq(run.id, reader));
  expect(await large(siteId)).toContain("3 of 6");
});

it("answers that a model could not read say so, and not that they wait to be read", async () => {
  const { siteId } = await zero([1], { problem: "invalid_answer" });
  expect(await large(siteId)).toContain("— the answers could not be read");
  expect((await table(siteId)).match(/the answers could not be read/g)).toHaveLength(3);
  expect(await table(siteId)).not.toContain("not read yet");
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
const chips = (page: string) => page.match(/bg-(?:success|destructive)-bg/g)?.length ?? 0;
const drawn = async (siteId: string) => html(await AnswerFigure({ siteId, name: "answers_recommended" }));
const about = (siteId: string) => answersAbout(siteId, "answers_recommended");

it("[E.8] a difference within the noise is no change with both numbers beside it, and point zero alone is held against nothing", async () => {
  const given = await zero([2, 1]);
  const { siteId } = given;
  expect(await large(siteId)).toMatch(/Recommendations 3 of 6 $/);
  expect(await about(siteId)).toMatchObject({ isZero: true, isHeld: false, worse: null });
  await repeated(given, "2026-09-03");
  against.byBase[given.runId] = ok(moved(2, 3, "same"));
  expect(chips(await drawn(siteId))).toBe(0);
  expect(await large(siteId)).toContain("3 of 6 No change");
  expect(await about(siteId)).toMatchObject({ isZero: false, isHeld: true, worse: null });
  expect(await inRow(siteId)).toContain("No change, within the noise: it was 2 of 6, now 3 of 6 against point zero");
  // The usual spread is not known: that is no word, and never "no change".
  against.byBase[given.runId] = ok(moved(2, 3, null, null));
  expect(await large(siteId)).toContain("3 of 6 Not compared");
  expect((await about(siteId)).isHeld).toBe(false);
  expect(await inRow(siteId)).toContain("2 of 6 → 3 of 6 against point zero");
  expect(await large(siteId) + (await inRow(siteId))).not.toMatch(/No change|Better|Worse/);
  expect(await notes(siteId)).toContain(en.compared.noNoise);
});

it("[E.8] worse is said the same way as better, with its numbers, its reason or that nobody knows it, and leads to the task", async () => {
  const given = await zero([2, 1]);
  const { siteId } = given;
  await repeated(given, "2026-09-03");
  const taskOf = (metric: string) => (metric === "answers_recommended" ? "/the-task" : undefined);
  const size = (page: string) => page.match(/class="([^"]*bg-(?:success|destructive)-bg[^"]*)"/)![1].match(/(?:text|h|px|py)-(?:xs|sm|base|[\d.]+)(?= |$)/g);
  against.byBase[given.runId] = ok(moved(1, 5, "better"));
  const better = await drawn(siteId);
  expect((await about(siteId)).worse).toBeNull();
  expect(await row(siteId, "answers_recommended", taskOf)).not.toMatch(/the-task|do not know/);
  against.byBase[given.runId] = ok(moved(5, 1, "worse"));
  const worse = await drawn(siteId);
  expect([chips(better), chips(worse)]).toEqual([1, 1]);
  expect(size(worse)).toEqual(size(better));
  // The numbers are those that were compared, which may differ from the large one.
  expect((await about(siteId)).worse).toEqual({ name: "Recommendations", then: fraction(5), now: fraction(1), isPrevious: false, reason: en.compared.reasonUnknown });
  const said = await row(siteId, "answers_recommended", taskOf);
  expect(said).toContain(en.compared.reasonUnknown);
  expect(said).toContain('href="/the-task"');
  // A change of the website after point zero may be the reason, and another model comes before it.
  await db.insert(siteChange).values({ siteId, planned: false, field: "title", before: "a", after: "b", at: new Date("2026-08-20T10:00:00Z") });
  expect((await about(siteId)).worse?.reason).toContain("A likely reason: 1 change on the website in that time.");
  against.byBase[given.runId] = ok(moved(5, 1, "worse"), { models: [{ platform: "chatgpt", then: "a", now: "b" }] });
  expect((await about(siteId)).worse?.reason).toContain("another model answers (ChatGPT)");
});

it("[E.8] says what is compared, why nothing is, and the number of the measurement before", async () => {
  const given = await zero([2, 1]);
  const { siteId } = given;
  const previous = await repeated(given, "2026-09-03");
  const newest = await repeated(given, "2026-10-03");
  Object.assign(against.byBase, { [given.runId]: ok(moved(2, 3, "same"), { pairs: { shared: 1, of: 2 } }), [previous]: ok(moved(1, 3, "same")) });
  expect(await inRow(siteId)).toContain("it was 1 of 6, now 3 of 6 against the previous measurement");
  const said = await notes(siteId);
  expect(said).toContain("1 of 2 pairs");
  expect(said).toContain("it was 6 pp");
  expect(html(await AnswerNotes({ siteId }))).toContain(`href="/sites/${siteId}/runs/${newest}"`);
  // Worse than the measurement before is said too when point zero was no better.
  against.byBase[previous] = ok(moved(5, 3, "worse"));
  expect((await about(siteId)).worse).toMatchObject({ then: fraction(5), now: fraction(3), isPrevious: true });
  for (const state of ["reading_differs", "unread", "nothing_shared"] as const) {
    against.byBase[given.runId] = { state };
    expect(await notes(siteId)).toContain(en.compared.not[state]);
    expect(chips(await drawn(siteId))).toBe(0);
    expect(await large(siteId)).toContain("Not compared");
  }
});
