import { z } from "zod";
import type { Answer } from "./calls";

const text = z.string().nullish();
const url = z.string();
const where = { rank_absolute: z.number().nullish(), rank_group: z.number().nullish() };
const link = z.looseObject({ title: text, url: text, domain: text });
const links = z.looseObject({ ...where, items: z.array(link).nullish() });
const words = z.looseObject({ ...where, items: z.array(z.string()).nullish() });

/** Every block that some feature reads. One result serves them all. */
const BLOCKS = {
  organic: z.looseObject({ rank_absolute: z.number(), rank_group: z.number(), url, domain: z.string(), title: text, description: text }),
  paid: z.looseObject({ ...where, url: text, domain: text, title: text, description: text }),
  ai_overview: z.looseObject({ ...where, asynchronous_ai_overview: z.boolean().nullish(), markdown: text, references: z.array(z.looseObject({ url: text, domain: text, title: text, source: text, text })).nullish() }),
  people_also_ask: z.looseObject({ ...where, items: z.array(z.looseObject({ title: text })).nullish() }),
  people_also_search: words,
  related_searches: words,
  local_pack: z.looseObject({ ...where, title: text, domain: text, url: text, cid: text, rating: z.looseObject({ value: z.number().nullish(), votes_count: z.number().nullish() }).nullish() }),
  featured_snippet: z.looseObject({ ...where, url: text, domain: text, title: text, description: text }),
  discussions_and_forums: links,
  top_stories: links,
  find_results_on: links,
  compare_sites: links,
  knowledge_graph: z.looseObject({ ...where, title: text, subtitle: text, description: text, url: text, cid: text }),
  video: links,
  short_videos: links,
  images: links,
};
type BlockName = keyof typeof BLOCKS;

/** `unknown` is not `none`: the block was not asked for, or the answer is not whole. */
export type Block<T> = { state: "present"; items: T[] } | { state: "none" } | { state: "unknown" };
export type Serp = { [K in BlockName]: Block<z.infer<(typeof BLOCKS)[K]>> };

const RESULT = z.looseObject({ item_types: z.array(z.string()).nullish(), items: z.array(z.looseObject({ type: z.string() })).nullish() });

/** The blocks of a page of Google results. Takes an answer of the door only, so one from a wrong place cannot be read. */
export function readSerp(answer: Answer<"google_results">): Serp {
  const page = answer.state === "empty" ? { items: [], item_types: [] } : (RESULT.safeParse(answer.result[0]).data ?? null);
  const names = Object.keys(BLOCKS) as BlockName[];
  return Object.fromEntries(names.map((name) => [name, block(name, answer, page)])) as Serp;
}

function block(name: BlockName, answer: Answer<"google_results">, page: z.infer<typeof RESULT> | null): Block<unknown> {
  if (!page?.items) return { state: "unknown" };
  const found = page.items.filter(({ type }) => type === name);
  const items = found.flatMap((item) => BLOCKS[name].safeParse(item).data ?? []);
  // A row that cannot be read may be the site that is looked for.
  if (items.length < found.length) return { state: "unknown" };
  // One that Google fills in later comes empty unless it was asked for.
  const usable = name === "ai_overview" ? (items as z.infer<(typeof BLOCKS)["ai_overview"]>[]).filter((item) => item.markdown || item.references?.length) : items;
  if (usable.length) return { state: "present", items: usable };
  const asked = name !== "ai_overview" || answer.parameters.load_async_ai_overview === true;
  const announced = found.length > 0 || page.item_types?.includes(name);
  return { state: answer.state === "partial" || !asked || announced ? "unknown" : "none" };
}
