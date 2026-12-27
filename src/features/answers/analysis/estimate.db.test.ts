import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { eq } from "drizzle-orm";
import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
import { db } from "@/platform/db/client";
import { answer, answerReading, appSetting, fact, modelCall, providerCall, question, questionSet, run, runStep, site } from "@/platform/db/schema";
import { CHEAP, FAKE_KEY, MODEL, startFakeModels } from "@/test/openrouter/server";
import { asked, newMember, newSite } from "@/test/sites";
import { ReadingEstimate } from "../ui/estimate";
import { estimateOf } from "./estimate";
import { PROMPT_VERSION } from "./prompt";

const about = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
vi.mock("next-intl/server", () => ({ getTranslations: async () => createTranslator(about), getFormatter: async () => createFormatter(about) }));
const models = await startFakeModels();
vi.stubEnv("OPENROUTER_TEST_URL", models.url);
vi.stubEnv("OPENROUTER_API_KEY", FAKE_KEY);
const set = async (name: string, value: string) => void (await db.insert(appSetting).values({ name, value }).onConflictDoUpdate({ target: appSetting.name, set: { value } }));
const readWith = (reading: object) => set("openrouter", JSON.stringify({ sealed: null, reading, writing: null }));
beforeEach(async () => {
  await db.delete(site);
  await db.delete(appSetting);
  await readWith(CHEAP);
});
afterAll(async () => {
  await db.delete(site);
  await db.delete(appSetting);
  await models.close();
  await db.$client.end();
});

const NAMED = "Polecam Serwis Kowalski z Krakowa.";
const OTHER = "Polecam Serwis Nowak.";
let sites = 0;
/** A site with one question about the firm and one of a buyer, and answers to them in a trial that has ended. */
async function siteWith(given: { basket: 0 | 1; text: string }[] = []) {
  const { id: siteId } = await newSite(`estimate-${++sites}.example`, { brand: "Serwis Kowalski", city: "Kraków", confirmedAt: new Date() });
  const [{ id: setId }] = await db.insert(questionSet).values({ siteId, version: 1 }).returning();
  const questions: string[] = [];
  for (const [i, basket] of (["brand", "buying"] as const).entries()) questions.push((await db.insert(question).values({ ...(await asked(siteId, setId, i + 1, `Pytanie ${i + 1}?`)), basket }).returning())[0].id);
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "trial", status: "done", questionSetId: setId }).returning();
  const [{ id: runStepId }] = await db.insert(runStep).values({ runId, position: 0, key: "read_answers", provider: "openrouter" }).returning();
  const platforms = ["chatgpt", "gemini", "claude", "perplexity", "google_ai_mode", "google_overview"] as const;
  const ids: string[] = [];
  for (const [i, { basket, text }] of given.entries()) ids.push((await db.insert(answer).values({ siteId, runId, questionId: questions[basket], platform: platforms[i % 6], repetition: Math.floor(i / 6) % 3 + 1, attempt: Math.floor(i / 18) + 1, origin: "app", state: "valid", basis: "searched", text, language: "pl", answeredAt: new Date() }).returning())[0].id);
  return { siteId, runId, runStepId, ids };
}
type Of = Awaited<ReturnType<typeof siteWith>>;
type Call = Partial<typeof modelCall.$inferInsert> & { slim?: boolean };
/** One answer that was read, by a call that took so many tokens. */
async function read({ siteId, runId, runStepId, ids }: Of, i: number, { slim = false, ...call }: Call = {}) {
  const [{ id }] = await db.insert(modelCall).values({ job: "read_answer", promptVersion: PROMPT_VERSION, modelAsked: CHEAP.id, siteId, runStepId, unit: `u${i}`, state: "done", modelReturned: CHEAP.canonical, tokensIn: slim ? 1000 : 4000, tokensOut: slim ? 1000 : 2000, cost: "0.01", settledAt: new Date(), ...call }).returning();
  await db.insert(answerReading).values({ siteId, answerId: ids[i], runId, model: call.modelAsked ?? CHEAP.id, canonical: CHEAP.canonical, promptVersion: call.promptVersion ?? PROMPT_VERSION, madeWith: slim ? "slim" : "x", slim, treatment: "not_named", modelCallId: id });
}
/** The estimate as somebody reads it. */
async function words(of: Parameters<typeof ReadingEstimate>[0]) {
  const stream = await renderToReadableStream(createElement(NextIntlClientProvider, about as unknown as Parameters<typeof NextIntlClientProvider>[0], createElement(ReadingEstimate, of)));
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<!--.*?-->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}
/** Ten answers with the firm and ten without. */
const MIXED = [...Array.from({ length: 10 }, () => ({ basket: 0 as const, text: NAMED })), ...Array.from({ length: 10 }, () => ({ basket: 1 as const, text: OTHER }))];
// 27 answers to the question about the firm on nine platforms, and 18 to that of a buyer on six.
const SLIM = (1000 * 0.1 + 1000 * 0.5) / 1e6;
const FULL = (4000 * 0.1 + 2000 * 0.5) / 1e6;

