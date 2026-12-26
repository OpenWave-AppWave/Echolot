import { z } from "zod";
import { getList } from "./http";
import { LONGEST_ANSWER, LONGEST_QUESTION } from "./jobs";
import type { Model } from "./request";

/** What a request with more than `above` tokens of input may cost at most, in US dollars per million tokens. The cache prices are null when nobody gives them. */
export type Tariff = { above: number; in: number; out: number; cacheRead: number | null; cacheWrite: number | null };
/** `priceIn` and `priceOut` are those of a short request; `tariffs` starts with it and goes on with the longer ones. */
export type ListedModel = Model & { name: string; priceIn: number; priceOut: number; tariffs: Tariff[] };

/** Proposed when nothing is saved, as long as it is on the list. */
export const DEFAULT_MODEL = "anthropic/claude-sonnet-5.6";
const NEEDED = ["structured_outputs", "response_format", "max_tokens"];
const FRESH_MS = 60 * 60_000;
/** After a failed reading nobody asks again for this long, however often a page is opened. */
const REST_MS = 60_000;

const list = <T extends z.ZodType>(item: T) => z.object({ data: z.array(z.unknown()).transform((rows) => rows.flatMap((row) => item.safeParse(row).data ?? [])) });
const price = z.coerce.number().nonnegative();
const CACHE = { input_cache_read: price.nullish(), input_cache_write: price.nullish() };
/** Another price for longer requests or for some hours. What it does not name costs as usual. */
const OVERRIDE = z.object({ min_prompt_tokens: price.nullish(), prompt: price.nullish(), completion: price.nullish(), ...CACHE });
const PRICING = z.object({ prompt: price, completion: price, ...CACHE, overrides: z.array(OVERRIDE).nullish() });
const MODELS = list(z.object({ id: z.string().max(200), canonical_slug: z.string().max(200), name: z.string().max(200), expiration_date: z.string().nullish() }));
const ENDPOINTS = list(z.object({ model_id: z.string(), supported_parameters: z.array(z.string()), max_completion_tokens: z.number().nullish(), context_length: z.number().nullish(), pricing: PRICING }));

/** Kept in the memory of the process: it is no evidence, and a failed reading is not kept. */
let last: { at: number; models: ListedModel[] } | null = null;
let failedAt = 0;
export const forgetModels = () => void ([last, failedAt] = [null, 0]);

/** One reading at a time, however many pages ask. */
let asking: Promise<ListedModel[] | null> | null = null;

/**
 * Models that answer in a strict schema at a provider that keeps nothing, with room for every job. Null when the lists
 * cannot be read now. `now`: read again, for a decision that must not stand on an older list.
 */
export async function listModels({ now = false } = {}): Promise<ListedModel[] | null> {
  if (last && !now && Date.now() - last.at < FRESH_MS) return last.models;
  if (!now && Date.now() - failedAt < REST_MS) return null;
  const read = await (asking ??= readModels().finally(() => (asking = null)));
  failedAt = read ? 0 : Date.now();
  return read;
}

/** The dearest of all places and hours: a request may go to any of them. */
export function tariffsOf(places: z.infer<typeof PRICING>[]): Tariff[] {
  const prices = places.flatMap(({ overrides, ...usual }) => [{ ...usual, min_prompt_tokens: 0 }, ...(overrides ?? [])]);
  return [...new Set(prices.map((one) => one.min_prompt_tokens ?? 0))].sort((a, b) => a - b).map((above) => {
    const dearest = (of: "prompt" | "completion" | keyof typeof CACHE) => {
      const known = prices.flatMap((one) => ((one.min_prompt_tokens ?? 0) <= above ? (one[of] ?? []) : []));
      return known.length ? Math.max(...known) * 1_000_000 : null;
    };
    return { above, in: dearest("prompt")!, out: dearest("completion")!, cacheRead: dearest("input_cache_read"), cacheWrite: dearest("input_cache_write") };
  });
}

async function readModels(): Promise<ListedModel[] | null> {
  try {
    const [all, private_] = await Promise.all([getList("models?supported_parameters=structured_outputs"), getList("endpoints/zdr")]);
    if (all.httpStatus !== 200 || private_.httpStatus !== 200) return null;
    const usable = Map.groupBy(ENDPOINTS.parse(private_.json).data.filter((at) => NEEDED.every((one) => at.supported_parameters.includes(one))), ({ model_id }) => model_id);
    const roomy = (at: { max_completion_tokens?: number | null; context_length?: number | null }) => (at.max_completion_tokens ?? Infinity) >= LONGEST_ANSWER && (at.context_length ?? Infinity) >= LONGEST_QUESTION;
    const models = MODELS.parse(all.json).data.flatMap((model) => {
      const at = usable.get(model.id);
      // Variants, "newest of" names and routers would let another model answer.
      if (!at?.some(roomy) || /[:~]|^openrouter\//.test(model.id)) return [];
      // Of all of them: a short question may go to any, also to one without room for the longest.
      const tariffs = tariffsOf(at.map(({ pricing }) => pricing));
      const reasoning = at.some(({ supported_parameters: known }) => known.includes("reasoning"));
      return [{ id: model.id, canonical: model.canonical_slug, name: model.name, reasoning, expires: model.expiration_date ?? null, priceIn: tariffs[0].in, priceOut: tariffs[0].out, tariffs }];
    });
    if (!models.length) return null;
    last = { at: Date.now(), models: models.sort((a, b) => a.name.localeCompare(b.name)) };
    return last.models;
  } catch {
    // The reason is not shown: the screen only says that the list cannot be read.
    return null;
  }
}
