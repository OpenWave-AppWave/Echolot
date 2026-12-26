import { eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { db } from "@/platform/db/client";
import { appSetting, modelCall, providerError, run, runStep } from "@/platform/db/schema";
import { StepError } from "@/platform/runs/steps";
import { FAKE_KEY, MODEL, startFakeModels } from "@/test/openrouter/server";
import { newSite } from "@/test/sites";
import { mostFor } from "./budget";
import { ask, type Question } from "./calls";
import { PROVIDER } from "./connection";
import { forgetModels } from "./models";

const fake = await startFakeModels();
vi.stubEnv("OPENROUTER_TEST_URL", fake.url);
vi.stubEnv("OPENROUTER_API_KEY", FAKE_KEY);
const readWith = async (reading: typeof MODEL) => {
  const value = JSON.stringify({ sealed: null, reading, writing: null });
  await db.insert(appSetting).values({ name: PROVIDER, value }).onConflictDoUpdate({ target: appSetting.name, set: { value } });
};
beforeEach(async () => {
  fake.control({ reset: true });
  forgetModels();
  await db.delete(providerError);
  await readWith(MODEL);
});
afterAll(async () => {
  await db.delete(providerError);
  await fake.close();
  await db.$client.end();
});

let sites = 0;
async function runWith(readingLimit: number | null) {
  const { id: siteId } = await newSite(`budget-${++sites}.example`);
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "cycle", readingLimit: readingLimit === null ? null : String(readingLimit) }).returning();
  const [{ id: runStepId }] = await db.insert(runStep).values({ runId, position: 0, key: "read", provider: PROVIDER }).returning();
  return { siteId, runStepId };
}
type Of = Awaited<ReturnType<typeof runWith>>;
const question: Question<{ name: string }> = { job: "read_site", promptVersion: 1, schema: z.object({ name: z.string() }), instructions: "Read the page.", input: "Serwis ekspresów, Lublin." };
const asked = (of: Of, unit: string) =>
  ask(question, { ...of, unit }).then(
    () => "answered",
    (error: unknown) => (error instanceof StepError ? `${error.kind} ${error.code}` : String(error)),
  );
const all = (of: Of, count: number) => Promise.all(Array.from({ length: count }, (_, i) => asked(of, `u${i}`)));
const callsOf = ({ siteId }: Of) => db.select().from(modelCall).where(eq(modelCall.siteId, siteId));
/** What one question of this test reserves. */
async function most() {
  const of = await runWith(null);
  await asked(of, "u");
  return Number((await callsOf(of))[0].reserved);
}

it("[U.5] the most a request may cost follows the price of its length, with all of it written to the cache", () => {
  const short = { above: 0, in: 0.1, out: 0.5, cacheRead: 0.01, cacheWrite: 0.13 };
  const long = { above: 100_000, in: 0.5, out: 2.5, cacheRead: null, cacheWrite: null };
  expect(mostFor([short, long], 100_000, 1000)).toBeCloseTo(0.0135, 9);
  expect(mostFor([short, long], 100_001, 1000)).toBeCloseTo((100_001 * 0.625 + 2500) / 1_000_000, 9);
});

it("[U.5] requests side by side never take more than the limit, whatever they turn out to cost", async () => {
  const one = await most();
  // At 2 and 10 dollars per million, with room for 16,000 tokens of the answer.
  expect(one).toBeGreaterThan(0.16);
  expect(one).toBeLessThan(0.17);
  const of = await runWith(one * 3.5);
  fake.control({ reset: true, always: { cost: one, slowMs: 100 } });
  expect((await all(of, 5)).sort()).toEqual(["answered", "answered", "answered", "provider reading_limit", "provider reading_limit"]);
  expect(fake.asked).toHaveLength(3);
  expect((await callsOf(of)).reduce((sum, { cost }) => sum + Number(cost), 0)).toBeLessThanOrEqual(one * 3.5);
  // The provider works for every other run.
  expect(await db.$count(providerError)).toBe(0);
  // What is answered already needs no money.
  fake.control({ reset: true });
  expect((await all(of, 5)).filter((said) => said === "answered")).toHaveLength(3);
  expect(fake.asked).toHaveLength(0);
});

it("[U.5] money that is only held is waited for: what turned out cheaper leaves room for the next", async () => {
  const of = await runWith((await most()) * 1.5);
  fake.control({ always: { slowMs: 50 } });
  expect(await all(of, 3)).toEqual(["answered", "answered", "answered"]);
});

it("[U.5] a request with an unknown outcome or cost keeps its reservation; one that was not taken keeps nothing", async () => {
  const one = await most();
  const of = await runWith(one * 2.5);
  fake.control({ replies: [{ status: 408 }, { status: 400 }, { cost: null }] });
  const ends = [];
  for (const unit of ["a", "b", "c", "d"]) ends.push(await asked(of, unit));
  expect(ends).toEqual(["unit outcome_unknown", "unit request_refused", "answered", "provider reading_limit"]);
});

it("[U.5] a call stored before money was reserved, at a cost nobody knows, counts as the dearest of its job", async () => {
  const old = { job: "read_site", promptVersion: 1, modelAsked: MODEL.id, unit: "old", state: "unknown" as const, code: "outcome_unknown", settledAt: new Date() };
  // 200,000 tokens in and 32,000 out are 0.82 USD, and the next one 0.16.
  for (const [limit, end] of [[0.9, "provider reading_limit"], [1.1, "answered"]] as const) {
    const of = await runWith(limit);
    await db.insert(modelCall).values({ ...old, ...of });
    expect(await asked(of, "new")).toBe(end);
  }
});

it("[U.5] without a price nothing is sent, and the question waits", async () => {
  const of = await runWith(1);
  fake.control({ noLists: true });
  expect(await asked(of, "u")).toBe("later price_unknown");
  expect([fake.asked.length, (await callsOf(of)).length, await db.$count(providerError)]).toEqual([0, 0, 0]);
  forgetModels();
  fake.control({});
  expect(await asked(of, "u")).toBe("answered");
});

it("[U.5] a model that left the list pauses the provider only after the list was read again", async () => {
  const of = await runWith(1);
  await asked(of, "u");
  fake.control({ reset: true });
  await readWith({ ...MODEL, id: "example/gone" });
  expect(await asked(of, "v")).toBe("provider no_private_provider");
  expect(fake.paths.sort()).toEqual(["/api/v1/endpoints/zdr", "/api/v1/models"]);
  expect(await db.select({ code: providerError.code }).from(providerError)).toEqual([{ code: "no_private_provider" }]);
  // What was answered before stays.
  expect(await asked(of, "u")).toBe("answered");
});