it("[U.5] without readings of this model and prompt the estimate is a first guess", async () => {
  const { siteId } = await siteWith();
  expect(await estimateOf({ siteId, kind: "point_zero" })).toBeNull();
  // A draft that is about to be approved can be counted already.
  const draft = await estimateOf({ siteId, kind: "point_zero", isDraft: true });
  expect(draft).toMatchObject({ isGuess: true, answers: 45, limit: 1 });
  expect(draft!.usd).toBeGreaterThan(0.02);
  expect(draft!.usd).toBeLessThan(0.3);
});

it("[U.5] counts slim and full readings apart, weighted by how many answers name the firm, at the prices of the list", async () => {
  const of = await siteWith(MIXED);
  for (let i = 0; i < 20; i++) await read(of, i, { slim: i >= 10 });
  const found = await estimateOf({ siteId: of.siteId, kind: "point_zero", isDraft: true });
  expect(found).toMatchObject({ isGuess: false, answers: 45 });
  expect(found!.usd).toBeCloseTo(27 * FULL + 18 * SLIM, 9);
  // What the site was read with before is what the run of the same questions costs again.
  expect((await estimateOf({ siteId: of.siteId, kind: "trial", again: of.runId }))!.answers).toBe(9 + 18);
  // Read again: what was read without the register stays, and only the answers with the firm may be read once more.
  expect(await estimateOf({ siteId: of.siteId, kind: "analysis" })).toMatchObject({ answers: 10, usd: expect.closeTo(10 * FULL, 9), isGuess: false });
});

it("[U.5] adds the questions about the whole register and the other jobs of the last measurement", async () => {
  const of = await siteWith(MIXED);
  for (let i = 0; i < 20; i++) await read(of, i, { slim: i >= 10 });
  const call = { promptVersion: PROMPT_VERSION, modelAsked: CHEAP.id, siteId: of.siteId, runStepId: of.runStepId, state: "done" as const, modelReturned: CHEAP.canonical, tokensIn: 10_000, tokensOut: 1000, settledAt: new Date() };
  await db.insert(modelCall).values([1, 2, 3, 4, 5].map((i) => ({ ...call, job: "confirm_statement", unit: `all ${i}` })));
  // Above 100,000 tokens the model is five times as dear.
  await db.insert(modelCall).values({ ...call, job: "find_answers", promptVersion: 9, unit: "topics", tokensIn: 200_000 });
  await db.insert(fact).values(Array.from({ length: 61 }, (_, i) => ({ siteId: of.siteId, type: "service" as const, value: `Usługa ${i}`, source: "owner" as const, reference: "rozmowa", sourceDate: "2026-12-01" })));
  const found = await estimateOf({ siteId: of.siteId, kind: "point_zero", isDraft: true });
  const confirm = (10_000 * 0.1 + 1000 * 0.5) / 1e6;
  expect(found!.usd).toBeCloseTo(27 * (FULL + confirm / 2) + 18 * SLIM + (200_000 * 0.5 + 1000 * 2.5) / 1e6, 9);
});

it("[U.5] calls of a model check, of another model or prompt, and rows from before the update do not count", async () => {
  const of = await siteWith(MIXED);
  // As the version before stored them: another prompt, no slim flag, no tokens of the cache.
  for (let i = 0; i < 20; i++) await read(of, i, { promptVersion: 1, tokensIn: 90_000 });
  for (let i = 0; i < 20; i++) await db.insert(modelCall).values({ job: "read_answer", promptVersion: PROMPT_VERSION, modelAsked: CHEAP.id, siteId: null, state: "done", modelReturned: CHEAP.canonical, tokensIn: 5, tokensOut: 5, settledAt: new Date() });
  const guessed = await estimateOf({ siteId: of.siteId, kind: "point_zero", isDraft: true });
  expect(guessed).toMatchObject({ isGuess: true, answers: 45 });
  await db.delete(answerReading);
  for (let i = 0; i < 20; i++) await read(of, i, { modelAsked: MODEL.id, unit: `m${i}`, tokensIn: 90_000 });
  expect(await estimateOf({ siteId: of.siteId, kind: "point_zero", isDraft: true })).toEqual(guessed);
});

