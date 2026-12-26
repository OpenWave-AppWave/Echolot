import { eq, isNotNull } from "drizzle-orm";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { appSetting, modelCall, modelCheck, providerError } from "@/platform/db/schema";
import { FAKE_KEY, MODEL, SMALL, startFakeModels } from "@/test/openrouter/server";
import { newestCheck, runCheck, startCheck } from "./model-check";

const fake = await startFakeModels();
vi.stubEnv("OPENROUTER_TEST_URL", fake.url);
vi.stubEnv("OPENROUTER_API_KEY", FAKE_KEY);
beforeEach(async () => {
  fake.control({ reset: true });
  await db.delete(providerError);
  await db.delete(modelCheck);
  await db.delete(appSetting);
  await db.insert(appSetting).values({ name: "openrouter", value: JSON.stringify({ sealed: null, reading: MODEL, writing: null }) });
});
afterAll(async () => {
  await db.delete(providerError);
  await db.delete(modelCheck);
  await db.delete(appSetting);
  await fake.close();
  await db.$client.end();
});
const start = () => db.transaction((tx) => startCheck(tx, SMALL, null));
const checkIt = async (signal?: AbortSignal) => runCheck((await start())!, signal);
const held = () => db.$count(modelCall, isNotNull(modelCall.retryAt));
const SOON = { "retry-after": "0" };

it("[L.3] the check reads the way a run does, short, full and with the second question, also while the saved model is paused", async () => {
  await db.insert(providerError).values({ provider: "openrouter", code: "no_private_provider", pausedAt: new Date() });
  fake.control({ always: { cost: 0.001 } });
  const check = await checkIt();
  expect(check).toMatchObject({ model: SMALL.id, state: "done", code: null, promptVersion: 2, enough: expect.any(Boolean), endedAt: expect.any(Date) });
  const asked = fake.asked.map((one) => ({ model: one.model, name: one.response_format.json_schema.name, isSlim: "amounts" in one.response_format.json_schema.schema.properties!, text: JSON.stringify(one.messages) }));
  expect(new Set(asked.map(({ model }) => model))).toEqual(new Set([SMALL.id]));
  const [slim, full, again] = [asked.filter(({ isSlim }) => isSlim), asked.filter(({ name, isSlim }) => name === "read_answer" && !isSlim), asked.filter(({ name }) => name === "confirm_statement")];
  expect([slim.length, full.length]).toEqual([10, 23]);
  expect(again.length).toBeGreaterThan(0);
  const rows = (text: string) => text.match(/\\"subject\\"/g)?.length ?? 0;
  for (const { text } of slim) expect([rows(text), text.includes("kowalski.example")]).toEqual([0, false]);
  for (const { text } of full) expect(rows(text)).toBeLessThanOrEqual(60);
  for (const { text } of again) expect(rows(text)).toBe(80);
  // The second questions are paid too.
  expect(Number(check!.cost)).toBeCloseTo(asked.length * 0.001, 9);
  expect(await db.select({ code: providerError.code }).from(providerError)).toEqual([{ code: "no_private_provider" }]);
});

it("[L.3] what the checked model is told to wait for holds nobody else, and the check still ends", async () => {
  fake.control({ replies: [{ status: 429, headers: { "retry-after": "1" } }] });
  const before = await held();
  expect(await checkIt()).toMatchObject({ state: "done" });
  expect(await held()).toBe(before);
});

it("[L.3] a trouble that is not the model's ends the check without a verdict and pauses nothing", async () => {
  for (const [reply, code] of [[{ status: 402 }, "no_credits"], [{ status: 503 }, "no_private_provider"], [{ status: 502, headers: SOON }, "provider_error"], [{ status: 429, headers: { "retry-after": "3600" } }, "too_many"]] as const) {
    fake.control({ reset: true, always: reply });
    expect(await checkIt()).toMatchObject({ state: "failed", code, enough: null, result: null });
    expect(fake.asked.length).toBeLessThanOrEqual(12);
  }
  expect(await db.$count(providerError)).toBe(0);
  fake.control({ reset: true, noLists: true });
  expect(await checkIt()).toMatchObject({ state: "failed", code: "models_unreadable" });
  expect(fake.asked).toEqual([]);
});

it("[L.3] a trouble of the provider in the second questions alone ends the check too, and is no disagreement of the model", async () => {
  for (const [reply, code] of [[{ status: 502, headers: SOON }, "provider_error"], [{ status: 429, headers: { "x-should-retry": "false" } }, "rate_refused"]] as const) {
    fake.control({ reset: true, only: { job: "confirm_statement", reply } });
    expect(await checkIt()).toMatchObject({ state: "failed", code, enough: null, result: null });
  }
});

it("[L.3] an answer the model cannot give in the demanded shape counts against it", async () => {
  fake.control({ always: { content: "no json" } });
  const check = await checkIt();
  expect(check).toMatchObject({ state: "done", enough: false });
  expect(check!.result!.scores[0]).toEqual({ job: "recommended", agreed: 0, of: 33, enough: false });
  expect(check!.result!.differences).toHaveLength(33);
  expect(check!.result!.differences[0]).toMatchObject({ number: 1, problem: "wrong_shape" });
});

it("one check at a time; one whose process is gone gives way to the next and is not paid for later", async () => {
  const [first, second] = await Promise.all([start(), start()]);
  const id = (first ?? second)!;
  expect([first, second].filter(Boolean)).toEqual([id]);
  expect(await db.$count(modelCheck)).toBe(1);
  await db.update(modelCheck).set({ startedAt: new Date(Date.now() - 31 * 60_000) });
  expect(await newestCheck()).toMatchObject({ id, state: "failed", code: "interrupted" });
  expect(await runCheck(id)).toMatchObject({ state: "failed", code: "interrupted" });
  await db.update(modelCheck).set({ state: "running", code: null, endedAt: null });
  const next = await start();
  expect(next).not.toBeNull();
  expect((await db.select().from(modelCheck).where(eq(modelCheck.id, id)))[0]).toMatchObject({ state: "failed", code: "interrupted" });
  expect(await runCheck(id)).toBeNull();
  expect(await newestCheck()).toMatchObject({ id: next, state: "running" });
  expect(fake.asked).toEqual([]);
});

it("a worker that stops stores that the check was cut off, and asks nothing more", async () => {
  fake.control({ always: { slowMs: 200 } });
  const stopping = new AbortController();
  const checking = checkIt(stopping.signal);
  await vi.waitUntil(() => fake.asked.length > 0);
  stopping.abort();
  expect(await checking).toMatchObject({ state: "failed", code: "interrupted" });
  expect(fake.asked.length).toBeLessThanOrEqual(4);
  expect(await start()).not.toBeNull();
});
