import { z } from "zod";

// The closed list of what the app asks DataForSEO for. Each path and parameter was checked in the documentation named next
// to it on 2026-12-23. A feature that needs another one adds it here with a fixture (guards.test.ts asks for both).

/**
 * The provider decodes `%xx` and turns `+` into a space, so both are sent encoded. The question that comes back is compared
 * with the one asked.
 */
export const encodeQuestion = (text: string) => text.replaceAll("%", "%25").replaceAll("+", "%2B");

const question = z.string().trim().min(1).refine((text) => encodeQuestion(text).length <= 700);
const place = { location_code: z.int().positive(), language_code: z.string().regex(/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/) };
const device = z.enum(["desktop", "mobile"]);
/** Rows about one website only: without the filter these two give, and charge for, everybody's. */
const ofDomain = z.tuple([z.literal("domain"), z.literal("="), z.string().min(1)]);
/** A bare host. Whether the site has to do with it is checked before the call. */
const host = z.string().min(1).max(253);
const day = z.string().regex(/^\d{4}-\d\d-\d\d$/);
/** Ranks are read on the scale of 0 to 100 everywhere. */
const rank_scale = z.literal("one_hundred");
/** Exactly this name: without the quotation marks every text with one of its words counts. */
const exactly = z.string().regex(/^"[^"\\]{1,248}"$/);
const depth = z.int().min(10).max(100).multipleOf(10);
/** Lists of phrases are kept to what each part of the provider takes; it returns them in lowercase. */
const phrases = (most: number, longest: number) => z.array(z.string().trim().min(1).max(longest)).min(1).max(most);

/** The products of the provider; each has its own lists of tasks. */
export type Family = "serp" | "ai_optimization" | "dataforseo_labs" | "on_page" | "domain_analytics" | "business_data" | "keywords_data" | "backlinks" | "content_analysis" | "appendix";

export type Endpoint = {
  doc: string;
  family: Family;
  /** An immediate call; `{x}` is taken from the parameters and stays out of the body. */
  live?: { path: string; method: "GET" | "POST" };
  /** An order that waits in the provider's queue, half the price. */
  queue?: { post: string; ready: string; get: string };
  params: z.ZodObject;
  /** What proves the place of an answer: the result itself, only our own parameters coming back, or nothing. */
  confirms: "result" | "echo" | "none";
  /** The answer of an assistant changes every time: a stored one is never given. `model` and `assistant` are not the same thing. */
  answers?: "model" | "assistant";
  /** A list kept for a day; it is free and belongs to no site. */
  list?: boolean;
  /** Its `keyword` is decoded by the provider, so it is sent encoded. */
  encoded?: boolean;
  /** Parameters that hold the address of a website. */
  websites?: string[];
  /** Another list says first whether the question can be asked at all, so that a refusal is not paid. */
  supported?: (params: Record<string, unknown>) => { list: { endpoint: "mentions_places" | "ai_volume_places"; params: Record<string, never> }; allows: (rows: unknown[]) => boolean };
};

const google = "https://docs.dataforseo.com/v3/serp/google";
const ai = "https://docs.dataforseo.com/v3/ai_optimization";
const chatGpt = `${ai}/chat_gpt`;

const scraper = (name: string) => {
  const base = `ai_optimization/${name}/llm_scraper`;
  return { queue: { post: `${base}/task_post`, ready: `${base}/tasks_ready`, get: `${base}/task_get/advanced` } };
};
/** What every model is asked with. A text that reaches the longest output was cut. */
const prompt = { user_prompt: z.string().trim().min(1).max(500), model_name: z.string().min(1), max_output_tokens: z.int().min(1024).max(4096) };
const country = z.string().regex(/^[A-Z]{2}$/);
/** A list that takes no parameters: it is free and belongs to no site. */
const freeList = (family: Family, path: string) => ({ doc: `https://docs.dataforseo.com/v3/${path}/`, family, live: { path, method: "GET" as const }, params: z.strictObject({}), confirms: "none" as const, list: true });

/** A name or a phrase in the text of an answer or of its question. */
const mentioned = z.strictObject({ keyword: z.string().trim().min(1).max(250), search_scope: z.array(z.enum(["question", "answer"])).length(1), match_type: z.literal("word_match") });
const inMentions: Endpoint["supported"] = ({ location_code, language_code, platform }) => ({
      list: { endpoint: "mentions_places", params: {} },
      allows: (rows) => z.array(PLACE_WITH_LANGUAGES).parse(rows).some((row) => row.location_code === location_code && row.available_languages.some((l) => l.language_code === language_code && l.available_platforms.includes(platform as string))),
    });

