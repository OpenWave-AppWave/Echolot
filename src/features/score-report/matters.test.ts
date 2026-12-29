import { expect, it } from "vitest";
import { AUDIT_CODES, CANDIDATE_CODES, CITATION_CODES, INDEX_CODES, UNDERSTANDING_CODES } from "@/features/site-audit/server";
import { ARTICLE_CODE, BING_CODES, GROUP_CODES, LINK_CODES, MATTERS, NO_TASK, REGISTER_CODES, REVIEW_CODES, RIVAL_CODES, SYMPTOM_CODES, TOPIC_CODE } from "./matters";

const CODES: string[] = [...INDEX_CODES, ...CANDIDATE_CODES, ...AUDIT_CODES, ...UNDERSTANDING_CODES, ...CITATION_CODES];

it("[D.4] every check either gives a task or is named as one that never does", () => {
  for (const code of CODES) expect(Number(code in MATTERS) + Number((NO_TASK as readonly string[]).includes(code)), code).toBe(1);
  for (const code of Object.keys(MATTERS)) expect([...CODES, ...BING_CODES, ...GROUP_CODES, ...LINK_CODES, ARTICLE_CODE, ...REGISTER_CODES, ...REVIEW_CODES, ...RIVAL_CODES, ...SYMPTOM_CODES, TOPIC_CODE], code).toContain(code);
});
it("[W8b] every matter says who does it, how much it takes and gives, and how it is checked", () => {
  for (const [code, one] of Object.entries(MATTERS)) {
    expect([1, 2, 3], code).toContain(one.impact);
    expect(["s", "m", "l"], code).toContain(one.effort);
    expect(["owner", "us", "developer"], code).toContain(one.owner);
    expect(["content", "technical", "off_site", "measurement"], code).toContain(one.area);
    expect(["page", "robots", "sitemap", "bot", "next_measurement", "person"], code).toContain(one.check);
    expect(one.matter, code).toMatch(/^\w+$/);
  }
  // One matter has one scope for its pages, and beside it only the whole website.
  for (const [matter, of] of Map.groupBy(Object.values(MATTERS), ({ matter }) => matter)) expect(new Set(of.map(({ scope }) => scope).filter((scope) => scope !== "site")).size, matter).toBeLessThan(2);
});
it("[W8b] a finding belongs to the phase that the method gives it", () => {
  const ROWS: Record<string, string[]> = {
    F0: ["no_numbers", "no_differentiator"],
    F4: ["card_low", "page_elements", "absent_prices"],
    F5: ["content_needs_js", "page_empty", "same_everywhere", "title", "data_by_script", "robots_unreadable", "robots_blocks_bot", "sitemap_missing", "sitemap_unlisted", "sitemap_route_missing", "canonical", "canonical_differs", "price_in_data", "price_in_file", "price_differs"],
    F6: ["accessibility", "image_alt", "no_names", "not_links", "page_outline"],
    F8: ["google_missing", "google_title_old", "cited_title_old", "facts_old", "listing_missing", "listing_fields", "reviews_below_median", "contact_differs", "absent_listings", "absent_rankings", "bot_refused", "real_bot_access", "page_status"],
  };
  for (const [phase, codes] of Object.entries(ROWS)) for (const code of codes) expect(MATTERS[code].phase, code).toBe(phase);
});
it("[Q.6] nothing that Google calls unnecessary is ever a task", () => {
  for (const code of ["llms", "markdown", "meta_guidance", "google_extended"]) expect(MATTERS, code).not.toHaveProperty(code);
});
