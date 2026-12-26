import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { db } from "@/platform/db/client";
import { appSetting, modelCall, providerError, rawResponse, run, runStep, site } from "@/platform/db/schema";
import { StepError } from "@/platform/runs/steps";
import { FAKE_KEY, type FakeModels, MODEL, type Reply, SMALL, startFakeModels } from "@/test/openrouter/server";
import { newSite } from "@/test/sites";
import { ask, type Asker, checkModel, endDeadCalls, monthCosts, type Question, runCost } from "./calls";
import { PROVIDER } from "./connection";
import { strictSchema } from "./schema";

// Waiting passes at once, and the clock of the app goes on by as much.
const waits: number[] = [];
vi.mock("node:timers/promises", () => ({
  setTimeout: async (ms: number, _: unknown, options?: { signal?: AbortSignal }) => {
    options?.signal?.throwIfAborted();
    waits.push(ms);
    vi.setSystemTime(Date.now() + ms);
  },
}));

const fake: FakeModels = await startFakeModels();
vi.stubEnv("OPENROUTER_TEST_URL", fake.url);
const models = (reading: object | null, writing: object | null = null) => {
  const values = { value: JSON.stringify({ sealed: null, reading, writing }), updatedAt: new Date(0) };
  return db.insert(appSetting).values({ name: PROVIDER, ...values }).onConflictDoUpdate({ target: appSetting.name, set: values });
};
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.stubEnv("OPENROUTER_API_KEY", FAKE_KEY);
  waits.length = 0;
  fake.control({ reset: true });
  await db.delete(providerError);
  // Nothing that an earlier test was told to wait for holds this one.
  await db.execute(sql`alter table model_call disable trigger model_call_keep`);
  await db.update(modelCall).set({ retryAt: null });
  await db.execute(sql`alter table model_call enable trigger model_call_keep`);
  await models(MODEL);
});
afterEach(() => vi.useRealTimers());
afterAll(async () => {
  await fake.close();
  await db.$client.end();
});

let sites = 0;
async function asker(): Promise<Asker & { siteId: string; runStepId: string; unit: string; runId: string }> {
  const { id: siteId } = await newSite(`model-${++sites}.example`);
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "cycle" }).returning();
  const [step] = await db.insert(runStep).values({ runId, position: 0, key: "read", provider: PROVIDER }).returning();
  return { siteId, runId, runStepId: step.id, unit: "u1" };
}
const Profile = z.object({ name: z.string().max(40), local: z.boolean() });
const question: Question<z.infer<typeof Profile>> = { job: "read_site", promptVersion: 3, schema: Profile, instructions: "Read the page.", input: "Serwis ekspresów, Lublin. Tajne słowo: bursztyn." };
const callsOf = (siteId: string) => db.select().from(modelCall).where(eq(modelCall.siteId, siteId)).orderBy(modelCall.attempt);
const fault = (work: Promise<unknown>) =>
  work.then(
    () => "answered",
    (error: unknown) => (error instanceof StepError ? `${error.kind} ${error.code}${error.provider === PROVIDER ? "" : " of nobody"}` : String(error)),
  );
const pausedBy = async () => (await db.select().from(providerError).where(and(eq(providerError.provider, PROVIDER), sql`paused_at is not null`)))[0]?.code ?? null;

