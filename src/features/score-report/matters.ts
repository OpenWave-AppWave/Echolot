import type { AuditCode, CandidateCode, CitationCode, IndexCode, UnderstandingCode } from "@/features/site-audit/server";
import type { task, TaskReason } from "@/platform/db/schema";

// What each finding asks to be done: the one table from which every task takes its impact, effort, person and phase.

type Task = typeof task.$inferSelect;
/** What one task is about: the whole website, one page, one service, or one question of customers. */
export type Scope = "site" | "page" | "service" | "topic";
/**
 * How a change can be seen at once. `page`, `robots`, `sitemap`, `bot`: one address is read again. `next_measurement`: it
 * takes a model, a search engine, scripts or many pages. `person`: the app can never see it.
 */
export type CheckedBy = "page" | "robots" | "sitemap" | "bot" | "next_measurement" | "person";
/** F0 facts from the owner, F4 texts, F5 code of the website, F6 accessibility, F8 indexes, listings and other websites. */
export type Phase = "F0" | "F4" | "F5" | "F6" | "F8";
export type Matter = { matter: string; scope: Scope; impact: 1 | 2 | 3; effort: Task["effort"]; owner: Task["owner"]; area: Task["area"]; phase: Phase; check: CheckedBy };
const does = (matter: string, scope: Scope, impact: Matter["impact"], effort: Matter["effort"], owner: Matter["owner"], area: Matter["area"], phase: Phase, check: CheckedBy): Matter => ({ matter, scope, impact, effort, owner, area, phase, check });

/** What the pages say about the firm in two ways, found when its facts were read. */
export const REGISTER_CODES = ["price_differs", "price_to_check", "data_price_differs", "time_differs", "hours_differ", "name_differs", "phone_differs", "data_phone_differs", "confirmed_fact_gone"] as const;
/** What the answers of assistants show, one line of the method's table of reactions each. */
export const SYMPTOM_CODES = ["facts_old", "facts_invented", "absent_listings", "absent_prices", "absent_rankings", "only_home_cited", "bots_absent", "firm_confused"] as const;
export type SymptomCode = (typeof SYMPTOM_CODES)[number];
export const TOPIC_CODE = "question_unanswered";
/** What Bing says of one page, read every day where Bing is connected. */
export const BING_CODES = ["bing_page_unknown", "bing_page_refused"] as const;

/** Reviews of the listing without an answer, read every week where somebody started that. `low`: one or two stars among them. */
export const REVIEW_CODES = ["reviews_unanswered", "reviews_unanswered_low"] as const;

/** What a member chose for a group of phrases. No measurement proposes these, and none says that the website was read for them. */
export const GROUP_CODES = ["phrase_group_improve", "phrase_group_article", "phrase_group_offer"] as const;
export type GroupCode = (typeof GROUP_CODES)[number];
export const isOfGroup = (code: string) => (GROUP_CODES as readonly string[]).includes(code);

/** What competitors changed, by the last comparisons. The words of these reasons are ours: nothing of a competitor stands in them. */
export const RIVAL_CODES = ["rival_text", "rival_price", "rival_term", "rivals_reviews_faster"] as const;
export type RivalCode = (typeof RIVAL_CODES)[number];
export const isOfRivals = (code: string) => (RIVAL_CODES as readonly string[]).includes(code);

/** What the visits of other websites saw about links to us. */
export const LINK_CODES = ["linked_dead", "paid_link_plain"] as const;
export type LinkCode = (typeof LINK_CODES)[number];
/** A published article that has to be corrected, as the feature of articles stored it. */
export const ARTICLE_CODE = "article_improve";
export const isOfLinks = (code: string) => (LINK_CODES as readonly string[]).includes(code);

type AnyCode = AuditCode | IndexCode | CandidateCode | UnderstandingCode | CitationCode;
/**
 * Never a task: it changes nothing, only somebody inside can see it, or another feature takes it. What Google calls
 * unnecessary stands here too: files for assistants, Markdown versions, lengths of titles.
 */
export const NO_TASK = [
  "cloudflare_training", "google_extended", "llms", "markdown", "index_size", "bing_seen",
  "labs_visibility", "phrase_gap", "mentions", "links", "link_places", "facts_disagree", "data_more", "links_say_nothing", "meta_guidance",
  "own_cited", "questions_unanswered", "numbers_unregistered", "language_marks", "adjectives", "speed",
] as const satisfies AnyCode[];
type TaskCode = Exclude<AnyCode, (typeof NO_TASK)[number]> | (typeof REGISTER_CODES)[number] | SymptomCode | typeof TOPIC_CODE | (typeof BING_CODES)[number] | (typeof REVIEW_CODES)[number] | GroupCode | RivalCode | LinkCode | typeof ARTICLE_CODE;

