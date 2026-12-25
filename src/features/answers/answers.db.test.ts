import { and, asc, eq, getTableColumns, inArray, sql } from "drizzle-orm";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { type Platform, PLATFORMS } from "@/platform/db/answer-kinds";
import { db } from "@/platform/db/client";
import { answer, answerSource, providerCall, providerError, question, questionSet, run, runPlatform, runStep, site } from "@/platform/db/schema";
import { askNow, collectOrders } from "@/platform/providers/dataforseo";
import { executeRun } from "@/platform/runs/execute-run";
import { FAKE_LOGIN, startFake } from "@/test/dataforseo/server";
import { asked, newMember, newSite } from "@/test/sites";
import { ANSWER_STEPS } from "./steps";

const fake = await startFake();
vi.stubEnv("DATAFORSEO_TEST_URL", fake.url);
vi.stubEnv("DATAFORSEO_LOGIN", FAKE_LOGIN.login);
vi.stubEnv("DATAFORSEO_PASSWORD", FAKE_LOGIN.password);
beforeEach(async () => {
  fake.control({ reset: true });
  await db.delete(providerError);
  await db.delete(site);
});
afterAll(async () => {
  await fake.close();
  await db.$client.end();
});

const BASKETS = ["brand", "buying", "informational"] as const;
async function measured(values: Partial<typeof site.$inferInsert> = {}, approved = true) {
  const memberId = await newMember();
  const { id: siteId } = await newSite(`${memberId}.example`, { confirmedAt: new Date(), confirmedBy: memberId, city: "Kraków", locationCode: 9000002, ...values });
  const [set] = await db.insert(questionSet).values({ siteId, version: 1 }).returning();
  for (const [i, basket] of BASKETS.entries()) await db.insert(question).values({ ...(await asked(siteId, set.id, i + 1, `Pytanie numer ${i + 1}?`)), basket });
  if (approved) await db.update(questionSet).set({ approvedAt: new Date(), approvedBy: memberId }).where(eq(questionSet.id, set.id));
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "trial", questionSetId: set.id }).returning();
  return { siteId, runId, setId: set.id };
}
const look = (runId: string) => executeRun(runId, { trial: ANSWER_STEPS }, new AbortController().signal, { tries: 2, firstPauseMs: 1 });
/** Looks at the run and brings what is ready, as the worker does, until it ends. */
async function work(runId: string, looks = 8) {
  for (let i = 0; i < looks; i++) {
    await look(runId);
    const [{ status }] = await db.select({ status: run.status }).from(run).where(eq(run.id, runId));
    if (status !== "running") return status;
    await collectOrders();
  }
  return "running";
}
const stepsOf = async (runId: string) => Object.fromEntries((await db.select().from(runStep).where(eq(runStep.runId, runId))).map(({ key, status, errorCode, done, total }) => [key.replace("ask_", ""), errorCode ? `${status} ${errorCode}` : `${status} ${done}/${total}`]));
const answersOf = (runId: string, platform?: Platform) => db.select({ ...getTableColumns(answer) }).from(answer).innerJoin(question, eq(question.id, answer.questionId)).where(and(eq(answer.runId, runId), platform && eq(answer.platform, platform))).orderBy(asc(answer.platform), asc(answer.repetition), asc(question.position), asc(answer.attempt));