describe("a checked result", () => {
  it("comes in the demanded shape with its model and prompt version, and leaves its record and body", async () => {
    const by = await asker();
    const reading = await ask(question, by);
    expect(reading).toMatchObject({ result: { name: "invented", local: true }, model: MODEL.id, modelReturned: MODEL.canonical, promptVersion: 3, reused: false });
    const [call] = await callsOf(by.siteId);
    expect(call).toMatchObject({ job: "read_site", promptVersion: 3, modelAsked: MODEL.id, modelReturned: MODEL.canonical, runStepId: by.runStepId, unit: "u1", attempt: 1, state: "done", code: null, statusCode: 200, tokensReasoning: 40, tokensCached: 0, tokensCacheWrite: 0 });
    expect(Number(call.cost)).toBeCloseTo((call.tokensIn! * 2 + call.tokensOut! * 10) / 1_000_000, 9);
    expect(call.generationId).toMatch(/^gen-/);
    expect(await db.$count(rawResponse, eq(rawResponse.id, reading.rawResponseId!))).toBe(1);
  });

  it("the tokens read from the cache and written to it are kept; an answer that says nothing about them has no data", async () => {
    const by = await asker();
    const usage = { prompt_tokens: 900, completion_tokens: 20, cost: 0.0002 };
    const answer = (more: object) => ({ raw: JSON.stringify({ id: "gen-1", model: MODEL.canonical, choices: [{ finish_reason: "stop", message: { content: '{"name":"invented","local":true}' } }], usage: { ...usage, ...more } }) });
    fake.control({ replies: [answer({ prompt_tokens_details: { cached_tokens: 600, cache_write_tokens: 100 } }), answer({})] });
    for (const unit of ["new", "old"]) await ask(question, { ...by, unit });
    expect(await db.select({ unit: modelCall.unit, tokensIn: modelCall.tokensIn, cached: modelCall.tokensCached, written: modelCall.tokensCacheWrite }).from(modelCall).where(eq(modelCall.siteId, by.siteId)).orderBy(modelCall.unit)).toEqual([
      { unit: "new", tokensIn: 900, cached: 600, written: 100 },
      { unit: "old", tokensIn: 900, cached: null, written: null },
    ]);
    // The answer paid for before these tokens were kept is still the answer of its unit.
    expect(await ask(question, { ...by, unit: "old" })).toMatchObject({ result: { name: "invented" }, reused: true });
  });

  it("[L.1] the requests of a run begin the same behind the mark of that run, so the second one reads the cache; another run has its own mark", async () => {
    const [by, other] = [await asker(), await asker()];
    fake.control({ caches: true });
    const long = { ...question, shared: "Serwis ekspresów. ".repeat(300) };
    await ask({ ...long, input: "first" }, by);
    await ask({ ...long, input: "second" }, { ...by, unit: "u2" });
    await ask({ ...long, input: "first" }, other);
    const [first, second, foreign] = await db.select().from(modelCall).where(sql`${modelCall.siteId} in (${by.siteId}, ${other.siteId})`).orderBy(modelCall.createdAt);
    expect(first).toMatchObject({ tokensCached: 0, tokensCacheWrite: expect.any(Number) });
    expect(first.tokensCacheWrite).toBeGreaterThan(512);
    expect(second).toMatchObject({ tokensCached: first.tokensCacheWrite, tokensCacheWrite: 0 });
    expect(foreign.tokensCached).toBe(0);
    const [{ mark }] = await db.select({ mark: run.requestMark }).from(run).where(eq(run.id, by.runId));
    expect(fake.asked.map((asked) => asked.session_id)).toEqual([by.runId, by.runId, other.runId]);
    expect(fake.asked.map((asked) => JSON.stringify(asked.messages).includes(`<data-${mark}>`))).toEqual([true, true, false]);
    expect(JSON.stringify(fake.asked[0].messages)).not.toContain(by.runId);
  });

  it("the shared part belongs to the question and to its length; one without it is known by the key stored before there was any", async () => {
    const by = await asker();
    await ask(question, by);
    const { job, promptVersion, instructions, input } = question;
    expect((await callsOf(by.siteId))[0].askKey).toBe(createHash("sha256").update(JSON.stringify([job, promptVersion, instructions, input, strictSchema(Profile)])).digest("base64url"));
    expect(await fault(ask({ ...question, shared: "another firm" }, by))).toBe("final unit_reused");
    expect(await fault(ask({ ...question, shared: "x".repeat(200_000) }, { ...by, unit: "u2" }))).toBe("unit input_too_long");
    expect(fake.asked).toHaveLength(1);
  });

  it("[L.1] the job decides which model answers; writing is the reading one until somebody changes it", async () => {
    await ask({ ...question, job: "write_article" }, { siteId: null });
    await models(MODEL, SMALL);
    await ask({ ...question, job: "write_article" }, { siteId: null });
    await ask(question, { siteId: null });
    expect(fake.asked.map(({ model }) => model)).toEqual([MODEL.id, SMALL.id, MODEL.id]);
    for (const asked of fake.asked) expect(asked).toMatchObject({ provider: { zdr: true, data_collection: "deny", require_parameters: true }, response_format: { json_schema: { strict: true } } });
  });

  it("[L.1] an answer from another model is given to nobody and stops everything", async () => {
    const by = await asker();
    fake.control({ replies: [{ model: "example/other", cost: 0.00123 }] });
    expect(await fault(ask(question, by))).toBe("provider model_changed");
    expect(await callsOf(by.siteId)).toMatchObject([{ state: "failed", code: "model_changed", modelReturned: "example/other", cost: "0.00123" }]);
    expect(await pausedBy()).toBe("model_changed");
    // Nothing is paid while it stands; once somebody dealt with it, the unit is asked again.
    expect(await fault(ask(question, by))).toBe("provider model_changed");
    expect(fake.asked).toHaveLength(1);
    await db.delete(providerError);
    expect((await ask(question, by)).result.name).toBe("invented");
  });

  it("a unit gets the answer it paid for, and never the answer to another question", async () => {
    const by = await asker();
    const first = await ask(question, by);
    expect(await ask(question, by)).toEqual({ ...first, reused: true });
    expect(fake.asked).toHaveLength(1);
    for (const other of [{ input: "x" }, { promptVersion: 4 }, { instructions: "y" }]) expect(await fault(ask({ ...question, ...other }, by))).toBe("final unit_reused");
    expect((await ask(question, { ...by, unit: "u2" })).reused).toBe(false);
  });

  it("two workers with one unit send one request", async () => {
    const by = await asker();
    fake.control({ always: { slowMs: 100 } });
    expect((await Promise.all([fault(ask(question, by)), fault(ask(question, by))])).sort()).toEqual(["answered", "later in_queue"]);
    expect(fake.asked).toHaveLength(1);
  });

  it("an over-long input sends nothing and is never cut in silence; signs no database takes are left out", async () => {
    const by = await asker();
    expect(await fault(ask({ ...question, input: "x".repeat(200_001) }, by))).toBe("unit input_too_long");
    expect(await callsOf(by.siteId)).toEqual([]);
    await ask({ ...question, input: "a\0b\ud800" }, by);
    expect(fake.asked).toHaveLength(1);
    expect(JSON.stringify(fake.asked[0].messages)).toContain("ab\ufffd");
  });

  it("nothing of the prompt, the page, the answer or the key is logged", async () => {
    const said = ["log", "error", "warn", "info"].map((name) => vi.spyOn(console, name as "log").mockImplementation(() => {}));
    fake.control({ replies: [{ status: 403, error: { code: 403, metadata: { flagged_input: "bursztyn" } } }, { content: "bursztyn" }] });
    for (const unit of ["a", "b"]) await fault(ask(question, { ...(await asker()), unit }));
    expect(JSON.stringify(said.map(({ mock }) => mock.calls))).not.toMatch(/bursztyn|invented-key|Read the page/);
    vi.restoreAllMocks();
    vi.stubEnv("OPENROUTER_API_KEY", FAKE_KEY);
  });
});

