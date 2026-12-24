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
export const OUTSIDE_SETTLED_BY: Partial<Record<OutsideCode, "google_maps" | "owner_answer" | "whole_sitemap">> = { listing_missing: "google_maps", listing_twice: "google_maps", name_collision: "owner_answer", profiles_unlisted: "owner_answer", page_type_mismatch: "whole_sitemap" };