it("[U.5] says before the start that it is above the limit, and no data when nobody knows the price", async () => {
  const of = await siteWith(MIXED);
  for (let i = 0; i < 20; i++) await read(of, i, { slim: i >= 10 });
  const shown = () => words({ siteId: of.siteId, kind: "point_zero", isDraft: true });
  expect(await shown()).toContain("Estimated cost of the language model: about $0.049 for 45 answers and the other work of the model. Counted from earlier readings with this model and these instructions. The run stops at the limit of $1.00.");
  await set("reading_limit", "0.04");
  expect(await shown()).toContain("That is above the limit of $0.04.");
  await readWith({ ...CHEAP, id: "example/gone" });
  expect(await shown()).toContain("Estimated cost of the language model: no data.");
});

it("[U.5] [W3.7] a cycle is estimated like any measurement, with the questions approved last, and beside it stands what audit zero cost", async () => {
  const of = await siteWith(MIXED);
  // Without a point zero there is nothing to repeat.
  expect(await estimateOf({ siteId: of.siteId, kind: "cycle" })).toBeNull();
  await db.update(run).set({ kind: "point_zero" }).where(eq(run.id, of.runId));
  const approved = { approvedAt: new Date(), approvedBy: await newMember() };
  await db.update(questionSet).set(approved).where(eq(questionSet.siteId, of.siteId));
  const [{ id: next }] = await db.insert(questionSet).values({ siteId: of.siteId, version: 2 }).returning();
  await db.insert(question).values({ ...(await asked(of.siteId, next, 1, "Kto naprawi ekspres?")), basket: "buying" });
  await db.update(questionSet).set(approved).where(eq(questionSet.id, next));
  for (let i = 0; i < 20; i++) await read(of, i, { slim: i >= 10 });
  // Six platforms three times for the buyer.
  expect(await estimateOf({ siteId: of.siteId, kind: "cycle" })).toMatchObject({ answers: 18, isGuess: false, usd: expect.closeTo(18 * SLIM, 9) });
  const text = await words({ siteId: of.siteId, kind: "cycle" });
  expect(text).toContain("for 18 answers and the other work of the model");
  expect(text).toContain("The run stops at the limit of $1.00.");
  expect(text).toContain("Cost of the last audit zero at DataForSEO: no data.");
});

it("says what the last finished audit zero of any site cost at DataForSEO, and no data before there is one", async () => {
  const of = await siteWith(MIXED);
  const shown = () => words({ siteId: of.siteId, kind: "point_zero", isDraft: true });
  expect(await shown()).toContain("Cost of the last audit zero at DataForSEO: no data.");
  const other = await siteWith();
  await db.update(run).set({ kind: "point_zero" }).where(eq(run.id, other.runId));
  const call = { siteId: other.siteId, runStepId: other.runStepId, endpoint: "example", mode: "live" as const, shared: false, state: "done" as const, readAt: new Date(), settledAt: new Date() };
  await db.insert(providerCall).values({ ...call, unit: "a", cost: "1.25" });
  expect(await shown()).toContain("The last audit zero in this app cost $1.25 at DataForSEO.");
  await db.insert(providerCall).values({ ...call, unit: "b", cost: null });
  expect(await shown()).toContain("cost at least $1.25 at DataForSEO");
  // A newer one that ended with a step missing is the last one.
  const partial = await siteWith();
  await db.update(run).set({ kind: "point_zero", status: "partial" }).where(eq(run.id, partial.runId));
  await db.insert(providerCall).values({ ...call, siteId: partial.siteId, runStepId: partial.runStepId, unit: "c", cost: "3.10" });
  expect(await shown()).toContain("The last audit zero in this app cost $3.10 at DataForSEO.");
  expect(await words({ siteId: of.siteId, kind: "analysis" })).not.toContain("audit zero");
});
