import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { MODEL, SMALL, startFakeModels } from "@/test/openrouter/server";
import { forgetModels, listModels } from "./models";

const fake = await startFakeModels();
vi.stubEnv("OPENROUTER_TEST_URL", fake.url);
vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3004");
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  fake.control({ reset: true });
  forgetModels();
});
afterAll(() => fake.close());

it("[L.1] offers only models with a strict schema, no retention, a name of their own and room for every job", async () => {
  const models = await listModels();
  // Left out: a free variant, a router, one that keeps data, one with a loose shape, one with short answers, one that reads little, a broken row.
  expect(models?.map(({ id }) => id)).toEqual([MODEL.id, "example/reader-leaving", SMALL.id]);
  // The price is of the dearest place that may answer; the one without a strict schema does not count.
  expect(models?.[0]).toEqual({ ...MODEL, name: "Anthropic: Claude Sonnet 5.6", priceIn: 2, priceOut: 10 });
  expect(models?.[1].expires).toBe("2027-01-31");
  // Its second place has too little room for the longest answer, but a short question may go there.
  expect(models?.[2]).toMatchObject({ priceIn: 0.3, priceOut: 1.2 });
});

it("reads the lists once an hour, at once for a decision, and rests a minute after a failure", async () => {
  await Promise.all([listModels(), listModels()]);
  expect(fake.paths).toHaveLength(2);
  fake.control({ canonical: "anthropic/claude-sonnet-5.6-20270101" });
  expect((await listModels())?.[0].canonical).toBe(MODEL.canonical);
  expect((await listModels({ now: true }))?.[0].canonical).toBe("anthropic/claude-sonnet-5.6-20270101");
  fake.control({ noLists: true });
  expect(await listModels({ now: true })).toBeNull();
  forgetModels();
  expect(await listModels()).toBeNull();
  const asked = fake.paths.length;
  expect(await listModels()).toBeNull();
  expect(fake.paths).toHaveLength(asked);
  vi.setSystemTime(Date.now() + 61_000);
  fake.control({});
  expect(await listModels()).toHaveLength(3);
});
