import type { Compared, Moved } from "@/lib/comparison";
import type { METRICS } from "@/lib/metrics";

/** What a task is about, as far as its figure goes. */
export type Aim = { matter: string; topicId: string | null };
type Metric = keyof typeof METRICS;

/** The matter of a task about a question of customers: only the answers to that question count for it. */
const QUESTION = "answer_question";
/** Phrases in Google: this figure does not come from the answers. */
export const PHRASES = "phrases_first_ten" satisfies Metric;
/** The figure that each matter should move. A page for a group of phrases has none: the phrases that are counted are those of point zero, and may be others. An article has none: it is judged by the readings of its own page. */
const MATTERS_OF = {
  // What assistants say about the firm.
  facts_correct: ["price_truth", "price_unseen", "facts_agree", "facts_in_file", "facts_outside", "contact_agrees", "contact_in_html", "about_contact"],
  // Whom they take the firm for.
  brand_presence: ["name_confused", "profiles", "two_firms"],
  // The copy of a page that they cite.
  titles_fresh: ["title", "reindex"],
  // Whether they can reach and read the website.
  own_cited: [
    "google_missing", "bing_page", "dead_address", "sitemap", "robots", "bot_access", "noindex", "snippet_blocked", "server_html", "description", "canonical", "hreflang", "soft_404", "https", "redirects", "one_address", "html_size",
    "consent_wall", "next_metadata", "next_host", "test_copy", "accessibility", "outline", "data_missing", "data_broken", "data_entity", "data_position", "data_unseen", "hidden_text", "orphan_pages", "article_signed", QUESTION,
  ],
  // Whether they have a reason to choose the firm.
  buying_presence: ["listing", "listing_twice", "listing_fields", "reviews", "review_reply", "cited_sources", "price_page", "offer_pages", "offer_elements", "offer_numbers", "card", "differentiator", "behind_cited", "pages_by_city"],
  [PHRASES]: ["phrases", "page_type"],
} satisfies Partial<Record<Metric, string[]>>;
const FIGURE = new Map(Object.entries(MATTERS_OF).flatMap(([metric, matters]) => matters.map((matter) => [matter, metric as Metric] as const)));
/** Of one question the first that it has: presence where people buy or ask for the firm by name, else whether the website is cited. */
const OF_QUESTION: Metric[] = ["buying_presence", "brand_presence", "own_cited"];

/** What a comparison holds about the figure of a task. Null: no figure belongs to its matter. `moved` null: there is no data. `key`: of the wording of the question. */
export function figureOf({ matter, topicId }: Aim, compared: Compared | null, phrases: Moved | null): { metric: Metric; key: string | null; moved: Moved | null } | null {
  const metric = FIGURE.get(matter);
  if (!metric) return null;
  if (metric === PHRASES) return { metric, key: null, moved: phrases };
  if (compared?.state !== "ok") return { metric, key: null, moved: null };
  // Answers from memory do not follow a change of the website.
  const searched = (figures: typeof compared.figures, name: Metric) => figures.find((one) => one.metric === name && one.basis === "searched");
  if (matter !== QUESTION) return { metric, key: null, moved: searched(compared.figures, metric) ?? null };
  const question = compared.questions.find((one) => topicId !== null && one.topicId === topicId);
  const found = question && OF_QUESTION.map((name) => searched(question.figures, name)).find((one) => !!one);
  return { metric: found?.metric ?? metric, key: question?.key ?? null, moved: found ?? null };
}
/** Two tasks with the same one cannot tell which of them moved it. */
export const isSameFigure = (one: Aim, other: Aim) => FIGURE.has(one.matter) && FIGURE.get(one.matter) === FIGURE.get(other.matter) && (one.matter === QUESTION ? one.topicId : null) === (other.matter === QUESTION ? other.topicId : null);
