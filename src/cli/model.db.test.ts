import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { checkModel } from "@/features/answers/server";
import { db } from "@/platform/db/client";
import { appSetting, modelCall, providerError } from "@/platform/db/schema";
import { FAKE_KEY, MODEL, startFakeModels } from "@/test/openrouter/server";
import { model } from "./model";

vi.mock("@/features/answers/server", async (original) => {
  const real = await original<typeof import("@/features/answers/server")>();
  return { ...real, checkModel: vi.fn(real.checkModel) };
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
  await choose(MODEL);
});
afterAll(async () => {
  await fake.close();
  await db.$client.end();
});
const lines = () => said.mock.calls.map(([line]) => String(line));

it("[L.3] a model that reads too little is refused, with its agreement, where it differs and the cost", async () => {
  fake.control({ always: { cost: 0.00123 } });
  const before = await db.$count(modelCall);
  expect(await model("check", refuse)).toBe(2);
  expect(await db.$count(modelCall)).toBe(before + 33);
  expect(lines()[0]).toBe(`${MODEL.id}, instructions 2`);
  expect(lines()).toContainEqual(expect.stringMatching(/^recommended: \d+ of 33 \(\d+%\), too low$/));
  expect(lines()).toContainEqual(expect.stringMatching(/^facts: \d+ of \d+ \(\d+%\)/));
  expect(lines()).toContainEqual(expect.stringMatching(/^ {2}answer \d+: /));
  expect(lines()).toContainEqual(expect.stringMatching(/^checked: the full reading .* Not checked: the short reading/));
  expect(lines()).toContain("cost: 0.0406 USD");
  expect(lines().at(-1)).toMatch(/^do not use this model/);
});

it("[L.3] the last line about a good model says what it may do and what was not checked", async () => {
  vi.mocked(checkModel).mockResolvedValueOnce({ model: MODEL.id, promptVersion: 2, scores: [{ job: "facts", agreed: 9, of: 10, enough: true }], enough: true, cost: 0.04, differences: [] });
  expect(await model("check", refuse)).toBe(0);
  expect(lines().at(-1)).toBe("the model may read answers in full; the short reading of an answer without the firm was not checked");
});

it("without a chosen model or with a key that is refused it says so and judges nothing", async () => {
  await choose(null);
  expect(await model("check", refuse)).toBe(1);
  expect(failed).toHaveBeenLastCalledWith("the check did not finish: model not chosen");
  await db.delete(providerError);
  await choose(MODEL);
  fake.control({ reset: true, always: { status: 401 } });
  expect(await model("check", refuse)).toBe(1);
  expect(failed).toHaveBeenCalledTimes(2);
  expect(said).not.toHaveBeenCalled();
  expect(await model("measure", refuse)).toBe(64);
});
