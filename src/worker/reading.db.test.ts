import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { knownIn } from "@/features/sites/server";
import type { AnswerBasis, Platform } from "@/platform/db/answer-kinds";
import { db } from "@/platform/db/client";
import { answer, answerReading, answerSource, answerStatement, appSetting, fact, firm, mentionData, modelCall, page, pageReading, providerError, question, questionSet, run, type RunKind, runResult, runStep, site, sourceDomain } from "@/platform/db/schema";
import { executeRun } from "@/platform/runs/execute-run";
import { FAKE_LOGIN, startFake } from "@/test/dataforseo/server";
import { FAKE_KEY, MODEL, SMALL, startFakeModels } from "@/test/openrouter/server";
import { asked, newMember, newSite } from "@/test/sites";
import { siteAt } from "@/test/websites/websites";
import { RUNS } from "./runs";

const data = await startFake();
const model = await startFakeModels();
vi.stubEnv("DATAFORSEO_TEST_URL", data.url);
vi.stubEnv("WEBSITES_TEST_URL", data.url);
vi.stubEnv("OPENROUTER_TEST_URL", model.url);
vi.stubEnv("DATAFORSEO_LOGIN", FAKE_LOGIN.login);
vi.stubEnv("DATAFORSEO_PASSWORD", FAKE_LOGIN.password);
vi.stubEnv("OPENROUTER_API_KEY", FAKE_KEY);
const readWith = async (reading: typeof MODEL | null) => {
  const value = JSON.stringify({ sealed: null, reading, writing: null });
  await db.insert(appSetting).values({ name: "openrouter", value }).onConflictDoUpdate({ target: appSetting.name, set: { value } });
};
const cennik = siteAt("kowalski.example")!.pages["/cennik"];
const lines = [...cennik.lines];
beforeEach(async () => {
  data.control({ reset: true });
  model.control({ reset: true });
  cennik.lines = [...lines];
  await db.delete(providerError);
  await db.delete(site);
  await db.delete(sourceDomain);
  await readWith(MODEL);
});
afterAll(async () => {
  await Promise.all([data.close(), model.close()]);
  await db.$client.end();
});

type Given = { platform?: Platform; repetition?: number; basket?: 0 | 1; basis?: AnswerBasis; text: string; sources?: { url: string; title?: string; cited?: boolean }[] };
/** A recognised site with a run whose answers are given word for word. */
async function answered(given: Given[], { kind = "trial" as RunKind, rivals = ["Serwis Nowak"] } = {}) {
  const memberId = await newMember();
  const { id: siteId } = await newSite("kowalski.example", { brand: "Serwis Kowalski", city: "Kraków", services: ["Naprawa ekspresu", "Przegląd ekspresu"], confirmedAt: new Date(), confirmedBy: memberId });
  const [recognition] = await db.insert(run).values({ siteId, kind: "recognition", status: "done" }).returning();
  const [prices] = await db.insert(page).values({ siteId, address: "/cennik", kind: "pricing", studied: true }).returning();
  const [read] = await db.insert(pageReading).values({ siteId, runId: recognition.id, pageId: prices.id, address: "/cennik", how: "plain", words: 60, at: new Date() }).returning();
  const [price] = await db.insert(fact).values({ siteId, type: "price", subject: "Naprawa ekspresu", value: "od 250 zł brutto", quote: "Naprawa ekspresu od 250 zł brutto.", source: "site", pageId: prices.id, pageReadingId: read.id }).returning();
  if (rivals.length) await db.insert(firm).values(rivals.map((name) => ({ siteId, name, host: `${name.toLowerCase().replace(" ", "-")}.example`, reason: "seen" })));
  const [set] = await db.insert(questionSet).values({ siteId, version: 1 }).returning();
  const questions: (typeof question.$inferSelect)[] = [];
  for (const [i, basket] of (["brand", "buying"] as const).entries()) questions.push((await db.insert(question).values({ ...(await asked(siteId, set.id, i + 1, `Pytanie numer ${i + 1}?`)), basket }).returning())[0]);
  await db.update(questionSet).set({ approvedAt: new Date(), approvedBy: memberId }).where(eq(questionSet.id, set.id));
  const measure = async (these: Given[]) => {
    const [{ id: runId }] = await db.insert(run).values({ siteId, kind, status: "done", questionSetId: set.id }).returning();
    const ids: string[] = [];
    for (const { platform = "chatgpt", repetition = 1, basket = 1, basis = "searched", text, sources = [] } of these) {
      const [{ id }] = await db.insert(answer).values({ siteId, runId, questionId: questions[basket].id, platform, origin: "app", repetition, attempt: 1, state: "valid", basis, text, language: "pl", answeredAt: new Date() }).returning();
      if (sources.length) await db.insert(answerSource).values(sources.map(({ url, title = null, cited = true }, i) => ({ answerId: id, position: i + 1, url, host: new URL(url).host.replace("www.", ""), title, cited })));
      ids.push(id);
    }
    return { runId, ids };
  };
  return { siteId, memberId, priceId: price.id, pageId: prices.id, measure, ...(await measure(given)) };
}
const look = (runId: string) => executeRun(runId, RUNS, new AbortController().signal, { tries: 2, firstPauseMs: 1 });
async function analysed(siteId: string) {
  const [{ id }] = await db.insert(run).values({ siteId, kind: "analysis" }).returning();
  await look(id);
  return id;
}
const stepsOf = async (runId: string) => Object.fromEntries((await db.select().from(runStep).where(eq(runStep.runId, runId)).orderBy(asc(runStep.position))).map(({ key, status, errorCode, done, total }) => [key, errorCode ? `${status} ${errorCode}` : `${status} ${done}/${total}`]));
const readingOf = async (answerId: string) => (await db.select().from(answerReading).where(eq(answerReading.answerId, answerId)).orderBy(asc(answerReading.readAt)));
const statementsOf = async (answerId: string) => db.select({ value: answerStatement.value, verdict: answerStatement.verdict, unchecked: answerStatement.unchecked, factId: answerStatement.factId }).from(answerStatement).innerJoin(answerReading, eq(answerReading.id, answerStatement.readingId)).where(eq(answerReading.answerId, answerId)).orderBy(asc(answerReading.readAt), asc(answerStatement.position));

