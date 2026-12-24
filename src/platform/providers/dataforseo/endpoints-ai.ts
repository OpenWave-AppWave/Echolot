import { z } from "zod";
import { country, device, type Endpoint, type Family, google, phrases, place, question } from "./endpoint-parts";

// What is asked of the assistants, of their models and of the database of their answers.

const ai = "https://docs.dataforseo.com/v3/ai_optimization";
const chatGpt = `${ai}/chat_gpt`;

const scraper = (name: string) => {
  const base = `ai_optimization/${name}/llm_scraper`;
  return { queue: { post: `${base}/task_post`, ready: `${base}/tasks_ready`, get: `${base}/task_get/advanced` } };
};
/** What every model is asked with. A text that reaches the longest output was cut. */
const prompt = { user_prompt: z.string().trim().min(1).max(500), model_name: z.string().min(1), max_output_tokens: z.int().min(1024).max(4096) };
/** A list that takes no parameters: it is free and belongs to no site. */
const freeList = (family: Family, path: string) => ({ doc: `https://docs.dataforseo.com/v3/${path}/`, family, live: { path, method: "GET" as const }, params: z.strictObject({}), confirms: "none" as const, list: true });

/** A name or a phrase in the text of an answer or of its question. */
const mentioned = z.strictObject({ keyword: z.string().trim().min(1).max(250), search_scope: z.array(z.enum(["question", "answer"])).length(1), match_type: z.literal("word_match") });
const inMentions: Endpoint["supported"] = ({ location_code, language_code, platform }) => ({
      list: { endpoint: "mentions_places", params: {} },
      allows: (rows) => z.array(PLACE_WITH_LANGUAGES).parse(rows).some((row) => row.location_code === location_code && row.available_languages.some((l) => l.language_code === language_code && l.available_platforms.includes(platform as string))),
    });
const PLACE_OF_VOLUME = z.object({ location_code: z.int(), available_languages: z.array(z.object({ language_code: z.string() })) });
const PLACE_WITH_LANGUAGES = z.object({ location_code: z.int(), available_languages: z.array(z.object({ language_code: z.string(), available_platforms: z.array(z.string()) })) });