it("[W5b] [W5a] [R.4] a run stores every answer with its place, language, date, model and call, and running it again adds and pays nothing", async () => {
  const { runId, siteId } = await measured();
  expect(await work(runId)).toBe("done");
  expect(await stepsOf(runId)).toEqual({ prepare_answers: "done 9/9", ...Object.fromEntries(PLATFORMS.map((platform) => [platform, platform.endsWith("_memory") ? "done 1/1" : "done 5/5"])) });
  const answers = await answersOf(runId);
  expect(answers).toHaveLength(6 * 5 + 3);
  expect(answers.every((one) => one.state === "valid" && one.attempt === 1 && one.language === "pl" && one.callId && one.text && one.answeredAt)).toBe(true);
  const [first] = await answersOf(runId, "chatgpt");
  expect(first).toMatchObject({ origin: "app", basis: "searched", text: "Polecam Serwis Kowalski.", model: "gpt-example", locationCode: 2616, country: "PL", city: null, queries: ["serwis ekspresów Przykładowo"] });
  expect((await answersOf(runId, "gemini"))[0]).toMatchObject({ origin: "app", locationCode: 9000002, city: "Kraków" });
  expect((await answersOf(runId, "claude"))[0]).toMatchObject({ origin: "model", basis: "searched", model: "claude-example", country: "PL", city: "Kraków" });
  expect((await answersOf(runId, "google_overview"))[0]).toMatchObject({ origin: "search", basis: "searched" });
  expect((await answersOf(runId, "claude_memory"))[0]).toMatchObject({ origin: "model", basis: "memory", country: null, locationCode: null });
  const sources = await db.select().from(answerSource).where(eq(answerSource.answerId, first.id));
  expect(sources).toEqual([{ answerId: first.id, position: 1, url: "https://poradnik.example/serwis", host: "poradnik.example", title: "Jak wybrać serwis", cited: true }]);
  // Claude is not ordered in the queue: that held the whole measurement back.
  expect(new Set((await db.select().from(providerCall).where(and(eq(providerCall.siteId, siteId), eq(providerCall.endpoint, "claude_model")))).map(({ mode }) => mode))).toEqual(new Set(["live"]));
  // The newest model of each line, asked for by its name; Perplexity knows no switch for the search.
  const sent = (endpoint: string) => fake.tasks.filter((task) => task.endpoint === endpoint).map(({ data }) => data);
  expect(new Set(sent("ai_optimization/claude/llm_responses").map(({ model_name }) => model_name))).toEqual(new Set(["claude-sonnet-5-6"]));
  expect(sent("ai_optimization/claude/llm_responses").filter(({ web_search }) => web_search === false)).toHaveLength(1);
  expect(sent("ai_optimization/chat_gpt/llm_responses")).toMatchObject([{ model_name: "gpt-5.10", web_search: false }]);
  expect(sent("ai_optimization/perplexity/llm_responses")[0]).not.toHaveProperty("web_search");
  expect(sent("ai_optimization/chat_gpt/llm_scraper")[0]).toMatchObject({ location_code: 2616, language_code: "pl", force_web_search: true });
  expect(sent("serp/google/ai_mode")[0]).toMatchObject({ location_code: 9000002, device: "mobile" });

  const before = [fake.tasks.length, await db.$count(providerCall)];
  await db.update(run).set({ status: "failed" }).where(eq(run.id, runId));
  await db.update(runStep).set({ status: "queued" }).where(and(eq(runStep.runId, runId), inArray(runStep.key, ["ask_chatgpt", "ask_perplexity"])));
  expect(await work(runId)).toBe("done");
  expect(await answersOf(runId)).toHaveLength(33);
  expect([fake.tasks.length, await db.$count(providerCall)]).toEqual(before);
});

it("[O.3] a broken answer is asked for once more and both stay; one that is broken again is an error, never an absence", async () => {
  const { runId } = await measured();
  fake.control({ of: "perplexity/llm_responses/live", result: { items: [{ type: "message", sections: [{ type: "text", text: "Something went wrong. Try again later.", annotations: [] }] }] }, once: true });
  await work(runId);
  const [broken, again, ...others] = await answersOf(runId, "perplexity");
  expect([broken, again]).toMatchObject([{ repetition: 1, attempt: 1, state: "error", reason: "error_text", basis: null, text: "Something went wrong. Try again later." }, { questionId: broken.questionId, repetition: 1, attempt: 2, state: "valid" }]);
  expect(others.every(({ state, attempt }) => state === "valid" && attempt === 1)).toBe(true);
  expect(new Set([broken.callId, again.callId]).size).toBe(2);
});

it("[O.3] a platform whose first two questions give nothing is not asked the rest, is named with the reason, and leaves the others whole", async () => {
  const { runId } = await measured();
  fake.control({ of: "chat_gpt/llm_scraper/task_get", result: { markdown: "", items: [{ type: "chat_gpt_text", markdown: "" }] } });
  expect(await work(runId)).toBe("partial");
  expect(await stepsOf(runId)).toMatchObject({ chatgpt: "failed smoke_failed", gemini: "done 5/5", claude: "done 5/5", perplexity: "done 5/5", google_overview: "done 5/5", chatgpt_memory: "done 1/1" });
  expect((await answersOf(runId, "chatgpt")).map(({ state, reason, attempt }) => `${state} ${reason} ${attempt}`)).toEqual(["error empty 1", "error empty 2", "error empty 1", "error empty 2"]);
  // Two questions, each twice.
  expect(fake.tasks.filter(({ endpoint }) => endpoint === "ai_optimization/chat_gpt/llm_scraper")).toHaveLength(4);
});

