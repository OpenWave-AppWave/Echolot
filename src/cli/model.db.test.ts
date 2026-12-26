import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { runCheck } from "@/features/answers/server";
import { db } from "@/platform/db/client";
import { appSetting, modelCall, modelCheck, providerError } from "@/platform/db/schema";
import { FAKE_KEY, MODEL, startFakeModels } from "@/test/openrouter/server";
import { model } from "./model";

vi.mock("@/features/answers/server", async (original) => {
  const real = await original<typeof import("@/features/answers/server")>();
  return { ...real, runCheck: vi.fn(real.runCheck) };
});

const fake = await startFakeModels();
vi.stubEnv("OPENROUTER_TEST_URL", fake.url);
vi.stubEnv("OPENROUTER_API_KEY", FAKE_KEY);
const said = vi.spyOn(console, "log").mockImplementation(() => {});
const failed = vi.spyOn(console, "error").mockImplementation(() => {});
const refuse = vi.fn(() => 64);
const choose = async (reading: typeof MODEL | null) => {
  const value = JSON.stringify({ sealed: null, reading, writing: null });
  await db.insert(appSetting).values({ name: "openrouter", value }).onConflictDoUpdate({ target: appSetting.name, set: { value } });
};
beforeEach(async () => {
  vi.clearAllMocks();
  fake.control({ reset: true });
  await db.delete(providerError);
  await db.delete(modelCheck);
  await choose(MODEL);
});
afterAll(async () => {
  await fake.close();
  await db.$client.end();
});
const lines = () => said.mock.calls.map(([line]) => String(line));

it("[L.3] a model that reads too little is refused, with its agreement, where it differs and the cost, and the result is stored", async () => {
  fake.control({ always: { cost: 0.001 } });
  const before = await db.$count(modelCall);
  expect(await model("check", refuse)).toBe(2);
  const asked = (await db.$count(modelCall)) - before;
  expect(asked).toBeGreaterThan(33);
  expect(lines()[0]).toBe(`${MODEL.id}, instructions 2`);
  expect(lines()).toContainEqual(expect.stringMatching(/^recommended: \d+ of 33 \(\d+%\), too low$/));
  expect(lines()).toContainEqual(expect.stringMatching(/^facts: \d+ of \d+ \(\d+%\)/));
  expect(lines()).toContainEqual(expect.stringMatching(/^ {2}answer \d+: /));
  expect(lines()).toContain(`cost: ${(asked * 0.001).toFixed(4)} USD`);
  expect(lines().at(-1)).toMatch(/^do not use this model/);
  expect(await db.select().from(modelCheck)).toMatchObject([{ model: MODEL.id, canonical: MODEL.canonical, state: "done", enough: false, startedBy: null }]);
});

it("[L.3] the last line about a good model says what it may do", async () => {
  vi.mocked(runCheck).mockResolvedValueOnce({ id: "x", model: MODEL.id, canonical: MODEL.canonical, promptVersion: 2, state: "done", code: null, enough: true, result: { scores: [{ job: "facts", agreed: 9, of: 10, enough: true }], differences: [] }, cost: null, startedBy: null, startedAt: new Date(), endedAt: new Date() });
  expect(await model("check", refuse)).toBe(0);
  expect(lines()).toEqual([`${MODEL.id}, instructions 2`, "facts: 9 of 10 (90%)", "cost: not known for every call", "the model may read answers"]);
});

it("without a chosen model, with a key that is refused or beside another check it says so and judges nothing", async () => {
  await choose(null);
  expect(await model("check", refuse)).toBe(1);
  expect(failed).toHaveBeenLastCalledWith("the check did not finish: model not chosen");
  await choose(MODEL);
  fake.control({ reset: true, always: { status: 401 } });
  expect(await model("check", refuse)).toBe(1);
  expect(failed).toHaveBeenLastCalledWith("the check did not finish: key refused");
  await db.insert(modelCheck).values({ model: MODEL.id, canonical: MODEL.canonical, promptVersion: 2 });
  expect(await model("check", refuse)).toBe(1);
  expect(failed).toHaveBeenLastCalledWith("the check did not finish: another check is under way");
  expect(said).not.toHaveBeenCalled();
  expect(await model("measure", refuse)).toBe(64);
});