const limit = (code: number, source: string, headers?: Record<string, string>): Reply => ({ status: code, error: { code, metadata: { limit_source: source } }, headers });
/** What the unit ends with, how many requests were sent, what each left behind, and what is paused. */
const TABLE: [string, Reply[], string, string[], string | null][] = [
  ["401", [{ status: 401 }], "provider key_refused", ["released key_refused"], "key_refused"],
  ["402 key limit", [limit(402, "openrouter_key_limit")], "provider key_limit", ["released key_limit"], "key_limit"],
  ["403 key limit", [limit(403, "openrouter_key_limit")], "provider key_limit", ["released key_limit"], "key_limit"],
  ["403 guardrail budget", [limit(403, "openrouter_guardrail_budget")], "provider guardrail_budget", ["released guardrail_budget"], "guardrail_budget"],
  ["403 workspace budget", [limit(403, "openrouter_workspace_budget")], "provider workspace_budget", ["released workspace_budget"], "workspace_budget"],
  ["402 credits", [limit(402, "openrouter_credits")], "provider no_credits", ["released no_credits"], "no_credits"],
  ["402 without a source", [{ status: 402 }], "provider no_credits", ["released no_credits"], "no_credits"],
  ["402 held by running requests", [limit(402, "openrouter_in_flight_budget", { "retry-after": "2" }), limit(402, "openrouter_in_flight_budget"), limit(402, "openrouter_in_flight_budget"), limit(402, "openrouter_in_flight_budget")], "answered", [...Array<string>(4).fill("released credits_in_flight"), "done"], null],
  ["403 blocked content", [{ status: 403, error: { code: 403, metadata: { reasons: ["violence"] } } }], "unit content_blocked", ["released content_blocked"], null],
  ["403 refusal", [{ status: 403, error: { code: 403, metadata: { error_type: "refusal" } } }], "unit content_blocked", ["released content_blocked"], null],
  ["403 for another reason", [{ status: 403 }], "provider access_refused", ["released access_refused"], "access_refused"],
  ["404 no provider", [{ status: 404 }], "provider no_private_provider", ["released no_private_provider"], "no_private_provider"],
  ["503 no provider", [{ status: 503 }], "provider no_private_provider", ["released no_private_provider"], "no_private_provider"],
  ["429 once", [{ status: 429, headers: { "retry-after": "5" } }], "answered", ["released too_many", "done"], null],
  ["429 always", Array<Reply>(5).fill({ status: 429 }), "unit too_many", Array<string>(3).fill("released too_many"), null],
  ["429 that will never pass", [{ status: 429, headers: { "x-should-retry": "false" } }], "unit rate_refused", ["released rate_refused"], null],
  ["502 always", Array<Reply>(5).fill({ status: 502 }), "unit provider_error", Array<string>(3).fill("failed provider_error"), null],
  ["408", [{ status: 408 }], "unit outcome_unknown", ["unknown outcome_unknown"], null],
  ["504", [{ status: 504 }], "unit outcome_unknown", ["unknown outcome_unknown"], null],
  ["524", [{ status: 524 }], "unit outcome_unknown", ["unknown outcome_unknown"], null],
  ["a broken connection", [{ breaks: "after" }], "unit outcome_unknown", ["unknown outcome_unknown"], null],
  ["400", [{ status: 400 }], "unit request_refused", ["released request_refused"], null],
  ["another status", [{ status: 418 }], "unit status_418", ["failed status_418"], null],
  ["an error inside 200", [{ error: { code: 502 } }], "answered", ["failed provider_error", "done"], null],
  ["no credits inside 200", [{ error: { code: 402 } }], "provider no_credits", ["failed no_credits"], "no_credits"],
  ["finish_reason error", [{ finish: "error" }], "unit not_understood", ["failed not_understood"], null],
  ["cut once", [{ finish: "length", content: '{"name":"in' }], "answered", ["failed answer_cut", "done"], null],
  ["cut twice", [{ finish: "length" }, { finish: "length" }], "unit answer_cut", ["failed answer_cut", "failed answer_cut"], null],
  ["refused once", [{ refusal: "No." }], "answered", ["failed model_refused", "done"], null],
  ["refused, then a wrong shape", [{ refusal: "No." }, { content: "no json" }], "unit wrong_shape", ["failed model_refused", "failed wrong_shape"], null],
  ["another shape twice", [{ content: { name: "x" } }, { content: { name: "x".repeat(41), local: true } }], "unit wrong_shape", ["failed wrong_shape", "failed wrong_shape"], null],
  ["no text with all the room used up", [{ empty: true, tokensOut: 16_000 }], "answered", ["failed answer_cut", "done"], null],
  ["no text twice", [{ empty: true }, { empty: true }], "unit wrong_shape", ["failed wrong_shape", "failed wrong_shape"], null],
  ["content_filter", [{ finish: "content_filter" }], "unit content_blocked", ["failed content_blocked"], null],
  ["not JSON", [{ raw: "<html>" }], "unit not_understood", ["failed not_understood"], null],
  ["an error in another shape inside 200", [{ raw: '{"error":"invented, quoting the question"}' }], "unit not_understood", ["failed not_understood"], null],
  ["over 5 MB", [{ raw: 6 }], "unit too_large", ["failed too_large"], null],
];