const TABLE: Record<TaskCode, Matter> = {
  // Stage 1
  google_missing: does("google_missing", "site", 3, "s", "us", "technical", "F8", "next_measurement"),
  google_title_old: does("reindex", "page", 3, "s", "us", "technical", "F8", "next_measurement"),
  cited_title_old: does("reindex", "page", 2, "s", "us", "technical", "F8", "next_measurement"),
  cited_gone: does("dead_address", "page", 2, "s", "developer", "technical", "F5", "page"),
  cited_unlisted: does("sitemap", "site", 2, "s", "developer", "technical", "F5", "sitemap"),
  bing_current: does("reindex", "page", 2, "s", "us", "technical", "F8", "next_measurement"),
  bing_page_unknown: does("bing_page", "page", 2, "s", "us", "technical", "F8", "next_measurement"),
  bing_page_refused: does("bing_page", "page", 2, "s", "developer", "technical", "F8", "next_measurement"),
  // Stage 2
  phrases_low: does("phrases", "site", 3, "l", "us", "content", "F4", "next_measurement"),
  page_type_mismatch: does("page_type", "site", 2, "l", "us", "content", "F4", "next_measurement"),
  listing_missing: does("listing", "site", 3, "m", "owner", "off_site", "F8", "next_measurement"),
  listing_twice: does("listing_twice", "site", 2, "m", "owner", "off_site", "F8", "next_measurement"),
  listing_fields: does("listing_fields", "site", 2, "s", "owner", "off_site", "F8", "next_measurement"),
  reviews_below_median: does("reviews", "site", 3, "l", "owner", "off_site", "F8", "next_measurement"),
  reviews_unanswered: does("review_reply", "site", 2, "s", "owner", "off_site", "F8", "next_measurement"),
  reviews_unanswered_low: does("review_reply", "site", 3, "s", "owner", "off_site", "F8", "next_measurement"),
  contact_differs: does("contact_agrees", "site", 3, "s", "owner", "off_site", "F8", "next_measurement"),
  contact_spelling: does("contact_agrees", "site", 1, "s", "owner", "off_site", "F8", "next_measurement"),
  name_collision: does("name_confused", "site", 2, "m", "owner", "off_site", "F8", "person"),
  profiles_unlisted: does("profiles", "site", 2, "s", "developer", "off_site", "F8", "next_measurement"),
  // Stage 3
  page_status: does("dead_address", "page", 3, "s", "developer", "technical", "F8", "page"),
  robots_unreadable: does("robots", "site", 3, "s", "developer", "technical", "F5", "robots"),
  robots_blocks_bot: does("robots", "site", 3, "s", "developer", "technical", "F5", "robots"),
  resources_blocked: does("robots", "site", 1, "s", "developer", "technical", "F5", "robots"),
  bot_refused: does("bot_access", "site", 3, "s", "developer", "technical", "F8", "bot"),
  real_bot_access: does("bot_access", "site", 3, "s", "developer", "technical", "F8", "next_measurement"),
  noindex: does("noindex", "page", 3, "s", "developer", "technical", "F5", "page"),
  wp_noindex_everywhere: does("noindex", "site", 3, "s", "developer", "technical", "F5", "page"),
  snippet_blocked: does("snippet_blocked", "page", 3, "s", "developer", "technical", "F5", "page"),
  page_empty: does("server_html", "site", 3, "l", "developer", "technical", "F5", "next_measurement"),
  same_everywhere: does("server_html", "site", 3, "l", "developer", "technical", "F5", "next_measurement"),
  content_needs_js: does("server_html", "page", 3, "m", "developer", "technical", "F5", "next_measurement"),
  fewer_words: does("server_html", "page", 1, "m", "developer", "technical", "F5", "next_measurement"),
  title: does("title", "page", 2, "s", "us", "content", "F5", "page"),
  description: does("description", "page", 1, "s", "us", "content", "F5", "page"),
  canonical: does("canonical", "page", 1, "s", "developer", "technical", "F5", "page"),
  canonical_differs: does("canonical", "page", 2, "s", "developer", "technical", "F5", "page"),
  sitemap_missing: does("sitemap", "site", 2, "s", "developer", "technical", "F5", "sitemap"),
  sitemap_unlisted: does("sitemap", "site", 1, "s", "developer", "technical", "F5", "robots"),
  sitemap_route_missing: does("sitemap", "site", 2, "s", "developer", "technical", "F5", "sitemap"),
  hreflang_missing: does("hreflang", "site", 1, "m", "developer", "technical", "F5", "page"),
  data_by_script: does("data_missing", "page", 2, "m", "developer", "technical", "F5", "page"),
  soft_404: does("soft_404", "site", 1, "s", "developer", "technical", "F5", "next_measurement"),
  no_https: does("https", "site", 2, "s", "developer", "technical", "F5", "next_measurement"),
  redirect_chain: does("redirects", "site", 1, "s", "developer", "technical", "F5", "next_measurement"),
  two_addresses: does("one_address", "site", 2, "s", "developer", "technical", "F5", "next_measurement"),
  html_size: does("html_size", "page", 1, "m", "developer", "technical", "F5", "page"),
  wp_two_firms: does("two_firms", "site", 1, "s", "developer", "technical", "F5", "page"),
  wp_sitemap_noise: does("sitemap", "site", 1, "s", "developer", "technical", "F5", "sitemap"),
  wp_consent_wall: does("consent_wall", "page", 2, "m", "developer", "technical", "F5", "page"),
  next_metadata_in_body: does("next_metadata", "site", 1, "s", "developer", "technical", "F5", "next_measurement"),
  next_internal_host: does("next_host", "site", 2, "s", "developer", "technical", "F5", "page"),
  test_copy: does("test_copy", "site", 1, "s", "developer", "technical", "F5", "next_measurement"),
  // Stage 4
  card_low: does("card", "page", 2, "m", "us", "content", "F4", "next_measurement"),
  page_elements: does("offer_elements", "page", 3, "m", "us", "content", "F4", "page"),
  faq_not_in_html: does("server_html", "page", 2, "m", "developer", "technical", "F5", "page"),
  contact_by_script: does("contact_in_html", "site", 2, "s", "developer", "technical", "F5", "page"),
  page_outline: does("outline", "page", 1, "s", "developer", "technical", "F6", "page"),
  not_links: does("accessibility", "page", 1, "m", "developer", "technical", "F6", "page"),
  no_names: does("accessibility", "page", 1, "m", "developer", "technical", "F6", "page"),
  image_alt: does("accessibility", "page", 1, "s", "us", "content", "F6", "page"),
  accessibility: does("accessibility", "page", 2, "m", "developer", "technical", "F6", "next_measurement"),
  data_none: does("data_missing", "page", 2, "m", "developer", "technical", "F5", "page"),
  data_broken: does("data_broken", "page", 3, "s", "developer", "technical", "F5", "page"),
  data_entity: does("data_entity", "page", 1, "s", "developer", "technical", "F5", "page"),
  data_position: does("data_position", "page", 1, "s", "developer", "technical", "F5", "page"),
  data_faq_unseen: does("data_unseen", "page", 1, "s", "developer", "technical", "F5", "page"),
  rating_unseen: does("data_unseen", "page", 2, "s", "developer", "technical", "F5", "page"),
  price_in_data: does("price_truth", "service", 3, "s", "developer", "technical", "F5", "page"),
  price_in_file: does("price_truth", "service", 2, "s", "developer", "technical", "F5", "next_measurement"),
  answer_from_page: does("price_truth", "service", 3, "s", "us", "content", "F5", "page"),
  price_only_in_data: does("price_unseen", "page", 2, "s", "us", "content", "F4", "page"),
  facts_in_file: does("facts_in_file", "page", 2, "m", "us", "content", "F4", "person"),
  hidden_text: does("hidden_text", "page", 1, "s", "developer", "technical", "F5", "page"),
  pages_by_city: does("pages_by_city", "site", 2, "l", "us", "content", "F4", "next_measurement"),
  broken_links: does("dead_address", "page", 1, "s", "developer", "technical", "F5", "next_measurement"),
  orphan_pages: does("orphan_pages", "site", 1, "s", "us", "content", "F5", "next_measurement"),
  titles_repeated: does("title", "page", 1, "s", "us", "content", "F5", "next_measurement"),
  about_contact: does("about_contact", "site", 2, "m", "owner", "content", "F4", "next_measurement"),
  article_signed: does("article_signed", "page", 1, "s", "us", "content", "F4", "page"),
  // Stage 5
  no_numbers: does("offer_numbers", "page", 3, "m", "owner", "content", "F0", "page"),
  no_differentiator: does("differentiator", "site", 3, "m", "owner", "content", "F0", "next_measurement"),
  ahead_of_cited: does("differentiator", "site", 1, "s", "owner", "content", "F0", "next_measurement"),
  behind_cited: does("behind_cited", "site", 2, "m", "us", "content", "F4", "next_measurement"),
  // The register of facts
  price_differs: does("price_truth", "service", 3, "s", "us", "content", "F5", "next_measurement"),
  price_to_check: does("price_truth", "service", 2, "s", "owner", "content", "F0", "next_measurement"),
  data_price_differs: does("price_truth", "service", 3, "s", "developer", "technical", "F5", "page"),
  time_differs: does("facts_agree", "service", 2, "s", "us", "content", "F5", "next_measurement"),
  hours_differ: does("facts_agree", "service", 2, "s", "us", "content", "F5", "next_measurement"),
  confirmed_fact_gone: does("facts_agree", "service", 2, "s", "us", "content", "F5", "next_measurement"),
  name_differs: does("contact_agrees", "site", 1, "s", "us", "content", "F5", "next_measurement"),
  phone_differs: does("contact_agrees", "site", 3, "s", "us", "content", "F5", "next_measurement"),
  data_phone_differs: does("contact_agrees", "site", 3, "s", "developer", "technical", "F5", "next_measurement"),
  // What the answers show
  facts_old: does("reindex", "site", 3, "s", "us", "technical", "F8", "next_measurement"),
  facts_invented: does("facts_outside", "site", 2, "m", "owner", "off_site", "F8", "next_measurement"),
  absent_listings: does("listing_fields", "site", 3, "m", "owner", "off_site", "F8", "next_measurement"),
  absent_prices: does("price_page", "site", 3, "m", "us", "content", "F4", "next_measurement"),
  absent_rankings: does("cited_sources", "site", 3, "l", "us", "off_site", "F8", "next_measurement"),
  only_home_cited: does("offer_pages", "site", 2, "l", "us", "content", "F4", "next_measurement"),
  bots_absent: does("bot_access", "site", 3, "s", "developer", "technical", "F8", "next_measurement"),
  firm_confused: does("name_confused", "site", 2, "m", "owner", "off_site", "F8", "next_measurement"),
  // Groups of phrases
  phrase_group_improve: does("page_for_phrases", "page", 2, "m", "us", "content", "F4", "next_measurement"),
  phrase_group_article: does("answer_question", "topic", 2, "m", "us", "content", "F4", "next_measurement"),
  phrase_group_offer: does("offer_page", "topic", 2, "l", "us", "content", "F4", "next_measurement"),
  // What competitors changed
  rival_text: does("answer_question", "topic", 2, "m", "us", "content", "F4", "next_measurement"),
  rival_price: does("answer_question", "topic", 2, "m", "us", "content", "F4", "next_measurement"),
  rival_term: does("answer_question", "topic", 2, "m", "us", "content", "F4", "next_measurement"),
  linked_dead: does("dead_address", "page", 2, "s", "developer", "technical", "F5", "page"),
  article_improve: does("article", "page", 2, "m", "us", "content", "F4", "next_measurement"),
  paid_link_plain: does("paid_links", "site", 2, "s", "us", "off_site", "F8", "next_measurement"),
  rivals_reviews_faster: does("reviews", "site", 3, "l", "owner", "off_site", "F8", "next_measurement"),
  [TOPIC_CODE]: does("answer_question", "topic", 2, "m", "us", "content", "F4", "next_measurement"),
};
export const MATTERS: Readonly<Record<string, Matter>> = TABLE;
/** How a change of this code can be seen. One that older rules stored waits for the next measurement. */
export const checkOf = (code: string): CheckedBy => MATTERS[code]?.check ?? "next_measurement";

/** Whether the app can look at the change itself. What only a model said of a page is settled by the next measurement. */
export const canLook = ({ code, evidence }: Pick<TaskReason, "code" | "evidence">) => !["next_measurement", "person"].includes(checkOf(code)) && !(code === "page_elements" && evidence === "hypothesis");

/** Letting bots in. When assistants cite the website already, they are in. */
export const BOT_MATTERS = ["robots", "bot_access"];
