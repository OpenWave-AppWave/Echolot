import { z } from "zod";
import { getList } from "./http";
import type { Model } from "./request";

/** Prices in US dollars per million tokens. */
export type ListedModel = Model & { name: string; priceIn: number; priceOut: number };

/** Proposed when nothing is saved, as long as it is on the list. */
export const DEFAULT_MODEL = "anthropic/claude-sonnet-5.6";
const NEEDED = ["structured_outputs", "response_format", "max_tokens"];
const FRESH_MS = 60 * 60_000;

const list = <T extends z.ZodType>(item: T) => z.object({ data: z.array(z.unknown()).transform((rows) => rows.flatMap((row) => item.safeParse(row).data ?? [])) });
const price = z.coerce.number().nonnegative();
const MODELS = list(z.object({ id: z.string().max(200), canonical_slug: z.string().max(200), name: z.string().max(200), expiration_date: z.string().nullish() }));
const ENDPOINTS = list(z.object({ model_id: z.string(), supported_parameters: z.array(z.string()), pricing: z.object({ prompt: price, completion: price }) }));

/** Kept in the memory of the process: it is no evidence, and a failed reading is not kept. */
let last: { at: number; models: ListedModel[] } | null = null;
export const forgetModels = () => void (last = null);

/** One reading at a time, however many pages ask. */
let asking: Promise<ListedModel[] | null> | null = null;

/** Models that answer in a strict schema at a provider that keeps nothing. Null when the lists cannot be read now. */
export async function listModels(): Promise<ListedModel[] | null> {
  if (last && Date.now() - last.at < FRESH_MS) return last.models;
  return (asking ??= readModels().finally(() => (asking = null)));
}

async function readModels(): Promise<ListedModel[] | null> {
  try {
    const [all, private_] = await Promise.all([getList("models?supported_parameters=structured_outputs"), getList("endpoints/zdr")]);
    if (all.httpStatus !== 200 || private_.httpStatus !== 200) return null;
    const usable = Map.groupBy(ENDPOINTS.parse(private_.json).data.filter(({ supported_parameters: known }) => NEEDED.every((one) => known.includes(one))), ({ model_id }) => model_id);
    const models = MODELS.parse(all.json).data.flatMap((model) => {
      const at = usable.get(model.id);
      // Variants, "newest of" names and routers would let another model answer.
      if (!at || /[:~]|^openrouter\//.test(model.id)) return [];
      // The dearest of them: a question may go to any.
      const dearest = (of: "prompt" | "completion") => Math.max(...at.map(({ pricing }) => pricing[of])) * 1_000_000;
      const reasoning = at.some(({ supported_parameters: known }) => known.includes("reasoning"));
      return [{ id: model.id, canonical: model.canonical_slug, name: model.name, reasoning, expires: model.expiration_date ?? null, priceIn: dearest("prompt"), priceOut: dearest("completion") }];
    });
    if (!models.length) return null;
    last = { at: Date.now(), models: models.sort((a, b) => a.name.localeCompare(b.name)) };
    return last.models;
  } catch {
    // The reason is not shown: the screen only says that the list cannot be read.
    return null;
  }
}