describe("[L.1] the table of failures", () => {
  it.each(TABLE)("%s", async (_, replies, end, stored, paused) => {
    const by = await asker();
    fake.control({ replies: [...replies] });
    expect(await fault(ask(question, by))).toBe(end);
    const calls = await callsOf(by.siteId);
    expect(calls.map(({ state, code }) => [state, code].filter(Boolean).join(" "))).toEqual(stored);
    expect(fake.asked).toHaveLength(stored.length);
    expect(await pausedBy()).toBe(paused);
    for (const [i, call] of calls.entries()) {
      if (call.state === "released") expect(call.cost).toBe("0");
      // What a verdict on an answer stands on is kept; the body of an error is not.
      const reply = replies[i];
      const answered = !reply || !(reply.status || reply.error || reply.breaks || reply.raw !== undefined || reply.finish === "error");
      expect(call.rawResponseId !== null, `${i}`).toBe(answered);
    }
    // The same unit, taken up again: what ended stays ended and nothing more is paid.
    if (end.startsWith("unit")) expect(await fault(ask(question, by))).toBe(end);
    expect(fake.asked).toHaveLength(stored.length);
  });

  it("nobody at the address: asked three times, and nothing was charged", async () => {
    const by = await asker();
    vi.stubEnv("OPENROUTER_TEST_URL", "http://127.0.0.1:9");
    expect(await fault(ask(question, by))).toBe("unit not_sent");
    vi.stubEnv("OPENROUTER_TEST_URL", fake.url);
    expect((await callsOf(by.siteId)).map(({ state, cost }) => [state, cost])).toEqual(Array(3).fill(["released", "0"]));
  });

  it("a cut answer is asked again with twice the room", async () => {
    fake.control({ replies: [{ finish: "length" }] });
    await ask(question, await asker());
    expect(fake.asked.map(({ max_tokens }) => max_tokens)).toEqual([16_000, 32_000]);
  });

  it("waits as long as the provider says, for everybody, but gives the worker back when it is over a minute", async () => {
    fake.control({ replies: [{ status: 429, headers: { "retry-after": "20" } }] });
    await ask(question, await asker());
    expect(waits.reduce((sum, ms) => sum + ms, 0)).toBeGreaterThan(19_000);
    fake.control({ reset: true, replies: [{ status: 429, headers: { "retry-after": "7200" } }] });
    const [first, second] = [await asker(), await asker()];
    expect(await fault(ask(question, first))).toBe("later too_many");
    expect(await fault(ask(question, second))).toBe("later too_many");
    expect(fake.asked).toHaveLength(1);
    // A key or model saved since then was told nothing of the kind.
    await db.update(appSetting).set({ updatedAt: new Date() }).where(eq(appSetting.name, PROVIDER));
    expect(await fault(ask(question, second))).toBe("answered");
    await db.update(appSetting).set({ updatedAt: new Date(0) }).where(eq(appSetting.name, PROVIDER));
    vi.setSystemTime(Date.now() + 7_100_000);
    expect(await fault(ask(question, first))).toBe("later too_many");
    vi.setSystemTime(Date.now() + 101_000);
    expect(await fault(ask(question, first))).toBe("answered");
    // No provider holds the work for longer than a day.
    fake.control({ replies: [{ status: 429, headers: { "retry-after": "999999" } }] });
    const third = await asker();
    expect(await fault(ask(question, third))).toBe("later too_many");
    expect((await callsOf(third.siteId))[0].retryAt!.getTime() - Date.now()).toBeLessThanOrEqual(86_400_000);
    vi.setSystemTime(Date.now() + 86_401_000);
  });

  it("the worker's stop ends a wait at once", async () => {
    const stopping = new AbortController();
    stopping.abort();
    expect(await fault(ask(question, { ...(await asker()), signal: stopping.signal }))).toContain("AbortError");
    expect(fake.asked).toHaveLength(0);
  });

  it("a restart changes nothing: the count and the doubled room are read from what is stored", async () => {
    const by = await asker();
    const askedBefore = { job: "read_site", promptVersion: 3, modelAsked: MODEL.id, siteId: by.siteId, runStepId: by.runStepId, unit: "u1" };
    fake.control({ replies: [{ finish: "length" }, { status: 429, headers: { "retry-after": "600" } }] });
    expect(await fault(ask(question, by))).toBe("later too_many");
    expect(await callsOf(by.siteId)).toMatchObject([{ ...askedBefore, code: "answer_cut" }, { ...askedBefore, code: "too_many" }]);
    vi.setSystemTime(Date.now() + 601_000);
    fake.control({ replies: [{ status: 502 }] });
    expect(await fault(ask(question, by))).toBe("unit provider_error");
    expect(fake.asked.map(({ max_tokens }) => max_tokens)).toEqual([16_000, 32_000, 32_000]);
  });

  it("a refusal of a key that was replaced meanwhile pauses nothing", async () => {
    const by = await asker();
    vi.stubEnv("OPENROUTER_API_KEY", "invented-old");
    fake.control({ replies: [{ slowMs: 200 }] });
    const asking = fault(ask(question, by));
    await vi.waitUntil(async () => (await callsOf(by.siteId)).length > 0);
    vi.stubEnv("OPENROUTER_API_KEY", FAKE_KEY);
    expect(await asking).toBe("answered");
    expect(await pausedBy()).toBeNull();
  });
});