const RIGHT = "W Krakowie polecam Serwis Kowalski. Naprawa ekspresu kosztuje tam 250 zł.";

it("[E.3] point zero does everything a trial does, its score among it", () => {
  expect(RUNS.point_zero).toEqual(RUNS.trial);
  expect(RUNS.point_zero!.at(-1)!.key).toBe("score_run");
});

it("[R.7] [X.1] [L.2] an answer is read once by one model and prompt, against the website as it is now", async () => {
  const { siteId, priceId, ids: [right, old, market] } = await answered([{ text: RIGHT }, { platform: "gemini", text: "Serwis Kowalski w Krakowie: naprawa ekspresu 199 zł." }, { platform: "claude", text: "Naprawa ekspresu kosztuje na rynku średnio 300 zł." }]);
  const runId = await analysed(siteId);
  expect(await stepsOf(runId)).toMatchObject({ reread_site: "done 2/2", read_answers: "done 3/3", type_sources: "done all_typed" });
  expect(await readingOf(right)).toMatchObject([{ runId, model: MODEL.id, promptVersion: 1, problem: null, treatment: "described", recommended: [{ name: "Serwis Kowalski" }], modelCallId: expect.any(String) }]);
  expect(await statementsOf(right)).toEqual([{ value: "250 zł", verdict: "correct", unchecked: null, factId: priceId }]);
  expect(await statementsOf(old)).toEqual([{ value: "199 zł", verdict: "stale", unchecked: null, factId: priceId }]);
  expect(await statementsOf(market)).toEqual([{ value: "300 zł", verdict: null, unchecked: "not_ours", factId: null }]);
  // Nothing changed, so nothing is asked for again.
  const before = await db.$count(modelCall);
  await analysed(siteId);
  expect(await db.$count(modelCall)).toBe(before);
  expect(await readingOf(right)).toHaveLength(1);
});

it("[R.7] a price that left the website judges no answer, and neither does a page that did not open", async () => {
  const { siteId, pageId, ids: [id] } = await answered([{ text: RIGHT }]);
  cennik.lines = lines.map((line) => line.replace("250 zł", "300 zł"));
  const runId = await analysed(siteId);
  expect(await statementsOf(id)).toMatchObject([{ verdict: null, unchecked: "page_changed" }]);
  expect((await db.select().from(pageReading).where(and(eq(pageReading.runId, runId), eq(pageReading.pageId, pageId)))).map(({ how }) => how).sort()).toEqual(["html", "plain"]);
});

