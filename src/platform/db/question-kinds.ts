/** What a question measures. The shares are those of the method and do not change with the subjects. */
export const BASKETS = ["brand", "buying", "informational"] as const;
export type Basket = (typeof BASKETS)[number];
/** How a question is called on the screen, by its place in the set. */
export const code = (position: number) => `P${String(position).padStart(2, "0")}`;
/** Five things customers ask about before they buy, and the rest. */
export const SUBJECTS = ["price", "problems", "comparisons", "reviews", "lists", "other"] as const;
export type Subject = (typeof SUBJECTS)[number];
/** Where a question comes from. `profile`: made of what the team confirmed about the firm. `customer`: a customer asked it. `team`: typed in by the team. `reviews`: several reviews on Google ask it or speak of it. */
export const QUESTION_SOURCES = ["phrase", "people_also_ask", "autocomplete", "profile", "customer", "team", "reviews"] as const;
export type QuestionSource = (typeof QUESTION_SOURCES)[number];
/** Whether a question is one of the firm's customers: these are worked on, the others are set aside and only shown. */
export const WORKING_SCOPES = ["service", "place", "price", "choice", "risk", "kept"] as const;
export const SET_ASIDE_SCOPES = ["personal", "other_firm", "salary", "off_topic"] as const;
export const SCOPES = [...WORKING_SCOPES, ...SET_ASIDE_SCOPES] as const;
export type Scope = (typeof SCOPES)[number];
export const isSetAside = (scope: Scope | null) => (SET_ASIDE_SCOPES as readonly (Scope | null)[]).includes(scope);
/** Null, not sorted yet, is neither: new work is started by working questions alone. */
export const isWorking = (scope: Scope | null) => (WORKING_SCOPES as readonly (Scope | null)[]).includes(scope);
/** Whether the provider gave how often assistants are asked about a phrase. `not_supported`: it has no data for the country and language. */
export const AI_VOLUME_STATES = ["not_read", "known", "no_data", "not_supported"] as const;
/** Who worded the proposed questions: the model, or code when no model is connected. */
export const WORDED_BY = ["model", "patterns"] as const;

export type Month = { year: number; month: number; volume: number };
const LEAST_MONTHS = 6;
const ODD = 5;
/** Demand is the median of the last 12 months, so that one odd month moves nothing. Null: fewer than 6 months are known. */
export function demandOf(months: Month[]): { median: number; months: number; odd: Month[] } | null {
  const last = [...months].sort((a, b) => b.year - a.year || b.month - a.month).slice(0, 12);
  if (last.length < LEAST_MONTHS) return null;
  const sorted = last.map(({ volume }) => volume).sort((a, b) => a - b);
  const middle = sorted.length / 2;
  const median = sorted.length % 2 ? sorted[Math.floor(middle)] : (sorted[middle - 1] + sorted[middle]) / 2;
  return { median, months: last.length, odd: last.filter(({ volume }) => volume > ODD * median) };
}
/** How often people search for the phrase a question was made of, as it was when the set was made. */
export type Demand = { phrase: string; median: number; /** Of how many months, at most 12. */ months: number; odd: Month[]; country: string; at: string };

/**
 * Where a phrase was taken from. `made`: this app put it together of a service, so by itself it proves nothing about people.
 * `search_console`: Google showed the website for it. `ranked`: the provider's database saw the website in its results.
 * `related`: people look for it beside a phrase of the offer. `gap`: a competitor stands in Google for it and the website does not.
 * `asked`: a question of the bank. `typed`: a member typed it as a topic.
 */
export const PHRASE_ORIGINS = ["suggested", "idea", "made", "search_console", "ranked", "related", "gap", "asked", "typed"] as const;
export type PhraseOrigin = (typeof PHRASE_ORIGINS)[number];
/** Why a member does not want a group of phrases. */
export const SKIP_REASONS = ["not_ours", "not_worth", "done", "other"] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];