export const ENDPOINTS = {
  google_results: {
    doc: `${google}/organic/task_post/`,
    family: "serp",
    live: { path: "serp/google/organic/live/advanced", method: "POST" },
    queue: { post: "serp/google/organic/task_post", ready: "serp/google/organic/tasks_ready", get: "serp/google/organic/task_get/advanced" },
    // `load_async_ai_overview` has no default: without it a missing overview means "not known".
    params: z.strictObject({ keyword: question, ...place, device, depth, load_async_ai_overview: z.boolean(), people_also_ask_click_depth: z.int().min(1).max(4).optional() }),
    confirms: "result",
    encoded: true,
  },
  google_places: {
    doc: `${google}/locations/`,
    family: "serp",
    live: { path: "serp/google/locations/{country}", method: "GET" },
    params: z.strictObject({ country: z.string().regex(/^[a-z]{2}$/) }),
    confirms: "none",
    list: true,
  },
  bing_results: {
    doc: "https://docs.dataforseo.com/v3/serp/bing/organic/live/advanced/",
    family: "serp",
    live: { path: "serp/bing/organic/live/advanced", method: "POST" },
    // Bing's results at this provider do not know `site:`.
    params: z.strictObject({ keyword: question.refine((text) => !/\bsite:/i.test(text)), ...place, device, depth }),
    confirms: "result",
    encoded: true,
  },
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
  site_phrases: {
    doc: "https://docs.dataforseo.com/v3/dataforseo_labs/google/ranked_keywords/live/",
    family: "dataforseo_labs",
    live: { path: "dataforseo_labs/google/ranked_keywords/live", method: "POST" },
    params: z.strictObject({ target: z.string().min(1), ...place, limit: z.int().min(1).max(1000) }),
    confirms: "result",
    websites: ["target"],
  },
  page_visit: {
    doc: "https://docs.dataforseo.com/v3/on_page/instant_pages/",
    family: "on_page",
    live: { path: "on_page/instant_pages", method: "POST" },
    params: z.strictObject({ url: z.url({ protocol: /^https?$/ }), accept_language: z.string().min(2), custom_user_agent: z.string().min(1).optional(), enable_javascript: z.boolean() }),
    confirms: "none",
    websites: ["url"],
  },
  /** The text of a page as a reader gets it. Its structured data is not in the answer. */
  page_text: {
    doc: "https://docs.dataforseo.com/v3/on_page/content_parsing/live/",
    family: "on_page",
    live: { path: "on_page/content_parsing/live", method: "POST" },
    params: z.strictObject({ url: z.url({ protocol: /^https?$/ }), accept_language: z.string().min(2).optional(), enable_javascript: z.boolean(), markdown_view: z.literal(true) }),
    confirms: "none",
    websites: ["url"],
  },
  domain_technologies: {
    doc: "https://docs.dataforseo.com/v3/domain_analytics/technologies/domain_technologies/live/",
    family: "domain_analytics",
    live: { path: "domain_analytics/technologies/domain_technologies/live", method: "POST" },
    params: z.strictObject({ target: z.string().min(1) }),
    confirms: "none",
    websites: ["target"],
  },
  domain_age: {
    doc: "https://docs.dataforseo.com/v3/domain_analytics/whois/overview/live/",
    family: "domain_analytics",
    live: { path: "domain_analytics/whois/overview/live", method: "POST" },
    params: z.strictObject({ filters: ofDomain, limit: z.literal(1) }),
    confirms: "none",
    websites: ["filters"],
  },
  listings: {
    doc: "https://docs.dataforseo.com/v3/business_data/business_listings/search/live/",
    family: "business_data",
    live: { path: "business_data/business_listings/search/live", method: "POST" },
    // Without one of these three it would give, and charge for, everybody's listings.
    params: z
      .strictObject({ filters: ofDomain.optional(), title: z.string().trim().min(1).max(200).optional(), categories: z.array(z.string().min(1).max(100)).length(1).optional(), location_coordinate: z.string().regex(/^-?\d{1,2}(\.\d{1,7})?,-?\d{1,3}(\.\d{1,7})?,\d{1,3}$/).optional(), limit: z.int().min(1).max(1000) })
      .refine(({ filters, title, categories, location_coordinate: near }) => filters || title || (categories && near)),
    confirms: "none",
    websites: ["filters"],
  },
  site_competitors: {
    doc: "https://docs.dataforseo.com/v3/dataforseo_labs/google/competitors_domain/live/",
    family: "dataforseo_labs",
    live: { path: "dataforseo_labs/google/competitors_domain/live", method: "POST" },
    params: z.strictObject({ target: z.string().min(1), ...place, exclude_top_domains: z.literal(true), limit: z.int().min(1).max(100) }),
    confirms: "result",
    websites: ["target"],
  },
  /** Labs knows countries only, and few phrases of a small website: an empty answer is confirmed by a live search. */
  site_rank: {
    doc: "https://docs.dataforseo.com/v3/dataforseo_labs/google/domain_rank_overview/live/",
    family: "dataforseo_labs",
    live: { path: "dataforseo_labs/google/domain_rank_overview/live", method: "POST" },
    params: z.strictObject({ target: host, ...place }),
    confirms: "result",
    websites: ["target"],
  },
  site_pages: {
    doc: "https://docs.dataforseo.com/v3/dataforseo_labs/google/relevant_pages/live/",
    family: "dataforseo_labs",
    live: { path: "dataforseo_labs/google/relevant_pages/live", method: "POST" },
    params: z.strictObject({ target: host, ...place, limit: z.int().min(1).max(100) }),
    confirms: "result",
    websites: ["target"],
  },
  /** Twelve months back, for the site and its competitors in one call. */
  sites_traffic: {
    doc: "https://docs.dataforseo.com/v3/dataforseo_labs/google/historical_bulk_traffic_estimation/live/",
    family: "dataforseo_labs",
    live: { path: "dataforseo_labs/google/historical_bulk_traffic_estimation/live", method: "POST" },
    params: z.strictObject({ targets: z.array(host).min(1).max(20), ...place, item_types: z.tuple([z.literal("organic")]) }),
    confirms: "result",
    websites: ["targets"],
  },
  /** Phrases on which `target1` stands and `target2` does not. */
  phrase_gap: {
    doc: "https://docs.dataforseo.com/v3/dataforseo_labs/google/domain_intersection/live/",
    family: "dataforseo_labs",
    live: { path: "dataforseo_labs/google/domain_intersection/live", method: "POST" },
    params: z.strictObject({ target1: host, target2: host, ...place, intersections: z.literal(false), item_types: z.tuple([z.literal("organic")]), limit: z.int().min(1).max(1000) }),
    confirms: "result",
    websites: ["target1", "target2"],
  },
  links_summary: {
    doc: "https://docs.dataforseo.com/v3/backlinks/summary/live/",
    family: "backlinks",
    live: { path: "backlinks/summary/live", method: "POST" },
    params: z.strictObject({ target: host, rank_scale }),
    confirms: "none",
    websites: ["target"],
  },
  /** Domains with a link that passes its weight on. The spam limit is ours: the filters of this call do not know "at most". */
  links_domains: {
    doc: "https://docs.dataforseo.com/v3/backlinks/referring_domains/live/",
    family: "backlinks",
    live: { path: "backlinks/referring_domains/live", method: "POST" },
    params: z.strictObject({ target: host, limit: z.int().min(1).max(1000), order_by: z.tuple([z.literal("rank,desc")]), backlinks_filters: z.tuple([z.literal("dofollow"), z.literal("="), z.literal(true)]), backlinks_status_type: z.literal("lost").optional(), filters: z.tuple([z.enum(["first_seen", "lost_date"]), z.literal(">"), z.string().regex(/^\d{4}-\d\d-\d\d 00:00:00 \+00:00$/)]).optional(), rank_scale }),
    confirms: "none",
    websites: ["target"],
  },
  links_anchors: {
    doc: "https://docs.dataforseo.com/v3/backlinks/anchors/live/",
    family: "backlinks",
    live: { path: "backlinks/anchors/live", method: "POST" },
    params: z.strictObject({ target: host, limit: z.int().min(1).max(100), order_by: z.tuple([z.literal("referring_main_domains,desc")]), rank_scale }),
    confirms: "none",
    websites: ["target"],
  },
  /** The rank of the site and of its competitors in one call, and how much their links look like spam. */
  links_ranks: {
    doc: "https://docs.dataforseo.com/v3/backlinks/bulk_ranks/live/",
    family: "backlinks",
    live: { path: "backlinks/bulk_ranks/live", method: "POST" },
    params: z.strictObject({ targets: z.array(host).min(1).max(20), rank_scale }),
    confirms: "none",
    websites: ["targets"],
  },
  links_spam: {
    doc: "https://docs.dataforseo.com/v3/backlinks/bulk_spam_score/live/",
    family: "backlinks",
    live: { path: "backlinks/bulk_spam_score/live", method: "POST" },
    params: z.strictObject({ targets: z.array(host).min(1).max(20) }),
    confirms: "none",
    websites: ["targets"],
  },
  /** Domains that link to the targets and not to the excluded ones. */
  links_places: {
    doc: "https://docs.dataforseo.com/v3/backlinks/domain_intersection/live/",
    family: "backlinks",
    live: { path: "backlinks/domain_intersection/live", method: "POST" },
    params: z.strictObject({ targets: z.record(z.string().regex(/^\d{1,2}$/), host), exclude_targets: z.array(host).length(1), intersection_mode: z.literal("partial"), backlinks_filters: z.tuple([z.literal("dofollow"), z.literal("="), z.literal(true)]), limit: z.int().min(1).max(1000), rank_scale }),
    confirms: "none",
    websites: ["targets", "exclude_targets"],
  },
  /** Google Ads as Google's own page about advertisers shows them. It names no language. */
  ads: {
    doc: `${google}/ads_search/live/advanced/`,
    family: "serp",
    live: { path: "serp/google/ads_search/live/advanced", method: "POST" },
    // Forty have one price.
    params: z.strictObject({ target: host, location_code: place.location_code, depth: z.literal(40) }),
    confirms: "echo",
    websites: ["target"],
  },
  brand_mentions: {
    doc: "https://docs.dataforseo.com/v3/content_analysis/summary/live/",
    family: "content_analysis",
    live: { path: "content_analysis/summary/live", method: "POST" },
    params: z.strictObject({ keyword: exactly, internal_list_limit: z.literal(20) }),
    confirms: "none",
  },
  brand_trend: {
    doc: "https://docs.dataforseo.com/v3/content_analysis/phrase_trends/live/",
    family: "content_analysis",
    live: { path: "content_analysis/phrase_trends/live", method: "POST" },
    params: z.strictObject({ keyword: exactly, date_from: day, date_group: z.literal("month") }),
    confirms: "none",
  },
  /** Its depth is counted in blocks and it has its own list of places, countries only. */
  video_results: {
    doc: "https://docs.dataforseo.com/v3/serp/youtube/organic/live/advanced/",
    family: "serp",
    live: { path: "serp/youtube/organic/live/advanced", method: "POST" },
    params: z.strictObject({ keyword: question, ...place, block_depth: z.literal(20) }),
    confirms: "result",
    encoded: true,
  },
  /** What is known about phrases: how often they are searched, for how much they are advertised, what is meant. One it does not know is left out of the answer. */
  phrase_overview: {
    doc: "https://docs.dataforseo.com/v3/dataforseo_labs/google/keyword_overview/live/",
    family: "dataforseo_labs",
    live: { path: "dataforseo_labs/google/keyword_overview/live", method: "POST" },
    params: z.strictObject({ keywords: phrases(700, 80), ...place }),
    confirms: "result",
  },
  phrase_ideas: {
    doc: "https://docs.dataforseo.com/v3/dataforseo_labs/google/keyword_ideas/live/",
    family: "dataforseo_labs",
    live: { path: "dataforseo_labs/google/keyword_ideas/live", method: "POST" },
    params: z.strictObject({ keywords: phrases(200, 80), ...place, limit: z.int().min(1).max(1000) }),
    confirms: "result",
  },
  phrase_suggestions: {
    doc: `${google}/autocomplete/live/advanced/`,
    family: "serp",
    live: { path: "serp/google/autocomplete/live/advanced", method: "POST" },
    params: z.strictObject({ keyword: question, ...place }),
    confirms: "result",
    encoded: true,
  },
  /** For the whole country; it names no language. */
  phrase_trend: {
    doc: "https://docs.dataforseo.com/v3/keywords_data/dataforseo_trends/explore/live/",
    family: "keywords_data",
    live: { path: "keywords_data/dataforseo_trends/explore/live", method: "POST" },
    params: z.strictObject({ keywords: phrases(5, 80), location_code: place.location_code, time_range: z.literal("past_12_months") }),
    confirms: "echo",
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

const PLACE_OF_VOLUME = z.object({ location_code: z.int(), available_languages: z.array(z.object({ language_code: z.string() })) });
const PLACE_WITH_LANGUAGES = z.object({ location_code: z.int(), available_languages: z.array(z.object({ language_code: z.string(), available_platforms: z.array(z.string()) })) });

export type EndpointName = keyof typeof ENDPOINTS;
type QueueName = { [K in EndpointName]: (typeof ENDPOINTS)[K] extends { queue: object } ? K : never }[EndpointName];
type AiName = { [K in EndpointName]: (typeof ENDPOINTS)[K] extends { answers: string } ? K : never }[EndpointName];

export const endpoint = (name: string): Endpoint => {
  const found = (ENDPOINTS as Record<string, Endpoint>)[name];
  if (!found) throw new Error(`no endpoint ${name}`);
  return found;
};

/** How often the asking step asks, which says how old an answer of another step may be. */
export type Rhythm = "daily" | "weekly" | "monthly";
/** `repeat` tells repetitions apart: three times the same question are three questions, 1, 2 and 3. */
export type Freshness<K extends EndpointName> = (K extends AiName ? never : { rhythm: Rhythm }) | { rhythm: "always_new"; repeat: number };
/** There is no default for how fresh: a silent one is how last week's answer gets compared with itself. */
export type Question<Names extends EndpointName = EndpointName> = { [K in Names]: { endpoint: K; params: z.input<(typeof ENDPOINTS)[K]["params"]> } & Freshness<K> }[Names];
export type QueueQuestion = Question<QueueName>;