describe("the worker's round", () => {
  it("ends what a dead process sent: nobody knows whether it was paid, so it is not asked again", async () => {
    const by = await asker();
    fake.control({ always: { breaks: "silent" } });
    void ask(question, by).catch(() => {});
    await vi.waitUntil(() => fake.asked.length > 0);
    await endDeadCalls();
    expect(await fault(ask(question, by))).toBe("later in_queue");
    await endDeadCalls(new Date(Date.now() + 200_000));
    expect(await callsOf(by.siteId)).toMatchObject([{ state: "unknown", code: "outcome_unknown", cost: null }]);
    expect(await fault(ask(question, by))).toBe("unit outcome_unknown");
  });

  it("an answer that arrives after its request was given up is given to nobody", async () => {
    const by = await asker();
    fake.control({ always: { slowMs: 300 } });
    const asking = fault(ask(question, by));
    await vi.waitUntil(() => fake.asked.length > 0);
    await endDeadCalls(new Date(Date.now() + 200_000));
    expect(await asking).toBe("unit outcome_unknown");
    expect(await callsOf(by.siteId)).toMatchObject([{ state: "unknown", rawResponseId: null }]);
  });

  it("[K.2] without a key or a model the work waits, and goes on by itself once they are there", async () => {
    const by = await asker();
    vi.stubEnv("OPENROUTER_API_KEY", "");
    expect(await fault(ask(question, by))).toBe("provider not_connected");
    await endDeadCalls();
    expect(await pausedBy()).toBe("not_connected");
    vi.stubEnv("OPENROUTER_API_KEY", FAKE_KEY);
    await models(null);
    expect(await fault(ask(question, by))).toBe("provider model_not_chosen");
    await endDeadCalls();
    expect(await pausedBy()).toBe("model_not_chosen");
    await models(MODEL);
    await endDeadCalls();
    expect(await pausedBy()).toBeNull();
    expect(await callsOf(by.siteId)).toEqual([]);
  });

  it("a site removed while its question is open: the amount stays, the answer does not", async () => {
    const by = await asker();
    fake.control({ always: { slowMs: 300, cost: 0.00123 } });
    const asking = fault(ask(question, by));
    await vi.waitUntil(() => fake.asked.length > 0);
    await db.delete(site).where(eq(site.id, by.siteId));
    expect(await asking).toBe("final site_gone");
    const [last] = await db.select().from(modelCall).where(sql`site_id is null and ask_key is null`).orderBy(sql`created_at desc`).limit(1);
    expect(last).toMatchObject({ state: "done", cost: "0.00123", rawResponseId: null, unit: null, runStepId: null, generationId: null });
  });
});