it("[L.2] another model reads only the answers of the newest run again and the old reading stays, and so does a change on the website: older answers wait for a yes", async () => {
  const { siteId, measure, ids: [first] } = await answered([{ text: RIGHT }]);
  await analysed(siteId);
  const { ids: [second] } = await measure([{ text: RIGHT }]);
  await analysed(siteId);
  expect([(await readingOf(first)).length, (await readingOf(second)).length]).toEqual([1, 1]);
  await db.update(site).set({ brandVariants: ["Kowalscy z Krakowa"] }).where(eq(site.id, siteId));
  await analysed(siteId);
  expect([(await readingOf(first)).length, (await readingOf(second)).length]).toEqual([1, 2]);
  await readWith(SMALL);
  await analysed(siteId);
  expect((await readingOf(first)).map((one) => one.model)).toEqual([MODEL.id]);
  expect((await readingOf(second)).map((one) => one.model)).toEqual([MODEL.id, MODEL.id, SMALL.id]);
});

it("[L.2] a new prompt or an answer that was never read brings no older answer into a run; what the run had read before an update stays in its count", async () => {
  const { siteId, measure, ids: [first, never] } = await answered([{ text: RIGHT }, { platform: "gemini", text: RIGHT }]);
  const older = { siteId, answerId: first, model: MODEL.id, madeWith: "x", treatment: "described" as const };
  const { runId: measured, ids: [second] } = await measure([{ text: RIGHT }]);
  await db.insert(answerReading).values({ ...older, runId: measured, promptVersion: 99 });
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "analysis" }).returning();
  await look(runId);
  expect(await stepsOf(runId)).toMatchObject({ read_answers: "done 1/1" });
  expect([(await readingOf(first)).length, (await readingOf(never)).length, (await readingOf(second)).length]).toEqual([1, 0, 1]);

  // The version before took both older answers in, and read one of them before it was replaced.
  await readWith(SMALL);
  const [{ id: cut }] = await db.insert(run).values({ siteId, kind: "analysis" }).returning();
  const [step] = await db.insert(runStep).values(RUNS.analysis!.map(({ key, provider }, position) => ({ runId: cut, position, key, provider, ...(key === "read_answers" && { done: 1, total: 3, startedAt: new Date() }) }))).returning().then((steps) => steps.filter(({ key }) => key === "read_answers"));
  await db.insert(answerReading).values({ ...older, runId: cut, model: SMALL.id, promptVersion: 1 });
  await db.insert(runResult).values({ runStepId: step.id, unit: first });
  await look(cut);
  expect(await stepsOf(cut)).toMatchObject({ read_answers: "done 2/2" });
  expect(await readingOf(never)).toHaveLength(0);
});

it("[L.2] a model that was changed in the middle of a run ends the step, so that one run is never read by two", async () => {
  const { siteId } = await answered([{ text: RIGHT }, { platform: "gemini", text: RIGHT }]);
  const runId = await analysed(siteId);
  await db.delete(answerReading).where(eq(answerReading.runId, runId)).returning();
  const [kept] = await db.select().from(answer).where(eq(answer.siteId, siteId)).limit(1);
  await db.insert(answerReading).values({ siteId, answerId: kept.id, runId, model: "example/older", promptVersion: 1, madeWith: "x", treatment: "not_named" });
  await db.update(run).set({ status: "queued" }).where(eq(run.id, runId));
  await db.execute(`delete from run_result where run_step_id in (select id from run_step where run_id = '${runId}' and key = 'read_answers')`);
  await db.update(runStep).set({ status: "queued", done: 0 }).where(and(eq(runStep.runId, runId), eq(runStep.key, "read_answers")));
  await look(runId);
  expect(await stepsOf(runId)).toMatchObject({ read_answers: "failed reading_model_changed" });
});

it("[O.3] an answer the model could not read is a row with the reason, never one without the firm, and is tried again the next time", async () => {
  const { siteId, ids: [id] } = await answered([{ text: RIGHT }]);
  model.control({ always: { content: "nonsense" } });
  const runId = await analysed(siteId);
  expect((await stepsOf(runId)).read_answers).toBe("failed incomplete");
  expect(await readingOf(id)).toMatchObject([{ treatment: null, problem: expect.any(String) }]);
  model.control({ reset: true });
  await analysed(siteId);
  expect((await readingOf(id)).map(({ problem }) => problem === null)).toEqual([false, true]);
});

it("without a model the run waits and says so, and everything else is done", async () => {
  await readWith(null);
  const { siteId } = await answered([{ text: RIGHT }]);
  const runId = await analysed(siteId);
  expect((await db.select().from(run).where(eq(run.id, runId)))[0].status).toBe("waiting");
  expect(await stepsOf(runId)).toMatchObject({ reread_site: "done 2/2" });
  expect(await db.$count(answerReading)).toBe(0);
});

