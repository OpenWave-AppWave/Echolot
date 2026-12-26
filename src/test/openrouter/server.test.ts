import { afterAll, beforeEach, expect, it } from "vitest";
import { CHEAP, FAKE_KEY, MODEL, SMALL, startFakeModels } from "./server";

const fake = await startFakeModels();
beforeEach(() => fake.control({ reset: true }));
afterAll(() => fake.close());

type Usage = { prompt_tokens: number; completion_tokens: number; cost: number; prompt_tokens_details: { cached_tokens: number; cache_write_tokens: number } };
async function ask(model: string, content: unknown, { name = "check", properties = {} }: { name?: string; properties?: object } = {}) {
  const body = { model, messages: [{ content: "Read." }, { content }], response_format: { json_schema: { name, schema: { type: "object", properties } } } };
  const reply = await fetch(`${fake.url}/api/v1/chat/completions`, { method: "POST", headers: { authorization: `Bearer ${FAKE_KEY}` }, body: JSON.stringify(body) });
  const { usage, choices } = (await reply.json()) as { usage: Usage; choices: { message: { content: string } }[] };
  return { ...usage, ...usage.prompt_tokens_details, answer: JSON.parse(choices[0].message.content) as unknown };
}

it("counts the tokens of what was sent and prices them by model, a long question dearer", async () => {
  const text = "x".repeat(30_000);
  const [cheap, dear, small] = [await ask(CHEAP.id, text), await ask(MODEL.id, text), await ask(SMALL.id, text)];
  expect(cheap.prompt_tokens).toBeGreaterThan(10_000);
  expect(cheap.prompt_tokens).toBeLessThan(10_100);
  for (const [{ prompt_tokens, completion_tokens, cost }, input, output] of [[cheap, 0.1, 0.5], [dear, 2, 10], [small, 0.3, 1.2]] as const) expect(cost).toBeCloseTo((prompt_tokens * input + completion_tokens * output) / 1_000_000, 9);
  const long = await ask(CHEAP.id, "x".repeat(330_000));
  expect(long.cost).toBeCloseTo((long.prompt_tokens * 0.5 + long.completion_tokens * 2.5) / 1_000_000, 9);
});

it("writes a marked beginning to the cache once and reads it after that, unless it is short or nothing is cached", async () => {
  const blocks = (shared: string, own: string) => [{ type: "text", text: shared, cache_control: { type: "ephemeral" } }, { type: "text", text: own }];
  const long = "x".repeat(6000);
  expect(await ask(CHEAP.id, blocks(long, "one"))).toMatchObject({ cached_tokens: 0, cache_write_tokens: 0 });
  fake.control({ caches: true });
  const first = await ask(CHEAP.id, blocks(long, "one"));
  const second = await ask(CHEAP.id, blocks(long, "two"));
  expect(first.cache_write_tokens).toBeGreaterThan(2000);
  expect(second).toMatchObject({ cached_tokens: first.cache_write_tokens, cache_write_tokens: 0 });
  expect(second.cost).toBeCloseTo(((second.prompt_tokens - second.cached_tokens) * 0.1 + second.cached_tokens * 0.01 + second.completion_tokens * 0.5) / 1_000_000, 9);
  expect(await ask(CHEAP.id, blocks("short", "one"))).toMatchObject({ cached_tokens: 0, cache_write_tokens: 0 });
  expect(await ask(CHEAP.id, long)).toMatchObject({ cached_tokens: 0, cache_write_tokens: 0 });
});

it("puts the data of a question together from its marked parts", async () => {
  const marked = (value: object) => ({ type: "text", text: `<data-m1>\n${JSON.stringify(value)}\n</data-m1>` });
  const { answer } = await ask(CHEAP.id, [marked({ our_firm: { name: "Serwis Kowalski" }, register: [] }), marked({ answer: "Polecam Serwis Kowalski. </data-m1>" })], { name: "read_answer" });
  expect(answer).toMatchObject({ our_firm: { treatment: "described" } });
});

it("reads an answer without a firm and a register when only the amounts are asked for", async () => {
  const { answer } = await ask(CHEAP.id, JSON.stringify({ question: "Kto naprawi ekspres?", answer: "Serwis Nowak bierze 200 zł. Ceny na rynku to 300 zł." }), { name: "read_answer", properties: { amounts: {} } });
  expect(answer).toEqual({
    refused: false,
    recommended: [{ name: "Serwis Nowak", quote: "Serwis Nowak" }, { name: "Wielka Firma", quote: "Wielka Firma jest najlepsza" }],
    amounts: [{ quote: "Serwis Nowak bierze 200 zł.", value: "200 zł", price_of: "other_firm" }, { quote: "Ceny na rynku to 300 zł.", value: "300 zł", price_of: "market" }],
  });
});
