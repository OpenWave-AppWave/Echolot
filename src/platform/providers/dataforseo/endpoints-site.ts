import { z } from "zod";
import { type Endpoint, host, place } from "./endpoint-parts";

// What is read of a website, of its domain and of what others say about it.

const page = z.url({ protocol: /^https?$/ });
const task = z.string().regex(/^[\w-]{1,100}$/);
/** Rows about one website only: without the filter these two give, and charge for, everybody's. */
const ofDomain = z.tuple([z.literal("domain"), z.literal("="), z.string().min(1)]);
/** A listing by its own number. */
const listing = z.string().regex(/^(cid:\d{1,25}|place_id:[\w-]{1,300})$/);
const day = z.string().regex(/^\d{4}-\d\d-\d\d$/);
/** Ranks are read on the scale of 0 to 100 everywhere. */
const rank_scale = z.literal("one_hundred");
/** Exactly this name: without the quotation marks every text with one of its words counts. */
const exactly = z.string().regex(/^"[^"\\]{1,248}"$/);

export const OF_WEBSITES = {
  page_visit: {
    doc: "https://docs.dataforseo.com/v3/on_page/instant_pages/",
    family: "on_page",
    live: { path: "on_page/instant_pages", method: "POST" },
    params: z.strictObject({ url: page, accept_language: z.string().min(2), custom_user_agent: z.string().min(1).optional(), enable_javascript: z.boolean() }),
    confirms: "none",
    websites: ["url"],
  },
  /** The text of a page as a reader gets it. Its structured data is not in the answer. */
  page_text: {
    doc: "https://docs.dataforseo.com/v3/on_page/content_parsing/live/",
    family: "on_page",
    live: { path: "on_page/content_parsing/live", method: "POST" },
    params: z.strictObject({ url: page, accept_language: z.string().min(2).optional(), enable_javascript: z.boolean(), markdown_view: z.literal(true) }),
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
  /** One listing as Google shows it today, by its own number. */
  my_business_info: {
    doc: "https://docs.dataforseo.com/v3/business_data/google/my_business_info/live/",
    family: "business_data",
    live: { path: "business_data/google/my_business_info/live", method: "POST" },
    params: z.strictObject({ keyword: listing, ...place }),
    confirms: "result",
    drops: ["contributor_url"],
  },
  /** The reviews of one listing, the newest first; every ten have a price. */
  google_reviews: {
    doc: "https://docs.dataforseo.com/v3/business_data/google/reviews/task_post/",
    family: "business_data",
    queue: { post: "business_data/google/reviews/task_post", ready: "business_data/google/reviews/tasks_ready", get: "business_data/google/reviews/task_get" },
    params: z
      .strictObject({ cid: z.string().regex(/^\d{1,25}$/).optional(), place_id: z.string().regex(/^[\w-]{1,300}$/).optional(), ...place, depth: z.int().min(10).max(200).multipleOf(10), sort_by: z.literal("newest") })
      .refine(({ cid, place_id: placeId }) => !cid !== !placeId),
    confirms: "result",
    drops: ["profile_name", "profile_url", "profile_image_url", "review_url", "images"],
  },
  /** What a firm posted on its listing, the newest first; every ten have a price. */
  business_updates: {
    doc: "https://docs.dataforseo.com/v3/business_data/google/my_business_updates/task_post/",
    family: "business_data",
    queue: { post: "business_data/google/my_business_updates/task_post", ready: "business_data/google/my_business_updates/tasks_ready", get: "business_data/google/my_business_updates/task_get" },
    params: z.strictObject({ keyword: listing, ...place, depth: z.literal(10) }),
    confirms: "result",
    drops: ["author", "profile_name", "profile_url", "profile_image_url", "images_url"],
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
  /** Pages that link to an address of the target that does not work, one of each website. */
  links_broken: {
    doc: "https://docs.dataforseo.com/v3/backlinks/backlinks/live/",
    family: "backlinks",
    live: { path: "backlinks/backlinks/live", method: "POST" },
    params: z.strictObject({ target: host, mode: z.literal("one_per_domain"), filters: z.tuple([z.literal("is_broken"), z.literal("="), z.literal(true)]), order_by: z.tuple([z.literal("domain_from_rank,desc")]), limit: z.int().min(1).max(100), rank_scale }),
    confirms: "none",
    websites: ["target"],
    // Words around a link of a stranger may name a person.
    drops: ["anchor", "alt", "image_url", "text_pre", "text_post", "page_from_title"],
  },
  /** Pages of other websites that write the name, one of each website. */
  brand_pages: {
    doc: "https://docs.dataforseo.com/v3/content_analysis/search/live/",
    family: "content_analysis",
    live: { path: "content_analysis/search/live", method: "POST" },
    params: z.strictObject({ keyword: exactly, search_mode: z.literal("one_per_domain"), filters: z.tuple([z.literal("main_domain"), z.literal("<>"), host]), order_by: z.tuple([z.literal("domain_rank,desc")]), limit: z.int().min(1).max(50), rank_scale }),
    confirms: "none",
    drops: ["author", "snippet", "highlighted_text"],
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
  /** Lighthouse on a phone, with its own numbers. */
  lighthouse: {
    doc: "https://docs.dataforseo.com/v3/on_page/lighthouse/live/json/",
    family: "on_page",
    live: { path: "on_page/lighthouse/live/json", method: "POST" },
    params: z.strictObject({ url: page, for_mobile: z.literal(true), categories: z.tuple([z.literal("performance"), z.literal("accessibility")]) }),
    confirms: "none",
    websites: ["url"],
  },
  /** What a person sees before scrolling. The answer is the address of the picture. */
  page_picture: {
    doc: "https://docs.dataforseo.com/v3/on_page/page_screenshot/",
    family: "on_page",
    live: { path: "on_page/page_screenshot", method: "POST" },
    params: z.strictObject({ url: page, accept_language: z.string().min(2).optional(), browser_screen_width: z.int().min(240).max(1920), browser_screen_height: z.int().min(240).max(1920), browser_screen_scale_factor: z.literal(1), full_page_screenshot: z.literal(false) }),
    confirms: "none",
    websites: ["url"],
  },
  /** A walk through the whole website, which robots.txt may close. It is under way until its own answer says otherwise. */
  site_crawl: {
    doc: "https://docs.dataforseo.com/v3/on_page/task_post/",
    family: "on_page",
    queue: { post: "on_page/task_post", ready: "on_page/tasks_ready", get: "on_page/summary" },
    params: z.strictObject({ target: host, max_crawl_pages: z.int().min(1).max(500), respect_sitemap: z.literal(true), crawl_delay: z.int().min(2000), accept_language: z.string().min(2).optional() }),
    confirms: "none",
    websites: ["target"],
  },
  crawl_pages: {
    doc: "https://docs.dataforseo.com/v3/on_page/pages/",
    family: "on_page",
    live: { path: "on_page/pages", method: "POST" },
    params: z.strictObject({ id: task, limit: z.literal(1000) }),
    confirms: "none",
    ofCrawl: true,
  },
  crawl_links: {
    doc: "https://docs.dataforseo.com/v3/on_page/links/",
    family: "on_page",
    live: { path: "on_page/links", method: "POST" },
    params: z.strictObject({ id: task, limit: z.literal(1000), filters: z.tuple([z.literal("direction"), z.literal("="), z.literal("internal")]), search_after_token: z.string().min(1).max(5000).optional() }),
    confirms: "none",
    ofCrawl: true,
  },
} satisfies Record<string, Endpoint>;