it("[O.3] what the provider could not give is an error with its reason, and is not asked again", async () => {
  const { runId } = await measured();
  fake.control({ of: "chat_gpt/llm_responses/live", code: { status: 40501, at: "task" } });
  await work(runId);
  expect(await answersOf(runId, "chatgpt_memory")).toMatchObject([{ state: "error", reason: "request_refused", text: null, attempt: 1, callId: expect.any(String) }]);
  expect(await stepsOf(runId)).toMatchObject({ chatgpt_memory: "failed incomplete", claude_memory: "done 1/1" });
});

it("[O.3] [O.6] an assistant that says twice that it found nothing has answered, and its platform is asked the rest", async () => {
  const { runId } = await measured();
  fake.control({ of: "perplexity/llm_responses/live", result: { web_search: true, items: [{ type: "message", sections: [{ type: "text", text: "Nie znalazłem informacji o tej firmie.", annotations: [] }] }] } });
  expect(await work(runId)).toBe("done");
  const answers = await answersOf(runId, "perplexity");
  expect(answers.map(({ attempt, state, reason, basis }) => [attempt, state, reason ?? basis])).toEqual(Array.from({ length: 5 }, () => [[1, "error", "no_sources"], [2, "valid", "unnamed"]]).flat());
});

it("[O.3] a part of an answer is not an answer", async () => {
  const { runId } = await measured();
  fake.control({ of: "chat_gpt/llm_responses/live", code: { status: 40106, at: "task" }, result: { items: [{ type: "message", sections: [{ type: "text", text: "Serwis Kowalski działa", annotations: [] }] }] } });
  await work(runId);
  expect((await answersOf(runId, "chatgpt_memory")).map(({ state, reason }) => `${state} ${reason}`)).toEqual(["error cut_off", "error cut_off"]);
});

it("[W5b] AI Mode that comes back empty is not asked the rest, and is never counted as an answer", async () => {
  const { runId } = await measured();
  fake.control({ of: "google/ai_mode/task_get", code: { status: 40102, at: "task" } });
  expect(await work(runId)).toBe("partial");
  expect(await stepsOf(runId)).toMatchObject({ google_ai_mode: "failed smoke_failed", google_overview: "done 5/5" });
  expect((await answersOf(runId, "google_ai_mode")).every(({ state, reason }) => state === "error" && reason === "empty")).toBe(true);
});

it("[W5.G] a list that does not come stops only the platform that needs it", async () => {
  // A list is read once a day for all sites, so this one is of a country no other test asks about.
  const { runId } = await measured({ country: "SK", language: "sk", city: null, locationCode: 2703 });
  fake.control({ of: "chat_gpt/llm_scraper/locations", code: { status: 50000, at: "task" } });
  expect(await work(runId)).toBe("partial");
  expect(await stepsOf(runId)).toMatchObject({ prepare_answers: "failed provider_error", chatgpt: "failed not_prepared", perplexity: "done 5/5", google_overview: "done 5/5", chatgpt_memory: "done 1/1" });
});

it("[W5b] a question for which Google shows no overview has a record that says so", async () => {
  const { runId } = await measured();
  fake.control({ of: "google/organic/task_get", result: { item_types: ["organic"], items: [{ type: "organic", rank_absolute: 1, rank_group: 1, url: "https://example.com/", domain: "example.com" }], items_count: 1 } });
  expect(await work(runId)).toBe("done");
  expect((await answersOf(runId, "google_overview")).map(({ state, text, reason }) => [state, text, reason])).toEqual(Array.from({ length: 5 }, () => ["none", null, null]));
});

