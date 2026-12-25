/** Every check of stage 3, in the order a person reads them. Each has its texts in `audit.checks`. */
export const AUDIT_CODES = [
  "page_status", "robots_unreadable", "robots_blocks_bot", "bot_refused", "real_bot_access", "cloudflare_training", "noindex", "snippet_blocked", "page_empty", "same_everywhere", "content_needs_js", "fewer_words",
  "title", "description", "canonical", "canonical_differs", "sitemap_missing", "sitemap_unlisted", "sitemap_route_missing", "hreflang_missing", "data_by_script", "soft_404", "no_https", "redirect_chain", "two_addresses", "resources_blocked", "html_size",
  "wp_noindex_everywhere", "wp_two_firms", "wp_sitemap_noise", "wp_consent_wall", "next_metadata_in_body", "next_internal_host", "test_copy", "google_extended", "llms", "markdown",
] as const;
export type AuditCode = (typeof AUDIT_CODES)[number];

/** What would settle what was only guessed. */
export const SETTLED_BY: Partial<Record<AuditCode, "browser_without_scripts" | "rich_results_test" | "project_settings" | "opening_it" | "owner_answer">> = { fewer_words: "browser_without_scripts", wp_consent_wall: "browser_without_scripts", data_by_script: "rich_results_test", next_metadata_in_body: "project_settings", test_copy: "opening_it", wp_two_firms: "owner_answer" };

/** Stage 1: whether search engines hold today's website. */
export const INDEX_CODES = ["google_missing", "google_title_old", "cited_title_old", "cited_gone", "cited_unlisted", "index_size", "bing_current", "bing_seen"] as const;
export type IndexCode = (typeof INDEX_CODES)[number];
/** Stage 2: whether the firm is among those from whom assistants choose. */
export const CANDIDATE_CODES = [
  "phrases_low", "page_type_mismatch", "listing_missing", "listing_twice", "listing_fields", "reviews_below_median", "contact_differs", "contact_spelling", "name_collision", "profiles_unlisted",
  "labs_visibility", "phrase_gap", "mentions", "links", "link_places",
] as const;
export type CandidateCode = (typeof CANDIDATE_CODES)[number];
export type OutsideCode = IndexCode | CandidateCode;
/** Which access would answer what nobody outside can see. */
export const OPENED_BY: Partial<Record<OutsideCode, "bing" | "backlinks">> = { bing_current: "bing", links: "backlinks" };
export const OUTSIDE_SETTLED_BY: Partial<Record<OutsideCode, "google_maps" | "owner_says" | "whole_sitemap" | "bing_panel">> = { bing_current: "bing_panel", listing_missing: "google_maps", listing_twice: "google_maps", name_collision: "owner_says", profiles_unlisted: "owner_says", page_type_mismatch: "whole_sitemap" };

/** Stage 4: whether a page can be understood by a machine and by a person with a screen reader. */
export const UNDERSTANDING_CODES = [
  "card_low", "page_elements", "faq_not_in_html", "page_outline", "not_links", "no_names", "image_alt", "contact_by_script", "accessibility",
  "data_none", "data_broken", "data_entity", "data_position", "data_faq_unseen", "rating_unseen", "data_more",
  "price_in_data", "price_only_in_data", "price_in_file", "answer_from_page", "facts_disagree", "facts_in_file", "hidden_text", "pages_by_city",
  "broken_links", "orphan_pages", "titles_repeated", "links_say_nothing", "about_contact", "article_signed", "meta_guidance",
] as const;
export type UnderstandingCode = (typeof UNDERSTANDING_CODES)[number];
/** Stage 5: whether there is a reason to cite these pages. */
export const CITATION_CODES = ["no_numbers", "no_differentiator", "behind_cited", "ahead_of_cited", "own_cited", "questions_unanswered", "numbers_unregistered", "language_marks", "adjectives", "speed"] as const;
export type CitationCode = (typeof CITATION_CODES)[number];
export type ContentCode = UnderstandingCode | CitationCode;
export const CONTENT_SETTLED_BY: Partial<Record<ContentCode, "browser_without_scripts" | "owner_says" | "looking" | "rich_results_test" | "whole_sitemap">> = {
  faq_not_in_html: "browser_without_scripts", contact_by_script: "browser_without_scripts", data_none: "rich_results_test", price_in_data: "owner_says", price_only_in_data: "browser_without_scripts", price_in_file: "owner_says",
  answer_from_page: "owner_says", facts_in_file: "looking", hidden_text: "looking", pages_by_city: "looking", page_elements: "owner_says", no_differentiator: "owner_says", behind_cited: "looking", ahead_of_cited: "looking", about_contact: "whole_sitemap",
};