export const OF_ANSWERS = {
  chatgpt_answer: {
    doc: `${chatGpt}/llm_scraper/task_post/`,
    family: "ai_optimization",
    ...scraper("chat_gpt"),
    params: z.strictObject({ keyword: question, ...place, force_web_search: z.boolean() }),
    confirms: "result",
    encoded: true,
    answers: "assistant",
  },
  chatgpt_places: {
    doc: `${chatGpt}/llm_scraper/locations/`,
    family: "ai_optimization",
    live: { path: "ai_optimization/chat_gpt/llm_scraper/locations/{country}", method: "GET" },
    params: z.strictObject({ country: z.string().regex(/^[a-z]{2}$/) }),
    confirms: "none",
    list: true,
  },
  chatgpt_languages: freeList("ai_optimization", "ai_optimization/chat_gpt/llm_scraper/languages"),
  /** It decides itself whether to search: no parameter forces it. */
  gemini_answer: {
    doc: `${ai}/gemini/llm_scraper/task_post/`,
    family: "ai_optimization",
    ...scraper("gemini"),
    params: z.strictObject({ keyword: question, ...place }),
    confirms: "result",
    encoded: true,
    answers: "assistant",
  },
  gemini_places: freeList("ai_optimization", "ai_optimization/gemini/llm_scraper/locations"),
  gemini_languages: freeList("ai_optimization", "ai_optimization/gemini/llm_scraper/languages"),
  chatgpt_model: {
    doc: `${chatGpt}/llm_responses/live/`,
    family: "ai_optimization",
    live: { path: "ai_optimization/chat_gpt/llm_responses/live", method: "POST" },
    // A country is taken only together with the search.
    params: z.strictObject({ ...prompt, web_search: z.literal(false) }),
    confirms: "none",
    answers: "model",
  },
  gemini_model: {
    doc: `${ai}/gemini/llm_responses/live/`,
    family: "ai_optimization",
    live: { path: "ai_optimization/gemini/llm_responses/live", method: "POST" },
    params: z.strictObject({ ...prompt, web_search: z.literal(false) }),
    confirms: "none",
    answers: "model",
  },
  claude_model: {
    doc: `${ai}/claude/llm_responses/task_post/`,
    family: "ai_optimization",
    live: { path: "ai_optimization/claude/llm_responses/live", method: "POST" },
    queue: { post: "ai_optimization/claude/llm_responses/task_post", ready: "ai_optimization/claude/llm_responses/tasks_ready", get: "ai_optimization/claude/llm_responses/task_get" },
    params: z
      .strictObject({ ...prompt, web_search: z.boolean(), force_web_search: z.literal(true).optional(), web_search_country_iso_code: country.optional(), web_search_city: z.string().min(1).optional() })
      // Without a country it would search from nowhere we know; without a search it takes none.
      .refine((asked) => (asked.web_search ? asked.force_web_search && asked.web_search_country_iso_code : !asked.force_web_search && !asked.web_search_country_iso_code && !asked.web_search_city)),
    confirms: "none",
    answers: "model",
  },
  /** Its models always search and have no queue. */
  perplexity_model: {
    doc: `${ai}/perplexity/llm_responses/live/`,
    family: "ai_optimization",
    live: { path: "ai_optimization/perplexity/llm_responses/live", method: "POST" },
    params: z.strictObject({ ...prompt, web_search_country_iso_code: country }),
    confirms: "none",
    answers: "model",
  },
  chatgpt_models: freeList("ai_optimization", "ai_optimization/chat_gpt/llm_responses/models"),
  gemini_models: freeList("ai_optimization", "ai_optimization/gemini/llm_responses/models"),
  claude_models: freeList("ai_optimization", "ai_optimization/claude/llm_responses/models"),
  perplexity_models: freeList("ai_optimization", "ai_optimization/perplexity/llm_responses/models"),
  google_ai_mode: {
    doc: `${google}/ai_mode/task_post/`,
    family: "serp",
    queue: { post: "serp/google/ai_mode/task_post", ready: "serp/google/ai_mode/tasks_ready", get: "serp/google/ai_mode/task_get/advanced" },
    params: z.strictObject({ keyword: question, ...place, device }),
    confirms: "result",
    encoded: true,
    answers: "assistant",
  },
  ai_mode_languages: freeList("serp", "serp/google/ai_mode/languages"),
  mentions: {
    doc: "https://docs.dataforseo.com/v3/ai_optimization/llm_mentions/search_mentions/live/",
    family: "ai_optimization",
    live: { path: "ai_optimization/llm_mentions/search_mentions/live", method: "POST" },
    params: z.strictObject({
      target: z.array(z.union([z.strictObject({ domain: z.string().min(1), include_subdomains: z.boolean() }), z.strictObject({ keyword: z.string().trim().min(1).max(250) })])).min(1).max(10),
      platform: z.enum(["google", "chat_gpt"]),
      ...place,
      limit: z.int().min(1).max(1000),
    }),
    confirms: "echo",
    websites: ["target"],
    supported: inMentions,
  },
  /** Several firms next to each other; each has its own key. */
  mentions_compared: {
    doc: "https://docs.dataforseo.com/v3/ai_optimization/llm_mentions/multi_target_metrics/live/",
    family: "ai_optimization",
    live: { path: "ai_optimization/llm_mentions/multi_target_metrics/live", method: "POST" },
    params: z.strictObject({ targets: z.array(z.strictObject({ key: z.string().min(1).max(250), target: z.array(mentioned).length(1) })).min(2).max(10), platform: z.enum(["google", "chat_gpt"]), ...place }),
    confirms: "echo",
    supported: inMentions,
  },
  /** The domains that answers rest on (`sources`) or only found (`search_results`, known for ChatGPT). */
  mentions_domains: {
    doc: "https://docs.dataforseo.com/v3/ai_optimization/llm_mentions/top_mentioned_domains/live/",
    family: "ai_optimization",
    live: { path: "ai_optimization/llm_mentions/top_mentioned_domains/live", method: "POST" },
    params: z.strictObject({ target: z.array(mentioned).min(1).max(10), platform: z.enum(["google", "chat_gpt"]), links_scope: z.enum(["sources", "search_results"]), ...place, limit: z.int().min(1).max(1000) }).refine((asked) => asked.platform === "chat_gpt" || asked.links_scope === "sources"),
    confirms: "echo",
    supported: inMentions,
  },
  mentions_places: {
    doc: "https://docs.dataforseo.com/v3/ai_optimization/llm_mentions/locations_and_languages/",
    family: "ai_optimization",
    live: { path: "ai_optimization/llm_mentions/locations_and_languages", method: "GET" },
    params: z.strictObject({}),
    confirms: "none",
    list: true,
  },
  ai_volume: {
    doc: "https://docs.dataforseo.com/v3/ai_optimization/ai_keyword_data/keywords_search_volume/live/",
    family: "ai_optimization",
    live: { path: "ai_optimization/ai_keyword_data/keywords_search_volume/live", method: "POST" },
    params: z.strictObject({ keywords: phrases(1000, 250), ...place }),
    confirms: "result",
    supported: ({ location_code, language_code }) => ({
      list: { endpoint: "ai_volume_places", params: {} },
      allows: (rows) => z.array(PLACE_OF_VOLUME).parse(rows).some((row) => row.location_code === location_code && row.available_languages.some((l) => l.language_code === language_code)),
    }),
  },
  ai_volume_places: {
    doc: "https://docs.dataforseo.com/v3/ai_optimization/ai_keyword_data/locations_and_languages/",
    family: "ai_optimization",
    live: { path: "ai_optimization/ai_keyword_data/locations_and_languages", method: "GET" },
    params: z.strictObject({}),
    confirms: "none",
    list: true,
  },
} satisfies Record<string, Endpoint>;
