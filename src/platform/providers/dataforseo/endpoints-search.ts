import { z } from "zod";
import { device, type Endpoint, google, host, phrases, place, question } from "./endpoint-parts";

// Results of the search engines, and what is known of phrases.

const depth = z.int().min(10).max(100).multipleOf(10);

export const OF_SEARCH = {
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
  /**
   * The firms on Google Maps, seen from the middle of the place that is asked for. Up to a hundred have one price.
   * Read on 2026-12-25: `search_places` may show another place than the one asked for, so it stays off.
   */
  google_maps: {
    doc: `${google}/maps/task_post/`,
    family: "serp",
    queue: { post: "serp/google/maps/task_post", ready: "serp/google/maps/tasks_ready", get: "serp/google/maps/task_get/advanced" },
    params: z.strictObject({ keyword: question, ...place, device, depth, search_places: z.literal(false) }),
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
  site_phrases: {
    doc: "https://docs.dataforseo.com/v3/dataforseo_labs/google/ranked_keywords/live/",
    family: "dataforseo_labs",
    live: { path: "dataforseo_labs/google/ranked_keywords/live", method: "POST" },
    params: z.strictObject({ target: z.string().min(1), ...place, limit: z.int().min(1).max(1000) }),
    confirms: "result",
    websites: ["target"],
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
  /** What the press wrote in the last three months. Every ten results have a price, and only those that came are paid. */
  google_news: {
    doc: `${google}/news/live/advanced/`,
    family: "serp",
    live: { path: "serp/google/news/live/advanced", method: "POST" },
    params: z.strictObject({ keyword: question, ...place, depth, search_param: z.literal("&tbs=qdr:m3") }),
    confirms: "result",
    encoded: true,
    drops: ["author"],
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
  /** What Google shows as searches related to the phrase, and what those lead to. */
  phrase_related: {
    doc: "https://docs.dataforseo.com/v3/dataforseo_labs/google/related_keywords/live/",
    family: "dataforseo_labs",
    live: { path: "dataforseo_labs/google/related_keywords/live", method: "POST" },
    params: z.strictObject({ keyword: z.string().trim().min(1).max(80), ...place, depth: z.literal(2), limit: z.int().min(1).max(1000) }),
    confirms: "result",
  },
  /** Longer phrases that hold the words of this one, in any order. */
  phrase_matches: {
    doc: "https://docs.dataforseo.com/v3/dataforseo_labs/google/keyword_suggestions/live/",
    family: "dataforseo_labs",
    live: { path: "dataforseo_labs/google/keyword_suggestions/live", method: "POST" },
    params: z.strictObject({ keyword: z.string().trim().min(1).max(80), ...place, limit: z.int().min(1).max(1000) }),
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
} satisfies Record<string, Endpoint>;
