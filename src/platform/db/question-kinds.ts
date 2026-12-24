/** What a question measures. The shares are those of the method and do not change with the subjects. */
export const BASKETS = ["brand", "buying", "informational"] as const;
export type Basket = (typeof BASKETS)[number];
/** How a question is called on the screen, by its place in the set. */
export const code = (position: number) => `P${String(position).padStart(2, "0")}`;
/** Five things customers ask about before they buy, and the rest. */
export const SUBJECTS = ["price", "problems", "comparisons", "reviews", "lists", "other"] as const;
export type Subject = (typeof SUBJECTS)[number];
/** Where a question comes from. `profile`: made of what the team confirmed about the firm. `customer`: a customer asked it. `team`: typed in by the team. */
export const QUESTION_SOURCES = ["phrase", "people_also_ask", "autocomplete", "profile", "customer", "team"] as const;
export type QuestionSource = (typeof QUESTION_SOURCES)[number];
/** Whether the provider gave how often assistants are asked about a phrase. `not_supported`: it has no data for the country and language. */
export const AI_VOLUME_STATES = ["not_read", "known", "no_data", "not_supported"] as const;
/** Who worded the proposed questions: the model, or code when no model is connected. */
export const WORDED_BY = ["model", "patterns"] as const;

export type Month = { year: number; month: number; volume: number };
/** How often people search for the phrase a question was made of, as it was when the set was made. */
export type Demand = { phrase: string; median: number; /** Of how many months, at most 12. */ months: number; odd: Month[]; country: string; at: string };

/** Where a phrase was taken from. `made`: this app put it together of a service, so by itself it proves nothing about people. */
export const PHRASE_ORIGINS = ["suggested", "idea", "made"] as const;
