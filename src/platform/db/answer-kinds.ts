import { FACT_TYPES } from "./fact-types";

/** Where a question is asked, in the order screens show them. `_memory`: the same assistant's model with its search switched off. */
export const PLATFORMS = ["chatgpt", "gemini", "claude", "perplexity", "google_overview", "google_ai_mode", "chatgpt_memory", "gemini_memory", "claude_memory"] as const;
export type Platform = (typeof PLATFORMS)[number];
/** `not_asked`: the platform does not know the place or language. Another one is never put in its stead. */
export const PLATFORM_STATES = ["ready", "not_asked"] as const;
/** `app`: the app people use. `model`: the maker's model asked directly, which may answer differently. `search`: a block in Google. */
export const ANSWER_ORIGINS = ["app", "model", "search"] as const;
/** `valid`: an answer that may be judged. `none`: Google shows no answer to this question. `error`: broken, and never counted as anything else. */
export const ANSWER_STATES = ["valid", "none", "error"] as const;
export type AnswerState = (typeof ANSWER_STATES)[number];
/** `searched`: it names sources on the web. `unnamed`: it searched and names none, such as "I found nothing about this firm". `memory`: what the model remembers. */
export const ANSWER_BASES = ["searched", "unnamed", "memory"] as const;
export type AnswerBasis = (typeof ANSWER_BASES)[number];
export type LocalBusiness = { title: string; url: string | null; rating: number | null; votes: number | null };

/** The instructions a model reads answers by. A change of them or of the shape needs a new number: a model is checked and answers are compared per number. */
export const READING_PROMPT = 2;

/** What a statement about the firm is worth next to the register. */
export const VERDICTS = ["correct", "stale", "incomplete", "invented", "collision"] as const;
export type Verdict = (typeof VERDICTS)[number];
/** Whose amount an assistant gave. Only the firm's own is a fact about it. */
export const PRICE_OWNERS = ["firm", "market", "other_firm"] as const;
export type PriceOwner = (typeof PRICE_OWNERS)[number];
/** What an answer says about a firm: the kinds of the register, and what only a listing knows. */
export const STATEMENT_TYPES = [...FACT_TYPES, "rating", "reviews"] as const;
export type StatementType = (typeof STATEMENT_TYPES)[number];
export type Recommended = { name: string; quote: string };
/** Where answers come from. */
export const SOURCE_TYPES = ["listing", "price_page", "ranking", "directory", "reviews", "guide", "forum", "portfolio", "competitor"] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];
/** Who gave a domain its type. A person's word is never replaced. */
export const TYPED_BY = ["rule", "model", "member"] as const;
/** How an answer treats the firm. `unknown`: it says that it knows nothing about it, which names the firm and describes nothing. */
export const TREATMENTS = ["described", "unknown", "other_firm", "not_named"] as const;
export type Treatment = (typeof TREATMENTS)[number];
/** What a site must not be taken for: words that hold its name, or the website of another firm. */
export const LOOKALIKE_KINDS = ["words", "host"] as const;