it("the costs add up to the last digit, and one that is not known makes the sum incomplete", async () => {
  const by = await asker();
  fake.control({ replies: [{ cost: 0.1 }, { cost: 0.2 }, { cost: 0.0000007 }] });
  for (const unit of ["a", "b", "c"]) await ask(question, { ...by, unit });
  expect(await runCost(by.runId)).toMatchObject({ total: "0.3000007", complete: true });
  expect((await monthCosts()).sites.find(({ siteId }) => siteId === by.siteId)).toMatchObject({ cost: "0.3000007", calls: 3, unknown: 0 });
  fake.control({ replies: [{ cost: null }] });
  await ask(question, { ...by, unit: "d" });
  expect(await runCost(by.runId)).toMatchObject({ total: "0.3000007", complete: false });
});

it("the question on saving is asked once, belongs to no site and pauses nothing", async () => {
  expect(await checkModel(FAKE_KEY, MODEL)).toEqual({ ok: true });
  fake.control({ replies: [{ status: 503 }] });
  expect(await checkModel(FAKE_KEY, MODEL)).toEqual({ ok: false, code: "no_private_provider" });
  expect(await checkModel("invented-wrong", MODEL)).toEqual({ ok: false, code: "key_refused" });
  expect(await pausedBy()).toBeNull();
  expect(fake.asked).toHaveLength(3);
  // A model that is only being tried holds nobody who asks the saved one.
  fake.control({ replies: [{ status: 429, headers: { "retry-after": "600" } }] });
  expect(await checkModel(FAKE_KEY, SMALL)).toEqual({ ok: false, code: "too_many" });
  expect((await ask(question, await asker())).result.name).toBe("invented");
});
