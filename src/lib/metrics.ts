/**
 * Every figure on a screen has an entry here, and its name and meaning in the messages under `metrics.<key>`. A test
 * keeps the two lists equal.
 */
export const METRICS = {
  /** What is left on the account, as the provider said it last. */
  provider_balance: { unit: "usd" },
  /** Sum of what the provider charged for each call. */
  provider_cost: { unit: "usd" },
  /** The same for one run. */
  provider_run_cost: { unit: "usd" },
  /** What a key may still spend before the limit set on it; not the balance of the account. */
  key_limit_left: { unit: "usd" },
  /** Price of a million tokens that a model reads, and of a million that it writes, at its dearest provider that keeps nothing. */
  model_price_in: { unit: "usd" },
  model_price_out: { unit: "usd" },
  /** Calls that were made, with an answer or without. */
  provider_calls: { unit: "count" },
  /** Pages of the site that were read, of those that were to be read. */
  pages_read: { unit: "count" },
  home_words: { unit: "count" },
  facts: { unit: "count" },
  contradictions: { unit: "count" },
  /** Of a competitor: searches with it among the first ten, of those that answered; the same for the maps. */
  firm_searches: { unit: "count" },
  firm_maps: { unit: "count" },
  firm_phrases: { unit: "count" },
  listing_rating: { unit: "stars" },
  /** Of a question set: questions of one basket. */
  set_questions: { unit: "count" },
  /** Different questions of customers that are known. */
  bank_questions: { unit: "count" },
  /** Median of the last 12 months, for the whole country, as Google Ads counts searches. */
  phrase_demand: { unit: "count" },
  /** An estimate of the provider, made of questions in Google; nobody measured it in the assistants. */
  ai_demand: { unit: "count" },
  /** Of a run and a platform: questions with a usable answer, or with the record that there is none, of those it was to ask. */
  answers_collected: { unit: "count" },
} as const satisfies Record<string, { unit: "usd" | "count" | "stars" }>;

/** An amount as its provider charges it: a single call may cost a fraction of a cent. */
export const usd = { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 4 } as const;
/** An amount in words. What is too small for four digits is not shown as nothing. */
export const money = (format: { number: (value: number, options: typeof usd) => string }, amount: number) => (amount > 0 && amount < 0.0001 ? `< ${format.number(0.0001, usd)}` : format.number(amount, usd));