it("a place or language a platform does not know is said so and not asked, and no other country takes its place", async () => {
  const { runId } = await measured({ country: "CZ", language: "cs", city: null, locationCode: 2203 });
  // Nobody can do anything about it, so the run is whole without them.
  expect(await work(runId)).toBe("done");
  const plans = Object.fromEntries((await db.select().from(runPlatform).where(eq(runPlatform.runId, runId))).map(({ platform, state, reason }) => [platform, reason ?? state]));
  expect(plans).toMatchObject({ gemini: "place_not_supported", claude: "place_not_supported", google_ai_mode: "language_not_supported", google_overview: "ready", perplexity: "ready", chatgpt_memory: "ready" });
  expect(await stepsOf(runId)).toMatchObject({ gemini: "done place_not_supported", claude: "done place_not_supported", perplexity: "done 5/5" });
  expect(await answersOf(runId, "gemini")).toEqual([]);
  expect(fake.tasks.some(({ data }) => data.location_code === 2840 || data.web_search_country_iso_code === "US")).toBe(false);
});

it("[W5b.rec] an answer and its sources are never changed or deleted, except with the site", async () => {
  const { runId, siteId } = await measured();
  await work(runId);
  const refusal = (sent: Promise<unknown>) => sent.then(() => "stored", (error: { cause?: { message?: string } }) => error.cause?.message);
  const kept = "an answer keeps what it says";
  const [{ id }] = await answersOf(runId, "chatgpt");
  expect(await refusal(db.update(answer).set({ text: "Inny" }).where(eq(answer.id, id)))).toBe(kept);
  expect(await refusal(db.delete(answer).where(eq(answer.id, id)))).toBe(kept);
  expect(await refusal(db.update(answerSource).set({ cited: false }).where(eq(answerSource.answerId, id)))).toBe(kept);
  expect(await refusal(db.delete(answerSource).where(eq(answerSource.answerId, id)))).toBe(kept);
  expect(await refusal(db.delete(runPlatform).where(eq(runPlatform.runId, runId)))).toBe(kept);
  expect(await refusal(db.execute(sql`truncate answer cascade`))).toBe(kept);
  await db.delete(site).where(eq(site.id, siteId));
  expect(await Promise.all([answer, answerSource, runPlatform].map((table) => db.$count(table)))).toEqual([0, 0, 0]);
});

it("a page that an answer named may be visited; one that nobody named may not", async () => {
  const { runId, siteId } = await measured();
  await work(runId);
  const visit = (url: string) => askNow({ endpoint: "page_visit", params: { url, accept_language: "pl", enable_javascript: false }, rhythm: "daily" }, { siteId }).then(({ state }) => state, ({ code }: { code: string }) => code);
  expect(await visit("https://poradnik.example/serwis")).toBe("done");
  expect(await visit("https://obcy.example/")).toBe("website_not_ours");
});

it("signs that the database refuses are left out of an answer, and the run goes on; an address without a domain is never visited", async () => {
  const { runId, siteId } = await measured();
  const items = [{ type: "chat_gpt_local_businesses", items: [{ title: "Serwis\u0000 Kowalski\ud800", url: "https://kowalski.example/" }] }];
  fake.control({ of: "chat_gpt/llm_scraper/task_get", result: { markdown: "Polecam\u0000 Serwis Kowalski.\ud800", fan_out_queries: ["serwis\u0000 Kraków\ud800"], items, sources: [{ url: "http://localhost/a" }, { url: "http://[::1]/a" }, { url: `https://${"a.".repeat(1500)}example/` }] } });
  expect(await work(runId)).toBe("done");
  const [first] = await answersOf(runId, "chatgpt");
  expect(first).toMatchObject({ text: "Polecam Serwis Kowalski.\ufffd", queries: ["serwis Kraków\ufffd"], businesses: [{ title: "Serwis Kowalski\ufffd" }] });
  expect((await db.select().from(answerSource).where(eq(answerSource.answerId, first.id)).orderBy(asc(answerSource.position))).map(({ host }) => host)).toEqual(["localhost", "[::1]", "poradnik.example"]);
  for (const url of ["http://localhost/a", "http://[::1]/a"]) await expect(askNow({ endpoint: "page_visit", params: { url, accept_language: "pl", enable_javascript: false }, rhythm: "daily" }, { siteId })).rejects.toMatchObject({ code: "website_not_ours" });
});
