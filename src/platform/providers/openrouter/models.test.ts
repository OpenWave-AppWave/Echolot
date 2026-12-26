import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { CHEAP, MODEL, SMALL, startFakeModels } from "@/test/openrouter/server";
import { DEFAULT_MODEL, forgetModels, listModels, tariffsOf } from "./models";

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
  expect(models?.map(({ id }) => id)).toEqual([CHEAP.id, MODEL.id, "example/reader-leaving", SMALL.id]);
  // The price is of the dearest place that may answer; the one without a strict schema does not count.
  expect(models?.[1]).toEqual({ ...MODEL, name: "Anthropic: Claude Sonnet 5.6", priceIn: 2, priceOut: 10, tariffs: [{ above: 0, in: 2, out: 10, cacheWrite: null }] });
  expect(models?.[2].expires).toBe("2027-01-31");
  // Its second place has too little room for the longest answer, but a short question may go there.
  expect(models?.[3]).toMatchObject({ priceIn: 0.3, priceOut: 1.2 });
});

it("[L.1] the proposed model is offered only while both lists have it", async () => {
  const offered = async () => (await listModels({ now: true }))!.some(({ id }) => id === DEFAULT_MODEL);
  expect(DEFAULT_MODEL).toBe(CHEAP.id);
  expect(await offered()).toBe(true);
  for (const missing of ["models", "endpoints"] as const) {
    fake.control({ without: { list: missing, model: CHEAP.id } });
    expect([missing, await offered()]).toEqual([missing, false]);
  }
});

it("reads the lists once an hour, at once for a decision, and rests a minute after a failure", async () => {
  await Promise.all([listModels(), listModels()]);
  expect(fake.paths).toHaveLength(2);
  fake.control({ canonical: "anthropic/claude-sonnet-5.6-20270101" });
  expect((await listModels())?.[1].canonical).toBe(MODEL.canonical);
  expect((await listModels({ now: true }))?.[1].canonical).toBe("anthropic/claude-sonnet-5.6-20270101");
  fake.control({ noLists: true });
  expect(await listModels({ now: true })).toBeNull();
  forgetModels();
  expect(await listModels()).toBeNull();
  const asked = fake.paths.length;
  expect(await listModels()).toBeNull();
  expect(fake.paths).toHaveLength(asked);
  vi.setSystemTime(Date.now() + 61_000);
  fake.control({});
  expect(await listModels()).toHaveLength(4);
});

it("a longer request has its own price, and the cache its own", async () => {
  const [cheap] = (await listModels())!;
  const rounded = cheap.tariffs.map((one) => Object.fromEntries(Object.entries(one).map(([name, value]) => [name, Number(value!.toFixed(6))])));
  expect(rounded).toEqual([
    { above: 0, in: 0.1, out: 0.5, cacheWrite: 0.125 },
    { above: 100_000, in: 0.5, out: 2.5, cacheWrite: 0.625 },
  ]);
  expect(cheap).toMatchObject({ priceIn: cheap.tariffs[0].in, priceOut: cheap.tariffs[0].out });
});

it("a price is the dearest of every place and hour, and what an override does not name costs as usual", () => {
  const million = 0.000001;
  const places = [
    { prompt: 1 * million, completion: 4 * million, overrides: [{ prompt: 2 * million }, { min_prompt_tokens: 200_000, completion: 9 * million }] },
    { prompt: 1.5 * million, completion: 3 * million, input_cache_write: 3 * million, overrides: [{ min_prompt_tokens: 100_000, prompt: 5 * million }] },
  ];
  expect(tariffsOf(places)).toEqual([
    { above: 0, in: 2, out: 4, cacheWrite: 3 },
    { above: 100_000, in: 5, out: 4, cacheWrite: 3 },
    { above: 200_000, in: 5, out: 9, cacheWrite: 3 },
  ]);
});