it("[W5d] a cited domain gets its type once: by rule, by the model for one nobody knows, and not for our own website", async () => {
  const sources = [{ url: "https://poradnik.example/serwis", title: "Jak wybrać serwis" }, { url: "https://www.oferteo.pl/serwis" }, { url: "https://dziwny.example/" }, { url: "https://kowalski.example/cennik" }, { url: "https://tylko-znaleziony.example/", cited: false }];
  const { siteId } = await answered([{ text: RIGHT, sources }]);
  const runId = await analysed(siteId);
  expect((await stepsOf(runId)).type_sources).toBe("done 3/3");
  expect((await db.select().from(sourceDomain).orderBy(asc(sourceDomain.host))).map(({ host, type, typedBy }) => [host, type, typedBy])).toEqual([["dziwny.example", null, "model"], ["oferteo.pl", "directory", "rule"], ["poradnik.example", "guide", "model"]]);
  await analysed(siteId);
  expect(model.asked.filter((one) => one.response_format.json_schema.name === "classify_source")).toHaveLength(2);
});

it("[F2.4] [F9.2] the mention database is asked about words, for each of its two platforms alone; what it does not know has no number", async () => {
  const { siteId } = await answered([{ text: RIGHT }]);
  const runId = await analysed(siteId);
  expect((await stepsOf(runId)).read_mentions).toBe("done 7/7");
  const parts = Object.fromEntries((await db.select().from(mentionData).where(eq(mentionData.runId, runId))).map(({ part, value }) => [part, value]));
  expect(Object.keys(parts).sort()).toEqual(["compared chat_gpt", "compared google", "named chat_gpt", "named google", "search_results chat_gpt", "sources chat_gpt", "sources google"]);
  // The fake database knows Poland for Google only.
  expect(parts["named google"]).toMatchObject({ state: "found", about: "Serwis Kowalski", country: "PL", rows: [{ mentions: 1 }] });
  expect(parts["compared google"]).toMatchObject({ rows: [{ key: "Serwis Kowalski", mentions: 3 }] });
  expect(parts["named chat_gpt"]).toMatchObject({ state: "not_supported" });
});

it("[O.5] [F2.4] a name that is an ordinary word or that others share is not counted in the mention database", async () => {
  const { siteId } = await answered([{ text: RIGHT }], { rivals: [] });
  await db.update(site).set({ brand: "Zenit" }).where(eq(site.id, siteId));
  const runId = await analysed(siteId);
  expect((await db.select().from(mentionData).where(eq(mentionData.runId, runId))).map(({ part }) => part).sort()).toEqual(["search_results chat_gpt", "sources chat_gpt", "sources google"]);
});

it("[R.7] a trial that starts meanwhile does not change what is read, and the register of an old answer is the one of its time", async () => {
  const { siteId, measure, runId: measured, ids: [first], priceId } = await answered([{ text: RIGHT }]);
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "analysis" }).returning();
  const { ids: [later] } = await measure([{ text: RIGHT }]);
  await look(runId);
  expect(await statementsOf(first)).toMatchObject([{ verdict: "correct", factId: priceId }]);
  expect(await readingOf(later)).toHaveLength(0);
  // The run of the old answer never read the website again: what the register knew then is all that is known of it.
  const [{ at }] = await db.select({ at: run.createdAt }).from(run).where(eq(run.id, measured));
  expect((await knownIn({ siteId, runId: measured, at })).facts).toMatchObject([{ id: priceId, holds: true }]);
});

it("[R.7] an analysis reads the own pages that were cited, and one that leads to another website gives no title", async () => {
  const away = siteAt("kowalski.example")!.pages;
  away["/partner"] = { title: "", lines: [], to: "https://studio.example/" };
  const cited = (path: string) => ({ url: `https://kowalski.example${path}`, title: "Kontakt" });
  const { siteId } = await answered([{ text: RIGHT, sources: [cited("/kontakt"), cited("/partner")] }]);
  const runId = await analysed(siteId);
  const read = new Map((await db.select().from(pageReading).where(eq(pageReading.runId, runId))).map(({ address, title }) => [address, title]));
  expect(read.has("https://kowalski.example/kontakt")).toBe(true);
  expect(read.get("https://kowalski.example/partner")).toBeNull();
  delete away["/partner"];
});
